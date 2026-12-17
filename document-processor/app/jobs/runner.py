"""Per-document pipeline orchestration: classify(metadata-only) -> render ->
vlm -> seal-check -> merge -> normalize (see implementation plan).

Concurrency model: a single process-wide ThreadPoolExecutor bounds actual
VLM call concurrency (DOCUMENT_PROCESSOR_MAX_CONCURRENT_VLM, default 2 — matching both
the validated harness and the NestJS side's DOCUMENT_PROCESSOR_WORKER_CONCURRENCY
default). Each job is its own asyncio task (process_job); within a job,
pages are dispatched in batches sized to the executor's own capacity via
`loop.run_in_executor`, so many jobs' pages interleave on the same shared
pool rather than one job monopolizing it — "workers pull the next eligible
page from any in-flight job", not strictly one-document-at-a-time.

A per-content_hash asyncio.Lock serializes the "claim next pending page"
transition so two jobs that happen to share a content_hash (an original
submission racing its own transport-failure-triggered resubmission) never
both dispatch the same page to the VLM concurrently.
"""

import asyncio
import hashlib
import logging
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Callable

from ..pipeline import classify, normalize, vlm_client
from ..pipeline.retry import TOTAL_ROUNDS, round_delay_seconds, safe_error_summary
from .store import JobStore

logger = logging.getLogger(__name__)

LogEvent = Callable[..., None]

_executor: ThreadPoolExecutor | None = None
_content_hash_locks: dict[str, asyncio.Lock] = {}


def init_executor(max_workers: int) -> None:
    global _executor
    _executor = ThreadPoolExecutor(
        max_workers=max_workers, thread_name_prefix="document-processor-vlm"
    )


def get_executor() -> ThreadPoolExecutor:
    if _executor is None:
        raise RuntimeError("document-processor executor not initialized — call init_executor()")
    return _executor


def _lock_for(content_hash: str) -> asyncio.Lock:
    lock = _content_hash_locks.get(content_hash)
    if lock is None:
        lock = asyncio.Lock()
        _content_hash_locks[content_hash] = lock
    return lock


def compute_content_hash(file_contents: list[bytes]) -> str:
    digest = hashlib.sha256()
    for content in file_contents:
        digest.update(content)
    return digest.hexdigest()


def save_uploaded_files(
    storage_dir: Path, content_hash: str, files: list[tuple[str, bytes]]
) -> list[dict]:
    """Persists submitted file bytes to local disk keyed by content_hash so
    a crash/restart can re-open them without the caller re-submitting.
    Always (re)written — cheap, and guarantees the files exist even in a
    fresh container instance with no prior volume state."""
    target_dir = storage_dir / content_hash
    target_dir.mkdir(parents=True, exist_ok=True)
    files_meta = []
    for filename, content in files:
        path = target_dir / filename
        path.write_bytes(content)
        page_count = vlm_client.get_page_count(str(path))
        files_meta.append(
            {"filename": filename, "path": str(path), "page_count": page_count}
        )
    return files_meta


def resolve_page_location(
    files_meta: list[dict], global_page_number: int
) -> tuple[str, int]:
    """global_page_number is 1-indexed across every submitted file, in
    submission order. Returns (pdf_path, 0-indexed local page)."""
    remaining = global_page_number
    for meta in files_meta:
        if remaining <= meta["page_count"]:
            return meta["path"], remaining - 1
        remaining -= meta["page_count"]
    raise IndexError(f"page {global_page_number} out of range for this submission")


async def process_one_page(
    store: JobStore,
    settings,
    content_hash: str,
    files_meta: list[dict],
    job_id: str,
    page_number: int,
    round_num: int,
    log_event: LogEvent,
) -> None:
    lock = _lock_for(content_hash)
    async with lock:
        page = await store.get_page(content_hash, page_number)
        if page and page.get("status") in ("done", "processing"):
            return
        await store.set_page(content_hash, page_number, status="processing", round=round_num)

    pdf_path, local_index = resolve_page_location(files_meta, page_number)
    loop = asyncio.get_running_loop()

    def attempt_failure_cb(attempt: int, error_summary: str) -> None:
        log_event(
            "page_attempt",
            jobId=job_id,
            page=page_number,
            round=round_num,
            attempt=attempt,
            ok=False,
            error=error_summary,
        )

    result = await loop.run_in_executor(
        get_executor(),
        vlm_client.extract_page_text,
        pdf_path,
        local_index,
        settings,
        attempt_failure_cb,
    )

    if not result.success:
        final_round = round_num >= TOTAL_ROUNDS
        await store.set_page(
            content_hash,
            page_number,
            status="failed" if final_round else "pending",
            round=round_num,
            last_error=result.error_summary,
        )
        log_event(
            "page_attempt",
            jobId=job_id,
            page=page_number,
            round=round_num,
            ok=False,
            final=final_round,
            error=result.error_summary,
        )
        return

    normalized = normalize.normalize_page_text(result.text or "")
    if not normalized.seal_marker_valid:
        logger.warning(
            "job %s page %s: missing/malformed seal marker, defaulting to NONE",
            job_id,
            page_number,
        )
        log_event(
            "page_seal_flag",
            jobId=job_id,
            page=page_number,
            seal=normalized.seal,
            valid=False,
        )
    elif normalized.seal != "NONE":
        log_event(
            "page_seal_flag",
            jobId=job_id,
            page=page_number,
            seal=normalized.seal,
            valid=True,
        )

    await store.set_page(
        content_hash,
        page_number,
        status="done",
        round=round_num,
        text=normalized.text,
        method="vlm",
        seal=normalized.seal,
        last_error=None,
    )
    await store.update_job(job_id, last_page_completed_at=time.time())
    log_event("page_attempt", jobId=job_id, page=page_number, round=round_num, ok=True)


