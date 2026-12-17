"""POST /extract, GET /extract/{job_id}, GET /internal/jobs/{job_id} — the
wire contract server/src/text-extraction/document-processor-text-extractor.service.ts
already implements and polls against.

POST /extract always returns 200 {jobId} for any well-formed multipart
body — format rejection is only ever surfaced as a terminal
status:'rejected' from the polling endpoint, never as an HTTP error (a
non-2xx here would trip the caller's BullMQ-level attempts:3 retry for a
deterministic outcome that retrying can never fix — see the implementation
plan's "wire contract" section).
"""

import asyncio
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile

from ..jobs import runner
from ..models import PageProvenance, StatusResponse, SubmitResponse
from ..pipeline import format_check

router = APIRouter()


def _iso(ts: float | None) -> str | None:
    if not ts:
        return None
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()


def _estimate_eta(started_at: float | None, pages_done: int, page_count: int) -> float | None:
    if not started_at or pages_done <= 0 or pages_done >= page_count:
        return None
    elapsed = datetime.now(tz=timezone.utc).timestamp() - started_at
    avg_per_page = elapsed / pages_done
    return round(avg_per_page * (page_count - pages_done), 1)


@router.post("/extract", response_model=SubmitResponse)
async def submit_extraction(
    request: Request,
    citation: str = Form(...),
    title: str = Form(...),
    sourceUrl: str = Form(...),
    files: list[UploadFile] = File(...),
) -> SubmitResponse:
    state = request.app.state
    store = state.store
    settings = state.settings
    log_event = state.log_event

    contents = [await f.read() for f in files]
    filenames = [f.filename or f"file-{i}" for i, f in enumerate(files)]
    job_id = str(uuid.uuid4())

    check = format_check.check_files(list(zip(filenames, contents)))
    if not check.ok:
        await store.create_job(
            job_id, "", citation, title, sourceUrl, filenames, status="rejected", reason=check.reason
        )
        log_event("job_rejected_format", jobId=job_id, citation=citation, reason=check.reason)
        return SubmitResponse(jobId=job_id)

    content_hash = runner.compute_content_hash(contents)

    submission = await store.get_submission(content_hash)
    if submission is None:
        files_meta = runner.save_uploaded_files(
            settings.storage_dir_path, content_hash, list(zip(filenames, contents))
        )
        page_count = sum(f["page_count"] for f in files_meta)
        await store.save_submission(content_hash, files_meta, page_count)
    else:
        page_count = submission["page_count"]

    await store.init_pages_if_missing(content_hash, page_count)
    await store.create_job(job_id, content_hash, citation, title, sourceUrl, filenames)

    log_event(
        "job_received",
        jobId=job_id,
        citation=citation,
        contentHash=content_hash,
        pageCount=page_count,
        reused_submission=submission is not None,
    )

    task = asyncio.create_task(runner.process_job(job_id, store, settings, log_event))
    state.background_tasks.add(task)
    task.add_done_callback(state.background_tasks.discard)

    return SubmitResponse(jobId=job_id)


@router.get("/extract/{job_id}", response_model=StatusResponse)
async def get_extraction_status(job_id: str, request: Request) -> StatusResponse:
    store = request.app.state.store
    job = await store.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="job not found")

    content_hash = job.get("content_hash")
    page_count = 0
    pages_state: dict[int, dict] = {}
    if content_hash:
        submission = await store.get_submission(content_hash)
        if submission:
            page_count = submission["page_count"]
            pages_state = await store.get_all_pages(content_hash, page_count)

    pages_done = sum(1 for st in pages_state.values() if st.get("status") == "done")
    pages_failed = sum(1 for st in pages_state.values() if st.get("status") == "failed")
    provenance = [
        PageProvenance(page=p, method=st.get("method") or "vlm")
        for p, st in sorted(pages_state.items())
        if st.get("status") == "done"
    ]

    return StatusResponse(
        status=job["status"],
        fullText=job.get("full_text"),
        extractionMethod=job.get("extraction_method"),
        reason=job.get("reason"),
        pageProvenance=provenance,
        pagesTotal=page_count or None,
        pagesDone=pages_done,
        pagesFailed=pages_failed,
        startedAt=_iso(job.get("started_at")),
        lastPageCompletedAt=_iso(job.get("last_page_completed_at")),
        etaSeconds=_estimate_eta(job.get("started_at"), pages_done, page_count),
    )


@router.get("/internal/jobs/{job_id}")
async def get_internal_job_view(job_id: str, request: Request) -> dict:
    """Bounded admin view — never raw model output, just per-page
    status/attempt-round/last-error, so "why did document X get rejected"
    is answerable without re-reading raw VLM output."""
    store = request.app.state.store
    job = await store.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="job not found")

    content_hash = job.get("content_hash")
    pages: dict[int, dict] = {}
    if content_hash:
        submission = await store.get_submission(content_hash)
        if submission:
            all_pages = await store.get_all_pages(content_hash, submission["page_count"])
            pages = {
                p: {
                    "status": st.get("status"),
                    "round": st.get("round"),
                    "seal": st.get("seal"),
                    "lastError": st.get("last_error"),
                }
                for p, st in sorted(all_pages.items())
            }

    return {
        "jobId": job_id,
        "status": job["status"],
        "citation": job.get("citation"),
        "reason": job.get("reason"),
        "startedAt": _iso(job.get("started_at")),
        "lastPageCompletedAt": _iso(job.get("last_page_completed_at")),
        "pages": pages,
    }
