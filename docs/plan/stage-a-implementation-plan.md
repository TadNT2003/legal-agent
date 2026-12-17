# Stage A scraping pipeline — implementation plan

## Context

The final Stage A design (`docs/proposal/scraping-pipeline-stage-a-design.md`,
`.vi.md`) is decided: a citation-driven cascade across vbpl.vn →
congbao.chinhphu.vn → vanban.chinhphu.vn, four decision gates, a `temp/`
download convention, and a hand-off to a separate Python/FastAPI "document-processor"
service for OCR/VLM text extraction. None of this exists as orchestrated
code yet — today, vbpl.vn (`CrawlService`) and vanban.chinhphu.vn
(`ChinhPhuCrawlService`) are each synced only by hand-supplied URL, congbao
has zero server code, there is no cascade that takes a bare citation and
tries sources in order, `DOCUMENT_TEXT_EXTRACTOR` is a permanent no-op, and
nothing rejects a zero-`Điều` document or logs anything structured. This
plan sequences the work to close that gap, informed by:

- Two independent design passes (a phased/incremental lens and a
  complete-target-architecture lens), reconciled below.
- Three codebase-exploration passes confirming exact current signatures,
  what's reusable, and what's missing (`crawl/`, `persistence/`,
  `job-queue/`/`download/`/logging).
- Explicit decisions made when the two design passes disagreed, or when a
  review pass surfaced a real gap:
  **(1)** a "cấu trúc lạ" (zero-Điều) reject must leave **no `document` row
  at all** in Postgres — not even metadata — which means the writes need to
  be transactional, not "write metadata, skip the tree." **(2)** the
  "keep old + new pipeline output in parallel" policy (Q&A 3e) **is in
  scope**, via a concrete shadow-table design, not deferred. **(3)** the
  document-processor hand-off runs through its **own dedicated BullMQ queue**, isolated
  from the scraper's browser-lock-bound queue, given document-processor's real
  multi-minute/~6%-retry profile. **(4)** a reject on Gate 3 reuses the
  *existing* `skippedReason` field (see Phase 1) rather than inventing a
  parallel one, since a review of `crawl.service.ts` found every batch/search-and-sync aggregation path already branches on that exact field —
  a new field would have made a batch-run reject invisible to today's
  reporting. **(5)** the entire controller surface consolidates onto **one
  universal entry point** — mandatory citation, optional issuing year/body —
  and every per-source, per-URL, and bulk-crawl endpoint is removed, not
  kept alongside it (see "Endpoint consolidation" below).

A pre-existing, unrelated blocker was also surfaced: the Drizzle migration
snapshot chain is broken (`meta/` only has snapshots through `0005`; the
journal is at `0007` — already documented in
`docs/monitoring/law-index-flagged-documents.md` §14). Every phase below
that adds a column or table depends on this being fixed first, so it's
Phase 0.

## Endpoint consolidation (applies across the whole plan)

**Removed entirely** (not deprecated alongside the new endpoint — deleted,
in the same phase the replacement lands, Phase 3):
`POST /crawl/url`, `PUT /crawl/url`, `POST /crawl/chinhphu/url`,
`POST`/`PUT /crawl/batch` (URL-based), `POST /crawl/all` (bulk, vbpl-only
sitemap crawl), `POST /crawl/search` (vbpl-only search+sync).

**Kept, unchanged in kind:** `GET /crawl/search` — read-only discovery, not
a sync operation, and already becoming 3-way in Phase 3 rather than staying
single-source. `GET /jobs/:jobId`, `POST /jobs/:jobId/cancel` — generic job
polling, not source- or URL-specific.

**New, the only sync surface going forward:**
- `POST /crawl/citation` — one document: `{ citation: string (mandatory), issuingYear?: string, issuingBody?: string, force?: boolean }`. `force`
  replaces `PUT /crawl/url`'s "update, don't create, bypass the
  content-version gate" semantics as a flag on the same universal shape,
  rather than a second endpoint.
- `POST /crawl/citation/batch` — the same shape, as an array, submitted to
  the job queue and polled via the existing `/jobs/:jobId` pattern —
  replaces the URL-based batch endpoint.

Per-source `syncDocument(url)` methods (`CrawlService`, `ChinhPhuCrawlService`, the new `CongbaoCrawlService`) are **not deleted** — they
become purely internal, called only by the cascade orchestrator once it has
resolved a citation to a URL on a given source. Phases 1 and 2 build and
verify these methods directly (service-level tests, the same manual-mock
style this codebase already uses — no HTTP route needed to prove them out),
since the citation-based HTTP surface doesn't exist until Phase 3 and the
old URL routes are only removed in that same phase, not before.

