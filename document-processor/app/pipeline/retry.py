"""Retry policy — bounded, sanitized error summaries. Ported from
run_vlm_scale_test.py's call_vlm()/_safe_error_summary(): the gateway's own
error responses can echo the full request (including base64 page images)
into a multi-megabyte log line if naively stringified, so every error
summary is bounded to <=300 chars and pulls only human-readable fields.

Two distinct retry tiers, per the implementation plan:
- Inner: up to 3 attempts per round, 5s then 10s backoff (this module).
- Outer: up to 3 rounds total, ~5min then ~20min between rounds (the
  per-round delay constants live here since they're the same "retry
  policy" concern, but the actual round loop is app/jobs/runner.py's,
  since it needs to interleave with other jobs' work via asyncio.sleep).
"""

import time
from dataclasses import dataclass
from typing import Callable

MAX_ATTEMPTS_PER_ROUND = 3
INNER_BACKOFF_SECONDS = (5, 10)  # before attempt 2, before attempt 3
TOTAL_ROUNDS = 3
ERROR_SUMMARY_LIMIT = 300


@dataclass
class AttemptResult:
    success: bool
    text: str | None = None
    error_summary: str | None = None


def safe_error_summary(exc: BaseException, limit: int = ERROR_SUMMARY_LIMIT) -> str:
    return f"{type(exc).__name__}: {str(exc)[:limit]}"


def run_with_inner_retries(
    call: Callable[[], str],
    on_attempt_failure: Callable[[int, str], None] | None = None,
) -> AttemptResult:
    """call() must return page text or raise. Sleeps 5s/10s between the
    3 inner attempts (skipped after the final attempt)."""
    last_error: str | None = None
    for attempt in range(1, MAX_ATTEMPTS_PER_ROUND + 1):
        try:
            text = call()
            return AttemptResult(success=True, text=text)
        except Exception as exc:  # noqa: BLE001 - summarized, never re-raised
            last_error = safe_error_summary(exc)
            if on_attempt_failure:
                on_attempt_failure(attempt, last_error)
            if attempt < MAX_ATTEMPTS_PER_ROUND:
                time.sleep(INNER_BACKOFF_SECONDS[attempt - 1])
    return AttemptResult(success=False, error_summary=last_error)


def round_delay_seconds(round_num: int, settings) -> int:
    if round_num == 2:
        return settings.round2_delay_seconds
    if round_num == 3:
        return settings.round3_delay_seconds
    return 0
