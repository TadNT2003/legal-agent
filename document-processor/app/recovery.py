"""Startup sweep + periodic (~5 min) live sweep for stuck 'processing'
pages, plus re-launching any job that was still in-flight when the process
last stopped — nothing survives a process restart on its own, since
process_job() coroutines are plain asyncio tasks, not persisted anywhere
beyond the Redis checkpoints they read/write.
"""

import asyncio
import logging

from .jobs import runner
from .jobs.store import JobStore

logger = logging.getLogger(__name__)


async def startup_recovery(store: JobStore, settings, log_event) -> set[asyncio.Task]:
    reset_count = await store.sweep_stalled_pages(threshold_seconds=None)
    if reset_count:
        logger.warning("startup recovery: reset %d stalled page(s) to pending", reset_count)
        log_event("worker_recovered_stalled_page", phase="startup", count=reset_count)

    resumable = await store.find_resumable_jobs()
    tasks: set[asyncio.Task] = set()
    for job_id in resumable:
        task = asyncio.create_task(runner.process_job(job_id, store, settings, log_event))
        tasks.add(task)
        task.add_done_callback(tasks.discard)
    if resumable:
        logger.info("startup recovery: resumed %d in-flight job(s)", len(resumable))
    return tasks


async def periodic_stall_sweep(store: JobStore, settings, log_event) -> None:
    while True:
        await asyncio.sleep(settings.stalled_sweep_interval_seconds)
        try:
            reset_count = await store.sweep_stalled_pages(
                threshold_seconds=settings.stalled_page_threshold_seconds
            )
            if reset_count:
                logger.warning("live sweep: reset %d stalled page(s) to pending", reset_count)
                log_event("worker_recovered_stalled_page", phase="live", count=reset_count)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - a sweep failure must not kill the loop
            logger.exception("periodic_stall_sweep iteration failed")