## Phase 0 — Migration snapshot repair (prerequisite, no behavior change)

Reconcile `server/src/persistence/migrations/meta/0006_snapshot.json` and
`0007_snapshot.json` (currently missing) against the live schema through
`0007_add_missing_fk_indexes.sql`, so `npm run db:generate` diffs correctly
again. Add `temp/` and `log/*.jsonl` to root `.gitignore` now (both are
needed starting Phase 3/5, cheap to do here).

**Verify:** `npm run db:generate` inside `server/` produces an **empty
diff** against the unmodified current schema. Full existing test suite stays
green with zero code changes.

## Phase 1 — Gate 3 (zero-Điều reject, transactional) + shared JSONL log

This is the one piece of Stage A that's meaningful against *today's*
vbpl-only pipeline too (a `263/2025/QH15`-shaped document is currently
silently indexed with an empty tree), and every later phase's reject/error
reporting reuses the logger built here. The existing `POST /crawl/url`/
`PUT /crawl/url`/`POST /crawl/chinhphu/url` routes still exist at this point
in the plan (they're only removed in Phase 3), so this phase can still be
demoed over HTTP even though those routes are slated for removal later.

**New module `server/src/pipeline-log/`** (mirrors `LawManifestService`'s
directory-scaffolding-on-init pattern):
- `pipeline-event.interface.ts` — `PipelineLogEvent { timestamp, citation, title, source, stage: 'gate0'|'gate1'|'gate2'|'gate3'|'document-processor', outcome: 'skipped'|'not_found'|'fallback_triggered'|'rejected'|'error'|'ok', reason, runId }`.
- `pipeline-log.config.ts` — `registerAs('pipelineLog', ...)`, `dir` resolved from `process.env.PIPELINE_LOG_DIR ?? '../log'` (same `resolve(process.cwd(), ...)` idiom as `lawDownloadConfig`), `fileNamePrefix`.
- `pipeline-log.service.ts` — `PipelineLogService` (`OnModuleInit` creates the dir; a chained `writeQueue` promise serializes concurrent `appendFile` calls so lines never interleave). One shared file, `log/stage-a-events.jsonl` — `runId` is the correlator across lines, not a file-per-run split.
- `pipeline-log.module.ts` — exports `PipelineLogService`, imported wherever a gate needs to log.

**Gate 3, made transactional** (per decision 1 — a reject must leave zero
`document` row, so the metadata write and the tree write can't be two
separable steps) **and reusing the existing skip-reporting field** (per
decision 4):
- `server/src/crawl/document-node.parser.ts` — add one new pure export, `countDieuNodes(tree): number` (recursive walk, `nodeType === 'dieu'`). No change to parsing logic itself.
- `server/src/persistence/document-node.repository.ts` — `syncNodes` gets a new return type `SyncNodesResult = { outcome: 'synced', nodeCount } | { outcome: 'empty' } | { outcome: 'rejected', reason: string }`; on `countDieuNodes(tree) === 0` for a document type requiring `Điều`, returns `rejected` **before any insert**.
- `server/src/crawl/crawl.service.ts` (`syncDocument`, `updateDocumentByUrl`) and `chinhphu-crawl.service.ts` (`syncDocument`) — wrap the existing `upsertDocument → upsertRelations → extractTextReferences → syncNodes` sequence in `this.db.transaction(async (tx) => {...})`. `syncNodes`'s `rejected` result throws a small typed sentinel (e.g. `class NodeSyncRejectedError extends Error` carrying the reason) inside the transaction, which Drizzle rolls back automatically; the outer method catches that specific error and returns the **existing** `SyncDocumentResult`/`UpdateDocumentByUrlResult` shape — `{ documentId: null, changed: false, skippedReason: reason }` — exactly like today's scope-mismatch and citation-collision skips, **not** a new `rejected`/`reason` field pair. This is what makes every existing batch/search-and-sync aggregation path (`crawl.service.ts` lines ~314/367/424/428, all of which already branch on `result.skippedReason`) pick up a Gate 3 reject for free, with zero changes needed anywhere except the one place deciding the outcome. This is the one genuinely invasive change in this phase — it changes the transaction boundary of both existing sync methods, not just adds a check.

**Verify:** re-syncing `263/2025/QH15` via the still-existing `POST /crawl/url` results in **zero rows** in both `document` and `document_node` for that citation (confirm via a direct query, not just the API response), a response with `skippedReason` set, and exactly one new line in `log/stage-a-events.jsonl`. `document-node.repository.spec.ts` and `crawl.service.spec.ts` get new cases for the 0-Điều path; add a `*.integration.spec.ts` case against the SQLite test schema proving the transaction actually rolls back (not just that the in-memory result object looks right).

## Phase 2 — congbao.chinhphu.vn as a standalone internal service (no controller route)

Proves out congbao's real unknowns (PDF-with-text-layer parsing, the 11
relation categories, DOCX/DOC-era handling) as a self-contained service,
addressable in tests by calling `CongbaoCrawlService.syncDocument(url)`
directly — **no temporary `POST /crawl/congbao/url` route is added**, since
per-source controller routes are being removed entirely, not phased out
later; building one here just to delete it in Phase 3 would be pure churn.

