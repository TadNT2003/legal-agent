"""One append-only JSONL file (log/document-processor-events.jsonl, project-root,
matching PipelineLogService's own convention — already covered by the root
.gitignore's log/*.jsonl), single-writer-serialized, best-effort: a log
failure is reported (printed) and swallowed, never raised into the
pipeline.

Every field is passed through one shared bounded-summary helper (<=300
chars per string field) — the 33MB-log-line bug found in the VLM
evaluation (a naively-stringified gateway error response echoing base64
page images) must not reappear at any call site, not just the one that
originally found it. pipeline/retry.py's safe_error_summary() already
bounds error text before it reaches here; this is the second, general
line of defense for every other field.
"""

import json
import threading
import time
from pathlib import Path
from typing import Any

FIELD_LIMIT = 300


class EventLogger:
    def __init__(self, log_dir: str):
        self.path = Path(log_dir) / "document-processor-events.jsonl"
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()

    def log(self, event: str, **fields: Any) -> None:
        record = {"timestamp": _iso_now(), "event": event, **_bound_fields(fields)}
        line = json.dumps(record, ensure_ascii=False) + "\n"
        try:
            with self._lock:
                with open(self.path, "a", encoding="utf-8") as f:
                    f.write(line)
        except OSError as exc:
            print(f"[document-processor] failed to append event log: {exc}")


def _iso_now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _bound_fields(fields: dict[str, Any], limit: int = FIELD_LIMIT) -> dict[str, Any]:
    bounded = {}
    for key, value in fields.items():
        if isinstance(value, str) and len(value) > limit:
            bounded[key] = value[:limit] + "…(truncated)"
        else:
            bounded[key] = value
    return bounded
