"""All document-processor config is env-driven pydantic-settings, no ad-hoc os.environ
reads in services — same pattern the NestJS side uses for its own
registerAs namespaces (see server/src/config/configuration.ts).

VLM_BASE_URL/VLM_API_KEY/VLM_MODEL deliberately keep the unprefixed names
sandbox/extract-tool-resilience/.env already used (see
docs/plan/document-processor-implementation-plan.md's Docker section) — the root
docker-compose.yml maps its own DOCUMENT_PROCESSOR_VLM_* names down to these when
launching the container, so this file's own local .env (for running the
service outside Docker) can reuse the exact sandbox .env unmodified.
"""

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    vlm_base_url: str = Field(validation_alias="VLM_BASE_URL")
    vlm_api_key: str = Field(validation_alias="VLM_API_KEY")
    vlm_model: str = Field(validation_alias="VLM_MODEL")

    # Separate logical DB index from BullMQ's own (index 0) — see the
    # resolved "job store" fork in the implementation plan.
    redis_url: str = Field(
        default="redis://redis:6379/1", validation_alias="REDIS_URL"
    )

    # Where submitted file bytes are persisted, keyed by content_hash, so a
    # crash/restart can re-open them without the caller re-submitting.
    storage_dir: str = Field(
        default="./data/uploads", validation_alias="DOCUMENT_PROCESSOR_STORAGE_DIR"
    )

    # project-root log/ (matching PipelineLogService's own convention),
    # resolved relative to this process's cwd — /app/log in the container
    # (one level up from /app), ../log when run locally from document-processor/.
    log_dir: str = Field(default="../log", validation_alias="DOCUMENT_PROCESSOR_LOG_DIR")

    # Matches both run_vlm_scale_test.py's own tested concurrency (2) and
    # the NestJS side's DOCUMENT_PROCESSOR_WORKER_CONCURRENCY default.
    max_concurrent_vlm: int = Field(
        default=2, validation_alias="DOCUMENT_PROCESSOR_MAX_CONCURRENT_VLM"
    )

    job_ttl_seconds: int = Field(
        default=86400, validation_alias="DOCUMENT_PROCESSOR_JOB_TTL_SECONDS"
    )

    # Outer retry-round delays (page-level, not the 5s/10s inner backoff —
    # see pipeline/retry.py).
    round2_delay_seconds: int = Field(
        default=300, validation_alias="DOCUMENT_PROCESSOR_ROUND2_DELAY_SECONDS"
    )
    round3_delay_seconds: int = Field(
        default=1200, validation_alias="DOCUMENT_PROCESSOR_ROUND3_DELAY_SECONDS"
    )

    # ~5 min sweep interval, ~400s stalled threshold (gateway's 300s ceiling
    # plus margin) — see app/recovery.py.
    stalled_sweep_interval_seconds: int = Field(
        default=300, validation_alias="DOCUMENT_PROCESSOR_STALLED_SWEEP_INTERVAL_SECONDS"
    )
    stalled_page_threshold_seconds: int = Field(
        default=400, validation_alias="DOCUMENT_PROCESSOR_STALLED_PAGE_THRESHOLD_SECONDS"
    )

    @property
    def storage_dir_path(self) -> Path:
        return Path(self.storage_dir)


@lru_cache
def get_settings() -> Settings:
    return Settings()