**New files, mirroring the vanban (`chinhphu-*`) quartet exactly:**
`server/src/crawl/congbao-client.service.ts`, `congbao.parser.ts`,
`congbao-document.interface.ts`, `congbao-crawl.service.ts`,
`server/src/persistence/congbao-document.repository.ts` — plus a
`*.spec.ts` per file, matching `chinhphu-crawl.service.spec.ts`'s manual-mock
style. (No new DTOs yet — those land in Phase 3 as part of the one shared
citation-based shape, not a per-source pair.)

**One real reuse point, not a third relation-writer:** widen
`DocumentRepository.upsertRelations`'s parameter from the concrete
`ParsedVbplDocument` (confirmed narrowly typed to it today,
`document.repository.ts:398-400`) to a minimal structural interface
(`RelationSource { relations: VbplRelation[] }`) it already satisfies.
`CongbaoCrawlService` calls `documentRepo.upsertRelations(documentId, { relations: parsed.relations })` directly — reusing dedup/healing logic instead of
duplicating it.

**Wiring:** register the new providers in `crawl.module.ts`. No controller
change in this phase.

**Verify:** an integration test instantiates `CongbaoCrawlService` directly
and calls `.syncDocument(realCongbaoUrl)` against a real congbao document —
produces a `document` row with populated relations (11-category taxonomy
mapped onto the existing `VbplReferenceType` enum, not a new one) and
correctly runs through Phase 1's Gate 3 for free (source-agnostic).

## Phase 3 — Cascade orchestrator + the endpoint swap

Only has to compose three already-independently-proven sync paths. This is
also the phase that performs the endpoint consolidation described above —
the old and new surfaces do not coexist across a release.

- **New:** `server/src/crawl/document-sync-cascade.service.ts` —
  `DocumentSyncCascadeService.syncByCitation({citation, issuingYear?, issuingBody?, force?}, runId)`. Tries vbpl → congbao → vanban in order via one new
  method added to each existing service (`syncDocumentByCitation`, wrapping
  each service's own search + its existing, now-internal-only `syncDocument(url)` — vbpl via `CrawlService.searchDocuments` (confirmed exists), congbao
  via a new `CongbaoDiscoveryService.resolveCitationUrl` (binary search over
  date-sorted category-listing pages using the citation's embedded year, per
  `congbao-source-evaluation.md` — this is where congbao's format really
  differs from the other two and needs its own dedicated test fixtures),
  vanban via `ChinhPhuSearchService.search` (confirmed exists)). Stops at the
  first hit; reports a terminal "not found" only after all three miss.
- **Gate 0, genuinely pre-scrape, and now the only path (no URL-based carve-out to reason about):** new `DocumentRepository.checkCitationGate(citation)` — a citation-only `SELECT` (no scrape needed) that
  short-circuits the whole cascade when a non-`con_hieu_luc` row already
  exists under this citation. Runs on every call, since every call now goes
  through this one endpoint.
- **New DTO + controller route:** `dto/cascade-sync-document.dto.ts` — the
  one shared `{citation, issuingYear?, issuingBody?, force?}` shape (the
  literal "uniform at the entry point" input) used by both new routes below.
  `dto/batch-cascade-sync-document.dto.ts` wraps it as `{ citations: CascadeSyncDocumentDto[] }`.
- **Controller changes, all in this phase:**
  - Add `POST /crawl/citation` → `DocumentSyncCascadeService.syncByCitation`.
  - Add `POST /crawl/citation/batch` → submits to the existing job queue (`jobQueue.addJob({ type: 'cascadeSyncBatch', citations })`), returns `{ jobId, status: 'pending' }`, polled via the existing `GET /jobs/:jobId`. `job-types.ts` gains a `'cascadeSyncBatch'` case; `job-worker.ts`'s switch gains a case calling `DocumentSyncCascadeService.syncByCitationsBatch` (new, per-item try/catch + progress, same shape as `CrawlService`'s existing batch method).
  - **Remove** `POST /crawl/url`, `PUT /crawl/url`, `POST /crawl/chinhphu/url`, `POST`/`PUT /crawl/batch`, `POST /crawl/all`, `POST /crawl/search` (the search+sync variant — `GET /crawl/search`, read-only, stays).
