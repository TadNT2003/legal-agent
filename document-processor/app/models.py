"""Wire models — field names and shapes mirror
server/src/text-extraction/document-processor-text-extractor.service.ts's
DocumentProcessorSubmitResponse/DocumentProcessorStatusResponse exactly (camelCase, not the
Python-idiomatic snake_case) since the TS client does an unchecked `as`
cast rather than schema validation: an unexpected shape wouldn't error,
it would just silently produce `undefined`s the caller never notices.
"""

from typing import Literal

from pydantic import BaseModel

ExtractionStatus = Literal["pending", "processing", "ok", "rejected", "error"]


class SubmitResponse(BaseModel):
    jobId: str


class PageProvenance(BaseModel):
    page: int
    method: str


class StatusResponse(BaseModel):
    status: ExtractionStatus
    fullText: str | None
    extractionMethod: str | None
    reason: str | None
    pageProvenance: list[PageProvenance]

    # Additive observability fields — see docs/plan/document-processor-implementation-plan.md
    # "Additive observability" section. Safe to add: the TS client ignores
    # unknown fields.
    pagesTotal: int | None = None
    pagesDone: int | None = None
    pagesFailed: int | None = None
    startedAt: str | None = None
    lastPageCompletedAt: str | None = None
    etaSeconds: float | None = None