async def process_job(job_id: str, store: JobStore, settings, log_event: LogEvent) -> None:
    job = await store.get_job(job_id)
    if job is None:
        logger.error("process_job called for unknown job %s", job_id)
        return
    if job["status"] in ("ok", "rejected", "error"):
        return  # already terminal (e.g. a format-rejected job) — nothing to run

    content_hash = job["content_hash"]
    submission = await store.get_submission(content_hash)
    if submission is None:
        logger.error("process_job %s: no submission found for hash %s", job_id, content_hash)
        await store.update_job(job_id, status="error", reason="Không tìm thấy dữ liệu tệp đã nộp")
        return
    files_meta = submission["files"]
    page_count = submission["page_count"]

    await store.update_job(
        job_id, status="processing", started_at=job.get("started_at") or time.time()
    )

    # Classify metadata is per-file, observability-only (see pipeline/classify.py).
    for meta in files_meta:
        classify_meta = classify.classify_metadata(meta["path"])
        if classify_meta:
            log_event("job_received", jobId=job_id, filename=meta["filename"], classify=classify_meta)

    seal_rejected = False
    seal_reason: str | None = None

    def _pending_pages(pages_state: dict[int, dict]) -> list[int]:
        return [
            p
            for p in range(1, page_count + 1)
            if pages_state.get(p, {}).get("status") not in ("done", "failed")
        ]

    try:
        for round_num in range(1, TOTAL_ROUNDS + 1):
            # Check BEFORE sleeping, not after: a job whose pages all
            # finished in an earlier round must finalize immediately, not
            # burn the next round's 5min/20min delay for nothing.
            pending = _pending_pages(await store.get_all_pages(content_hash, page_count))
            if not pending:
                break

            if round_num > 1:
                await asyncio.sleep(round_delay_seconds(round_num, settings))
                pending = _pending_pages(await store.get_all_pages(content_hash, page_count))
                if not pending:
                    break

            batch_size = max(1, settings.max_concurrent_vlm)
            for start in range(0, len(pending), batch_size):
                batch = pending[start : start + batch_size]
                await asyncio.gather(
                    *[
                        process_one_page(
                            store, settings, content_hash, files_meta, job_id, p, round_num, log_event
                        )
                        for p in batch
                    ]
                )
                current_pages = await store.get_all_pages(content_hash, page_count)
                content_seal_pages = sorted(
                    p for p, st in current_pages.items() if st.get("seal") == "CONTENT"
                )
                if content_seal_pages:
                    seal_rejected = True
                    seal_reason = f"Trang {content_seal_pages[0]} có dấu che nội dung"
                    break
            if seal_rejected:
                break
    except Exception as exc:  # noqa: BLE001 - never leave a job stuck in 'processing'
        logger.exception("process_job %s: unexpected failure", job_id)
        await store.update_job(
            job_id,
            status="error",
            reason=f"Lỗi xử lý không mong đợi: {safe_error_summary(exc)}",
            last_page_completed_at=time.time(),
        )
        log_event("job_terminal", jobId=job_id, status="error", reason=safe_error_summary(exc))
        return

    await _finalize_job(job_id, store, content_hash, page_count, seal_rejected, seal_reason, log_event)


async def _finalize_job(
    job_id: str,
    store: JobStore,
    content_hash: str,
    page_count: int,
    seal_rejected: bool,
    seal_reason: str | None,
    log_event: LogEvent,
) -> None:
    pages_state = await store.get_all_pages(content_hash, page_count)

    if seal_rejected:
        status, reason, full_text, method = "rejected", seal_reason, None, None
    else:
        failed_pages = sorted(p for p, st in pages_state.items() if st.get("status") == "failed")
        if failed_pages:
            status = "error"
            reason = (
                f"{len(failed_pages)} trang không trích xuất được sau "
                f"{TOTAL_ROUNDS} vòng thử lại (trang: {failed_pages})"
            )
            full_text, method = None, None
        elif len(pages_state) < page_count:
            status = "error"
            reason = "Xử lý kết thúc trước khi hoàn tất mọi trang"
            full_text, method = None, None
        else:
            ordered_texts = [pages_state[p]["text"] for p in sorted(pages_state.keys())]
            status, reason = "ok", None
            full_text = normalize.join_pages(ordered_texts)
            method = "vlm"

    await store.update_job(
        job_id,
        status=status,
        reason=reason,
        extraction_method=method,
        full_text=full_text,
        last_page_completed_at=time.time(),
    )
    log_event("job_terminal", jobId=job_id, status=status, reason=reason)
