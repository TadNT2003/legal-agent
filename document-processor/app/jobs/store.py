"""Redis-backed job store, on a separate logical DB index from BullMQ's
(see the resolved "job store" fork in the implementation plan). Two kinds
of state, both TTL'd (refreshed on every write):

- Job hash (`docproc:job:{jobId}`) — one per submitted job, keyed by the
  jobId the caller polls with.
- Submission (`docproc:submission:{contentHash}`) + page checkpoints
  (`docproc:pages:{contentHash}`) — keyed by content_hash instead of jobId,
  so a resubmission of the same file bytes (e.g. the caller's own
  transport-failure-triggered retry, which mints a fresh jobId with no
  continuation token) reuses already-completed pages instead of re-paying
  for them. This is what actually stops the caller's BullMQ-level retry
  from ever re-running finished VLM work — see the implementation plan's
  "Resumability" section.

All values are plain JSON strings — the redis client is always constructed
with decode_responses=True (see app/main.py), so every read here already
comes back as `str`, never `bytes`.
"""

import json
import time
from typing import Any

from redis.asyncio import Redis

JOB_KEY_PREFIX = "docproc:job:"
SUBMISSION_KEY_PREFIX = "docproc:submission:"
PAGES_KEY_PREFIX = "docproc:pages:"

_JOB_STR_FIELDS = (
    "content_hash",
    "citation",
    "title",
    "source_url",
    "status",
    "reason",
    "extraction_method",
    "full_text",
)