- **`FallbackSearchService` becomes 3-way:** insert congbao between vbpl and
  vanban in `GET /crawl/search`'s read-only fallback too, using the same
  `CongbaoDiscoveryService` — only fires for a citation-shaped keyword
  (congbao has no free-text search), documented as that explicit narrower
  condition.

**Verify:** `POST /crawl/citation` for a vbpl-only citation returns
`{source: 'vbpl.vn', ...}`; a post-2010, vbpl-absent citation falls through
to congbao; a pre-1976 "Không số" citation known only to vanban falls
through both; a citation on none of the three returns terminal "not found."
A `force: true` re-sync bypasses the content-version gate on an
already-synced citation. `citation-cascade.service.spec.ts` mocks all three
per-source adapters and asserts fallthrough order, first-hit-stops, and the
Gate 0 short-circuit firing before any adapter is called. A controller
e2e/spec update confirms the removed routes now 404 and the two new ones
are wired.

## Phase 4 — Widened `DocumentTextExtractor`, `temp/` download, dedicated document-processor queue

The harder half — Gate 2's fallback-download mechanic and a real,
async-queued document-processor hand-off.

**Widen the port in place**, `server/src/crawl/document-text-extractor.ts`:
```ts
export type ExtractionStatus = 'ok' | 'rejected' | 'error';
export interface DocumentTextExtractionInput {
  citation: string; title: string; sourceUrl: string;
  localFilePaths: string[]; // Stage A always downloads bytes itself first —
} // congbao's signed token is spent by the time this would run otherwise.
export interface ExtractedDocumentText {
  fullText: string | null; extractionMethod: string | null;
  status: ExtractionStatus; reason: string | null; // document-processor's own reason —
  pageProvenance: Array<{ page: number; method: string }>; // never re-derived by Stage A (Gate 3's scope note).
}
```
`NullDocumentTextExtractor` returns `status: 'ok'` unconditionally (today's
no-op behavior preserved).

**New module `server/src/text-extraction/`:**
- `document-download.service.ts` — `downloadAll(citation, title, fileUrls, fetcher): Promise<string[]>`. Reuses `download/filename.util.ts`'s
  `slugify`/`citationSlug`/`buildLawFolderName` for one flat folder per
  document under the new `temp/` (no tier subdivision, unlike `laws/`).
  Requires each source's client to expose a small new `FileFetcher` shape
  (`VbplClientService` needs a `fetchFile` method added — confirmed it has
  none today).
- `document-processor.config.ts` — `registerAs('documentProcessor', ...)` (base URL, timeout, poll
  interval, `temp/` dir).
- `document-processor-text-extractor.service.ts` — the real
  `DocumentTextExtractor`: POSTs to document-processor, gets a job id, polls until a
  terminal status or its own timeout ceiling.
- `text-extraction.module.ts` — provides `DOCUMENT_TEXT_EXTRACTOR` (swapping
  out `NullDocumentTextExtractor`, the exact point the port's own docstring
  already promises) + `DocumentDownloadService`.

**Dedicated async queue** (per decision 3), mirroring `job-queue/`'s
existing `JobQueueService`/`JobWorkerService` shape but as its own instance:
`server/src/job-queue/document-processor-handoff-queue.service.ts`,
`document-processor-handoff-worker.ts`. `CrawlService`'s Gate 2 branch (trial-parse
vbpl's own text, check `detectDuplicateOrdinals` — a new export next to
`countDieuNodes`, excluding the citation-quote case by construction since
those suppressed lines never reach `dedupeOrdinal`/`openNode` — or null
`fullText` with `originalDocumentUrls` present) and congbao/vanban's
unconditional document-processor need now submit to this queue and await the job's
result (keeping `POST /crawl/citation`'s synchronous HTTP contract, while
gaining the queue's own retry/backoff for document-processor's ~6% transient failure
rate — this is different from the batch/`/jobs/:jobId` pattern, which is
fire-and-forget-then-poll; here the queue is used for resilience
internally, not to make the endpoint itself async).

