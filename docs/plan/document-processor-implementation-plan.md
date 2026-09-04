# document-processor — implementation plan (PDF-only document-text-extraction service)

## Context

Stage A (Phases 0–4 of `docs/plan/stage-a-implementation-plan.md`) is code-complete: `CrawlService`'s Gate 2 fallback and `ChinhPhuCrawlService`'s unconditional handoff both already call `DOCUMENT_TEXT_EXTRACTOR`, which resolves to a BullMQ-backed queue (`DocumentProcessorHandoffQueueService`) wrapping a real HTTP client (`DocumentProcessorTextExtractorService`) that POSTs to `{DOCUMENT_PROCESSOR_BASE_URL}/extract` and polls `GET {DOCUMENT_PROCESSOR_BASE_URL}/extract/{jobId}`. **Nothing answers that URL today.** document-processor — the separate Python/FastAPI OCR/VLM service the design docs describe — has never been built; only throwaway evaluation scripts exist under `sandbox/`.

This plan builds that service for real, scoped to what was explicitly requested: **PDF only.** `.docx`/`.doc` are rejected and logged exactly like `.rtf` already is — no textract/markitdown integration this phase (see the reference flowchart this plan is scoped against, `docs/proposal/Luồng xử lí văn bản.jpg` — its `.doc`/`.docx` branches are collapsed into the same reject-and-log path as its `.rtf` branch for this build). Two research passes (one over `sandbox/extract-tool-resilience/`'s actual code and reports, one over the remaining design-decision docs) plus two independent implementation-plan drafts converged on almost everything; the two genuine forks (page routing, job-store backend) were put to the user directly and are resolved below. The goal is a service that satisfies the *existing, already-tested* TS-side wire contract exactly, reuses the real evidence this project already paid for (the validated VLM prompt/params/retry pattern in `run_vlm_scale_test.py`), and is honest in its logs about which parts (seal detection, format rejection) are new, unvalidated heuristics rather than proven ones.

## The wire contract (fixed, not open for redesign)

Already implemented and tested on the caller's side — document-processor must match this exactly:

- `POST {baseUrl}/extract` — multipart/form-data: text fields `citation`, `title`, `sourceUrl`, plus one or more repeated `files` parts (raw bytes + filename, **no Content-Type** — `document-download.service.ts` builds the Blob from a raw buffer with no MIME type) → `200 {"jobId": string}`.
- `GET {baseUrl}/extract/{jobId}` → `{status: 'pending'|'processing'|'ok'|'rejected'|'error', fullText: string|null, extractionMethod: string|null, reason: string|null, pageProvenance: [{page: number, method: string}]}`.
- **Reject must never surface as an HTTP error from `POST /extract`.** A non-2xx there makes the TS client throw `BadGatewayException`, which is exactly what trips the caller's BullMQ-level `attempts:3` exponential retry (`document-processor-handoff-queue.service.ts`) — retrying a deterministic "this is a .docx" outcome three times for nothing. `POST /extract` always returns `200 {jobId}` for any well-formed multipart body; format/seal rejection is only ever surfaced as a terminal `status:'rejected'` from the polling endpoint.
- **Confirmed by re-reading `document-processor-text-extractor.service.ts`'s `pollUntilDone`:** both a Stage-B-reported terminal status *and* the client's own poll-timeout give-up resolve the promise normally (never throw). This means the outer BullMQ retry essentially only fires on a transport failure (network/HTTP-level), not on a genuine processing outcome — so there's little real "retry multiplication" risk between the two layers. The one real consequence: a transport-triggered resubmission calls `POST /extract` again from scratch with a **new** `jobId` and no continuation token, so document-processor should recognize "these are the same file bytes as an already-processed (or in-progress) job" to avoid re-paying VLM cost — see Resumability below.

## What's already validated (reuse near-verbatim) vs. genuinely new

**Reuse directly**, all from `sandbox/extract-tool-resilience/scripts/run_vlm_scale_test.py` (the confirmed final production configuration, not the earlier docling-pipeline attempts):
- Gateway: Bifrost (OpenAI-compatible `/v1/chat/completions`), model `SDS-AI/softdream` (self-hosted via vLLM) — **confirmed as the final production choice**, not just an eval candidate. Cloud Gemini is rejected (silently content-filters government-letterhead pages).
- Request params: `max_tokens: 24000`, `temperature: 0.0`, `reasoning_effort: "none"` (the only verified way to disable this model's hidden "thinking" tokens on this deployment).
- **True per-page requests** (one page image per call) — the gateway enforces its own hard 300s timeout regardless of client settings; per-page averages 23-50s (outliers 170-225s), safely under that ceiling, where multi-page batching wasn't.
- The exact prompt text (`run_vlm_scale_test.py:66-110`): verbatim transcription, rejoin any print-layout line-wrap into one output line (the confirmed fix for the 107/2016/QH13 bug — document-processor's output must **never** contain a mid-sentence line break, or the downstream parser misfires on Điều/Khoản boundaries), two-column letterhead handling, page-number omission, tables as literal `<table>/<tr>/<td>` HTML with `colspan`/`rowspan` (never Markdown/LaTeX tables — the existing TS parser only recognizes line-anchored `^<table\b`/`^<\/table\s*>`, nothing else).
- Page rendering: `pypdfium2`, `scale=2.0`, PNG, base64.
- Retry pattern: bounded, sanitized error summaries (≤300 chars, only `error.type`/`error.message` — a real bug already found this way: the gateway's own error responses can echo the full request, including base64 images, into a 33MB log line if you naively stringify it).
- `pdf-inspector==0.2.7`: confirmed 100% reliable at classifying which pages need OCR (100/100 docs, 20/20 scanned correctly flagged, zero fabrication) — but its own `.markdown`/table output is confirmed **unreliable** (31% of clean digital documents in this exact corpus produce a garbled fake table on ordinary prose, 10/10 spot-checked confirmed false). Never use its markdown/table output for anything.

**Genuinely new, built from scratch this phase** (no existing code or validated approach for any of these — say so honestly in logs):
- **Page routing decision: VLM processes every accepted page, unconditionally.** (Resolved fork — see below.) `pdf-inspector`'s `pages_needing_ocr`/`is_complex_layout` are recorded as **descriptive metadata only**, never a behavior branch — this avoids wiring a completely unvalidated extraction path (pdfplumber, never evaluated against this corpus or parser anywhere in this repo) into the same build that gates what enters the production corpus. The metadata is still collected (cheap, ~0.18s/doc) specifically to build the evidence base for validating a fast path later.
- **Seal-over-content detection: a single new signal — the VLM's own self-report**, per explicit choice made during planning. Extend the validated prompt with one final, strict marker line: `[[SEAL:NONE]]` / `[[SEAL:SIGNATURE_ONLY]]` / `[[SEAL:CONTENT]]`. Parse with an anchored regex, strip before use. A missing/malformed marker defaults to `NONE` but logs a loud warning — never silently swallowed, never treated as a positive on ambiguous signal. Any page resolving to `CONTENT` rejects the **whole document**, short-circuiting remaining page work (per the design doc: a legal document must be complete, not partially indexed).
- **Format gate**: magic-byte sniffing (`%PDF-` header), not the filename extension or the (absent) multipart Content-Type — the filename is only used to make the reject *reason* message specific (e.g. `"DOCX không được hỗ trợ ở giai đoạn hiện tại"` vs. a generic `"không phải PDF hợp lệ"`). Any one non-PDF file in a multi-file submission rejects the whole job, same all-or-nothing reasoning as the seal gate.
- **Job/page resumability**: content-hash memoization + Redis checkpointing (see below) — no prior art in this repo for a real service's crash-resume story.

## Resolved forks

1. **Page routing — VLM for every page** (not gated by `pages_needing_ocr`). Every accepted page pays the validated VLM path; nothing is served from an unvalidated fast path in this build.
2. **Job store — Redis, reused, on a separate logical DB index** (e.g. `redis://redis:6379/1`, vs. BullMQ's default index 0) — not a new SQLite file, not the same DB index as the NestJS queues. This keeps the "no new infra dependency" property while still giving document-processor's own keyspace real isolation from BullMQ's.

## Service layout

New top-level directory, sibling to `server/`, `agent-bot/`, `legal-mcp/` (a real, permanent app service — not `sandbox/`, which is explicitly throwaway, and not `docker/`, which only holds Dockerfiles for off-the-shelf images):

```
document-processor/
├── Dockerfile
├── requirements.txt
├── .env.example              # VLM_BASE_URL / VLM_API_KEY / VLM_MODEL / REDIS_URL / concurrency knobs
├── app/
│   ├── main.py                # FastAPI() app, GET /healthz, router mount
│   ├── config.py              # pydantic-settings: all knobs env-driven
│   ├── models.py              # SubmitResponse / StatusResponse / PageProvenance — mirror the TS interfaces exactly
│   ├── routes/extract.py      # POST /extract, GET /extract/{job_id}, GET /internal/jobs/{job_id}
│   ├── jobs/
│   │   ├── store.py           # Redis-backed: job hash + per-(content_hash,page) checkpoint hashes, TTL
│   │   └── runner.py          # orchestrates classify(metadata-only)->render->vlm->seal-check->merge->normalize
│   ├── pipeline/
│   │   ├── format_check.py    # magic-byte sniff; reject-reason builder (per-extension-specific message)
│   │   ├── classify.py        # wraps pdf_inspector.process_pdf -> page_count + descriptive metadata only
│   │   ├── vlm_client.py       # pypdfium2 render + Bifrost call; near-verbatim port of call_vlm()/_safe_error_summary()
│   │   ├── prompt.py            # the validated PROMPT + the seal-marker addendum
│   │   ├── retry.py               # 3 rounds x 3 attempts, 5s/10s inner backoff, 5min/20min round delay
│   │   └── normalize.py             # strip seal marker, defensive code-fence strip, line-anchor <table> tags, page-join
│   └── recovery.py                    # startup sweep + periodic (~5 min) live sweep for stuck 'processing' pages
└── tests/
    ├── unit/                          # format_check, normalize, seal-marker parsing, job store (fakeredis)
    └── integration/                    # TestClient against real sample PDFs already in sandbox/
```

Dependencies (`requirements.txt`, installed via `uv pip install` in the Dockerfile for consistency with this repo's existing Python tooling): `fastapi`, `uvicorn[standard]`, `python-multipart`, `pydantic`, `pydantic-settings`, `redis`, `pypdfium2`, `pdf-inspector`, `pillow`, `requests`. No `pdfplumber`, no `docling`, no `torch` — none are needed for the VLM-for-every-page design (`pdfplumber` and any table-likelihood classifier are explicitly deferred, see below).

## Per-document pipeline

1. **Format check** — magic-byte sniff every submitted file. Any non-`%PDF-` file → whole job terminal `status:'rejected'`, reason names the offending file and its apparent type.
2. **Content-hash + resume check** — `content_hash = sha256` over the concatenated bytes of every submitted file, in order. Look up existing page-checkpoint state in Redis under this hash: any page already `done` (from a prior job — including one from an earlier, transport-failure-triggered resubmission) is reused as-is, never re-sent to the VLM. This is what stops the caller's own retry layer from ever re-paying for finished pages.
3. **Classify (metadata only)** — one `pdf_inspector.process_pdf()` call per file; record `.page_count` and `.pages_needing_ocr`/`.is_complex_layout` per page as log/observability metadata. Wrapped so any exception here is logged and ignored, never fatal (it's not on the critical path).
4. **Per page (for every not-yet-`done` page)** — render via `pypdfium2` (scale 2.0) → PNG → base64 → VLM call with the validated prompt + seal-marker addendum, `max_tokens=24000, temperature=0.0, reasoning_effort="none"`. Retry budget: attempt 1 immediate, on failure wait 5s then 10s for attempts 2–3 (matches the validated harness); if all 3 fail, the page is requeued for a **second round** ~5 minutes later (another 3-attempt burst), and a **third round** ~20 minutes after that — a page failing all 3 rounds is permanently marked failed. This extended budget is a direct response to confirmed evidence (`22-2021-QH15` failed outright once, then succeeded on an unmodified retry) that this failure population isn't purely deterministic. Runs server-side, independent of whether the caller is still polling.
5. **Seal short-circuit** — the moment any page's parsed marker resolves to `CONTENT`, stop processing remaining pages for this job and finalize `status:'rejected'`.
6. **Finalize**: if any page hit the seal reject → `rejected`. Else if any page exhausted all 3 retry rounds → `error`. Else → `ok`, `fullText` = normalized, page-ordered join of every page's text, `extractionMethod: 'vlm'`.
7. **Normalize** (applied per page before the final join): strip the `[[SEAL:...]]` marker; defensively strip a leading/trailing Markdown code fence if the model added one anyway; force any `<table>`/`</table>` tag onto its own line if the model emitted it mid-line (derisks the parser's line-anchored regex against an LLM formatting quirk); join pages with `"\n\n"`.

## Job/worker model

Single FastAPI process, **single uvicorn worker** (`--workers 1` — a Redis-backed job store still needs one process owning the executor, or `GET /extract/{jobId}` could land on a process that never ran that job). `POST /extract` does the cheap format check synchronously, writes initial job+page state to Redis, submits the per-document run to a process-wide `ThreadPoolExecutor(max_workers=DOCUMENT_PROCESSOR_MAX_CONCURRENT_VLM, default 2)` — matching both the validated harness's own tested concurrency and the NestJS side's `DOCUMENT_PROCESSOR_WORKER_CONCURRENCY` default — and returns `{jobId}` immediately. Workers pull the next eligible page from **any** in-flight job (not strictly one-document-at-a-time), which shortens wall-clock for large documents since a big document's pages run concurrently with each other, bounded only by the global cap. New submissions are never rejected for capacity — they queue durably in Redis.

**Resumability**: page checkpoints (status/text/method/attempt-round) are written to Redis immediately as each page completes, keyed by `(content_hash, page_index)`. On process start, sweep for any page still marked `processing` (only possible if a worker died mid-flight) and reset it to eligible-`pending`. A live sweep every ~5 minutes does the same for any page stuck in `processing` longer than ~400s (the gateway's 300s ceiling plus margin) — catching a worker that died mid-run, not just at restart. Job hashes get a TTL (e.g. 24h), refreshed on every update, so a job the caller already gave up on (see the timeout mismatch below) stays queryable if anyone checks back later.

## Additive observability (safe — the TS client does an unchecked `as` cast, never strict schema validation)

Add `pagesTotal`, `pagesDone`, `pagesFailed`, `startedAt`, `lastPageCompletedAt`, `etaSeconds` to every `GET /extract/{jobId}` response, and a small `GET /internal/jobs/{jobId}` admin view listing per-page status/attempt-round/last-error (bounded, never raw model output). The NestJS side ignores unknown fields; this turns "why did document X get rejected" into something answerable without re-reading raw VLM output.

## Structured logging

One append-only JSONL file, `log/document-processor-events.jsonl` (project-root, matching `PipelineLogService`'s own convention — already covered by the root `.gitignore`'s `log/*.jsonl`), single-writer-serialized, best-effort (a log failure is reported, never raised into the pipeline). Every error-logging call site routes through one shared bounded-summary helper (≤300 chars, structured-field-only) — the 33MB-log-line bug must not reappear anywhere, not just around the VLM call site that originally found it. Event types: `job_received`, `job_rejected_format`, `page_attempt`, `page_seal_flag`, `job_terminal`, `worker_recovered_stalled_page`.

## Docker / deployment

New `document-processor` service in root `docker-compose.yml`, container port 8000 mapped to **host port 8008** (the existing `chromadb` service already owns host port 8000 — a real, confirmed collision against `document-processor.config.ts`'s current default). `depends_on: redis` (healthy). Add `DOCUMENT_PROCESSOR_VLM_BASE_URL`/`DOCUMENT_PROCESSOR_VLM_API_KEY`/`DOCUMENT_PROCESSOR_VLM_MODEL` to the root `.env.example`, mirroring `sandbox/extract-tool-resilience/.env`'s already-proven names (never committed, same `.gitignore` posture) — this is the first time the Bifrost gateway's credentials move out of a sandbox-only `.env`. Verify at build time whether `pdf-inspector`'s wheel needs anything beyond a `python:3.13-slim` base image, and verify the container can actually reach the gateway's real address (it's a LAN IP in the sandbox config, not `localhost`) — both flagged as real, unverified risks, not assumed away.

**Required config changes on the existing NestJS side** (already-built Stage A code, not part of this build, but must happen before document-processor goes live against real traffic):
- `server/.env` (and `.env.example`, which is missing the whole `DOCUMENT_PROCESSOR_*` block since Phase 4 — a pre-existing gap this rollout should close): set `DOCUMENT_PROCESSOR_BASE_URL=http://localhost:8008`.
- Raise `DOCUMENT_PROCESSOR_TIMEOUT_MS` from its 10-minute default to a generous multiple of the worst observed case — a real 163-page document took ~100 minutes of VLM time alone in evaluation; **recommend ≥3 hours (`10800000`)**. Without this, the caller will misclassify legitimately-still-running large documents as `error` and will not automatically look again later (confirmed: the poll-timeout path resolves normally, it doesn't retry) — document-processor's own job record stays correct and queryable regardless, but nothing on the caller side comes back to check. A periodic Stage-A-side reconciliation pass is a reasonable follow-up but is out of scope for this build.

## What's deferred, and why

| Deferred | Why |
|---|---|
| `.docx`/`.doc`/textract/markitdown support | Explicit scope for this phase — rejected exactly like `.rtf` |
| pdfplumber / any non-VLM extraction path | Per the resolved fork — zero evaluation evidence anywhere in this repo; not introduced into the corpus-gating path this phase |
| Table-likelihood classifier (`detect_table_gridlines.py` or similar) | Never validated as a real per-page classifier (only ever used to rank documents for sampling); moot anyway since every page already goes through the uniform table-capable VLM prompt |
| Second seal-detection signal (CV/heuristic) | Single VLM-self-report signal was explicitly chosen over building a separate check |
| Real task queue (RQ/Celery) | Redis-backed per-page checkpoints already leave a clean promotion path if volume ever demands it; not needed for a single-process MVP at current scale |
| Citation-number hallucination cross-check | A real, named, still-open risk from the evaluation series — a separate investigation, not blocking this build |

## Critical files

- `server/src/text-extraction/document-processor-text-extractor.service.ts`, `document-processor.config.ts` — the exact contract document-processor must satisfy.
- `server/src/job-queue/document-processor-handoff-queue.service.ts` — confirms the resolve-not-reject retry semantics driving the resumability design.
- `sandbox/extract-tool-resilience/scripts/run_vlm_scale_test.py` — the prompt, request params, and retry pattern to port.
- `server/src/crawl/document-node.parser.ts` — the consuming parser's exact table/line-break contract (`HTML_TABLE_OPEN`/`CLOSE`, the 107/2016/QH13 line-wrap requirement).
- `docker-compose.yml`, `server/.env.example` — where the new service and config land.
- `docs/proposal/scraping-pipeline-stage-a-design.md` §3–§6 — the authoritative reject/error split and output-shape contract.

## Verification

1. **Unit tests**: magic-byte format detection (including the all-or-nothing multi-file case), seal-marker parsing (all three values plus missing/malformed → `NONE` + logged warning), normalize (code-fence strip, table-tag line-anchoring), Redis job store via `fakeredis` (create → per-page checkpoint → finalize → TTL; confirm DB-index isolation from BullMQ's own keys).
2. **Integration test, real sample PDFs already in the repo** (no new fixtures): a 1-page scanned document from `sandbox/extract-tool-resilience/samples/pdf-inspector/`, and — as the regression baseline — `107-2016-QH13_luat-thue-xuat-khau-thue-nhap-khau.pdf` from `sandbox/extract-tool-resilience/samples/docling/`. Submit via FastAPI's `TestClient`, poll to terminal, and feed the returned `fullText` through the real `parseDocumentBody()` (via a small Node harness) — assert the already-known 22-Điều/5-Chương recovery, and specifically grep for the known cross-reference sentence to confirm it's never split across a line boundary.
3. **Resumability drill**: kill the process mid-way through a large multi-page document, restart, confirm it resumes from the next incomplete page rather than page 1.
4. **Manual end-to-end check**: `docker compose up redis document-processor`, point `server/.env`'s `DOCUMENT_PROCESSOR_BASE_URL` at the new port, trigger a real vanban.chinhphu.vn sync for a citation with a scanned PDF attachment through the actual crawl path, and confirm it lands in Postgres as `ok`/`rejected` end-to-end — not just against NestJS's own mocked spec tests.
5. **Staged rollout**: once verified, run against small batches (100–200) of the live 3,338-document corpus before anything larger, reviewing the JSONL log between batches.
