"""FastAPI() app, GET /healthz, router mount. Single uvicorn worker (see
Dockerfile/CMD) — a Redis-backed job store still needs one process owning
the executor, or GET /extract/{jobId} could land on a process that never
ran that job.
"""

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from redis.asyncio import Redis

from .config import get_settings
from .jobs import runner
from .jobs.store import JobStore
from .logging_utils import EventLogger
from .recovery import periodic_stall_sweep, startup_recovery
from .routes.extract import router as extract_router

logging.basicConfig(level=logging.INFO)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    redis_client = Redis.from_url(settings.redis_url, decode_responses=True)
    store = JobStore(redis_client, settings.job_ttl_seconds)
    event_logger = EventLogger(settings.log_dir)

    runner.init_executor(settings.max_concurrent_vlm)

    app.state.settings = settings
    app.state.redis = redis_client
    app.state.store = store
    app.state.log_event = event_logger.log
    app.state.background_tasks = set()

    resumed_tasks = await startup_recovery(store, settings, event_logger.log)
    app.state.background_tasks.update(resumed_tasks)

    sweep_task = asyncio.create_task(
        periodic_stall_sweep(store, settings, event_logger.log)
    )

    try:
        yield
    finally:
        sweep_task.cancel()
        for task in list(app.state.background_tasks):
            task.cancel()
        await redis_client.aclose()


def create_app() -> FastAPI:
    app = FastAPI(title="document-processor — document text extraction", lifespan=lifespan)
    app.include_router(extract_router)

    @app.get("/healthz")
    async def healthz() -> dict:
        return {"status": "ok"}

    return app


app = create_app()