class JobStore:
    def __init__(self, redis: Redis, ttl_seconds: int):
        self.redis = redis
        self.ttl_seconds = ttl_seconds

    # ---------------------------------------------------------------- job --

    async def create_job(
        self,
        job_id: str,
        content_hash: str,
        citation: str,
        title: str,
        source_url: str,
        filenames: list[str],
        status: str = "pending",
        reason: str | None = None,
    ) -> None:
        key = JOB_KEY_PREFIX + job_id
        now = time.time()
        mapping = {
            "content_hash": content_hash,
            "citation": citation,
            "title": title,
            "source_url": source_url,
            "filenames": json.dumps(filenames, ensure_ascii=False),
            "status": status,
            "reason": reason or "",
            "extraction_method": "",
            "full_text": "",
            "created_at": str(now),
            "started_at": str(now) if status != "pending" else "",
            "last_page_completed_at": "",
        }
        await self.redis.hset(key, mapping=mapping)
        await self.redis.expire(key, self.ttl_seconds)

    async def get_job(self, job_id: str) -> dict[str, Any] | None:
        key = JOB_KEY_PREFIX + job_id
        data = await self.redis.hgetall(key)
        if not data:
            return None
        return _decode_job(data)

    async def update_job(self, job_id: str, **fields: Any) -> None:
        if not fields:
            return
        key = JOB_KEY_PREFIX + job_id
        mapping = {}
        for k, v in fields.items():
            if k == "filenames":
                mapping[k] = json.dumps(v, ensure_ascii=False)
            else:
                mapping[k] = "" if v is None else str(v)
        await self.redis.hset(key, mapping=mapping)
        await self.redis.expire(key, self.ttl_seconds)

    async def find_resumable_jobs(self) -> list[str]:
        """Non-terminal jobs (status in pending/processing) found at
        startup — these need their process_job() coroutine re-launched
        since nothing survives a process restart otherwise."""
        job_ids = []
        async for key in self.redis.scan_iter(match=JOB_KEY_PREFIX + "*"):
            status = await self.redis.hget(key, "status")
            if status in ("pending", "processing"):
                job_ids.append(key[len(JOB_KEY_PREFIX) :])
        return job_ids

    # --------------------------------------------------- submission/pages --

    async def get_submission(self, content_hash: str) -> dict[str, Any] | None:
        key = SUBMISSION_KEY_PREFIX + content_hash
        data = await self.redis.hgetall(key)
        if not data:
            return None
        return {
            "files": json.loads(data["files"]),
            "page_count": int(data["page_count"]),
        }

    async def save_submission(
        self, content_hash: str, files: list[dict], page_count: int
    ) -> None:
        key = SUBMISSION_KEY_PREFIX + content_hash
        await self.redis.hset(
            key,
            mapping={
                "files": json.dumps(files, ensure_ascii=False),
                "page_count": str(page_count),
            },
        )
        await self.redis.expire(key, self.ttl_seconds)

    async def init_pages_if_missing(self, content_hash: str, page_count: int) -> None:
        key = PAGES_KEY_PREFIX + content_hash
        existing = await self.redis.hgetall(key)
        now = time.time()
        to_init = {}
        for i in range(1, page_count + 1):
            field = str(i)
            if field not in existing:
                to_init[field] = json.dumps(
                    {
                        "status": "pending",
                        "text": None,
                        "method": None,
                        "seal": None,
                        "round": 0,
                        "last_error": None,
                        "updated_at": now,
                    },
                    ensure_ascii=False,
                )
        if to_init:
            await self.redis.hset(key, mapping=to_init)
        await self.redis.expire(key, self.ttl_seconds)

    async def get_page(self, content_hash: str, page_number: int) -> dict[str, Any] | None:
        key = PAGES_KEY_PREFIX + content_hash
        raw = await self.redis.hget(key, str(page_number))
        return json.loads(raw) if raw else None

    async def get_all_pages(
        self, content_hash: str, page_count: int
    ) -> dict[int, dict[str, Any]]:
        key = PAGES_KEY_PREFIX + content_hash
        raw = await self.redis.hgetall(key)
        pages: dict[int, dict[str, Any]] = {}
        for i in range(1, page_count + 1):
            value = raw.get(str(i))
            if value:
                pages[i] = json.loads(value)
        return pages

    async def set_page(self, content_hash: str, page_number: int, **fields: Any) -> None:
        key = PAGES_KEY_PREFIX + content_hash
        existing = await self.get_page(content_hash, page_number) or {}
        existing.update(fields)
        existing["updated_at"] = time.time()
        await self.redis.hset(
            key, str(page_number), json.dumps(existing, ensure_ascii=False)
        )
        await self.redis.expire(key, self.ttl_seconds)

    async def sweep_stalled_pages(self, threshold_seconds: float | None) -> int:
        """Resets any page stuck in status='processing' back to 'pending'.

        threshold_seconds=None resets unconditionally (startup sweep — only
        possible if a worker died mid-flight, since a live process never
        leaves a page 'processing' with nothing tracking it). Otherwise
        only resets pages whose last update is older than the threshold
        (the periodic live sweep, catching a worker that died mid-run).
        """
        count = 0
        now = time.time()
        async for key in self.redis.scan_iter(match=PAGES_KEY_PREFIX + "*"):
            raw = await self.redis.hgetall(key)
            updates = {}
            for field, value in raw.items():
                page = json.loads(value)
                if page.get("status") != "processing":
                    continue
                if (
                    threshold_seconds is not None
                    and (now - page.get("updated_at", 0)) < threshold_seconds
                ):
                    continue
                page["status"] = "pending"
                page["updated_at"] = now
                updates[field] = json.dumps(page, ensure_ascii=False)
                count += 1
            if updates:
                await self.redis.hset(key, mapping=updates)
        return count


def _decode_job(data: dict[str, str]) -> dict[str, Any]:
    decoded: dict[str, Any] = dict(data)
    decoded["filenames"] = json.loads(data.get("filenames") or "[]")
    for field in ("created_at", "started_at", "last_page_completed_at"):
        decoded[field] = float(data[field]) if data.get(field) else None
    for field in _JOB_STR_FIELDS:
        if decoded.get(field) == "":
            decoded[field] = None
    return decoded