**Verify:** a fixture vbpl document whose trial-parse hits a non-citation-quote `dedupeOrdinal` suffix triggers download-to-`temp/` and a
call through the new queue to a **stub** extractor (test double) — fully
provable without a live document-processor. `document-node.parser.spec.ts` gets cases
for `detectDuplicateOrdinals` including a citation-quote fixture proving
zero false positives. `document-processor-handoff-worker.spec.ts` mirrors
`job-worker.spec.ts`'s pattern.

## Phase 5 — Parallel-versioning persistence (Q&A 3e)

Per decision 2. **Keep `document.citationId` unique** (dropping it ripples
into every FK, search, and future projector) — instead, route a
heterogeneous-pipeline-version collision into a shadow table, leaving the
canonical row untouched until reconciled.

- `document.schema.ts` gains `pipelineVersion` (text, default `'legacy'`),
  `nodeSyncOutcome`/`nodeSyncRejectReason`.
- **New table** `server/src/persistence/schema/document-candidate.schema.ts`
  (`document_candidate`: citation_id **not** unique, source, pipeline_version,
  run_id, payload jsonb, node_tree jsonb, pipeline_outcome, reject_reason,
  status `pending|approved|discarded`).
- **New** `server/src/persistence/document-candidate.repository.ts` —
  `insertCandidate`, `listPendingByCitation`, `promote` (the one place an
  existing canonical row is explicitly overwritten — by decision, not
  silently), `discard`.
- **Routing**, added once to `DocumentRepository` and called by all three
  `upsertDocument`s (vbpl/congbao/vanban) before their own write:
  `resolveWriteTarget(citation)` → `{target: 'document'}` for a same-generation re-sync (today's proven content-version-gated path, unchanged)
  or `{target: 'candidate', supersedesDocumentId}` when the existing row's
  `pipelineVersion` differs from `CURRENT_PIPELINE_VERSION`
  (`server/src/persistence/pipeline-version.ts`, a single exported
  constant).

**Verify:** re-syncing a citation already indexed under `pipelineVersion:
'legacy'` through the new cascade writes to `document_candidate`, not
`document` — the existing row is provably untouched (same `updated_at`,
same content). A new integration test exercises `promote` end-to-end
(candidate → real `document`/`document_node` rows, old row's data
superseded only after the explicit call).

---

## Cross-cutting notes

- **Config additions** (Phase 1 for `pipelineLogConfig`, Phase 4 for
  `documentProcessorConfig`): both follow the existing `registerAs` + Joi +
  `app.module.ts` `load[]` pattern exactly (e.g. `crawlConfig`,
  `lawDownloadConfig`) — new env vars get `.default(...)` in
  `env.validation.ts`, same as every existing key.
- **Testing style**: this codebase's `*.spec.ts` files use manual
  `jest.Mocked<T>` construction (not `TestingModule`) for service/repository
  specs, and a parallel `schema/sqlite-schema.ts` + `*.integration.spec.ts`
  suite for real-transaction behavior — Phase 1's transactional-rollback
  claim and Phase 5's `promote` claim both need the integration layer, not
  just mocked-repository unit tests, to be credible.
- **`sqlite-schema.ts` must be updated in lockstep** with every
  `document.schema.ts`/new-table change (Phases 1 and 5) — it's what the
  integration-test suite actually runs against.
- **API consumers** of the removed endpoints (any external caller, script,
  or the Swagger/OpenAPI doc at `/api`) need to migrate to
  `POST /crawl/citation`/`/crawl/citation/batch` — there is no deprecation
  window in this plan; Phase 3 removes the old routes and adds the new ones
  in the same change.

## Critical files

- `server/src/crawl/crawl.controller.ts` — loses six routes and gains two,
  all in Phase 3.
- `server/src/crawl/crawl.service.ts`, `chinhphu-crawl.service.ts` — both
  sync methods get the transactional rewrite (Phase 1) and the Gate 2/Stage
  B queue call (Phase 4).
- `server/src/persistence/document-node.repository.ts` — Gate 3's single
  choke point (Phase 1).
- `server/src/persistence/document.repository.ts` — citation-collision gate
  (Phase 3), `upsertRelations` widening (Phase 2), write-target routing
  (Phase 5).
- `server/src/crawl/document-text-extractor.ts` — the widened port every
  source consumes identically (Phase 4).
- `server/src/crawl/crawl.module.ts` — every phase's new providers land
  here.
- `server/src/persistence/migrations/meta/_journal.json` — Phase 0's
  prerequisite fix.
- `docs/proposal/congbao-source-evaluation.md` — the binary-search/token/relations algorithm Phase 2/3's congbao services must match exactly.
