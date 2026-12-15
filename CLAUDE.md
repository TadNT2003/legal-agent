# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`legal-agent` is a Vietnamese-legal-domain RAG chatbot. Long-term architecture is hybrid retrieval — OpenSearch (BM25) + ChromaDB (semantic) + Neo4j (knowledge graph), fused via RRF, orchestrated by a tool-calling LLM agent, with Postgres as the source of truth. **Much of the retrieval/agent half is still not built** — read `README.md` (target architecture, marks proposal vs. done) before assuming a component exists. Most real work so far is the ingestion pipeline that gets clean, structured legal text into Postgres.

The repo holds several independent packages (no root `package.json`/workspace tooling — each is standalone):

| Package | Role | Stack |
| - | - | - |
| `server/` | Scraping, parsing, persistence, retrieval HTTP API | NestJS, Drizzle, Playwright, BullMQ |
| `document-processor/` | PDF → text via VLM OCR ("Stage B") | Python, FastAPI, pypdfium2, Redis |
| `legal-mcp/` | MCP server exposing `server/`'s `/retrieve/*` API as agent tools (`search_documents`, `get_document`, `get_document_nodes`, `get_references`) | TS, `@modelcontextprotocol/sdk`, default port 3200 |
| `agent-bot/` | PoC Discord legal agent; consumes `legal-mcp` as its tool source | Plain ESM Node/TS (no framework), discord.js, `openai` SDK → Bifrost gateway → self-hosted Qwen ~27B |
| `laws/` | Workflow-A file dataset (data, not code) | — |
| `docs/` | Plans, proposals, evaluation reports, monitoring logs, schema (most docs have a `.vi.md` sibling; English is authoritative unless the doc says otherwise) | — |
| `sandbox/` | Throwaway evaluation scripts (OCR tool trials, eval candidate builders) — not app code | — |

`server/` is deliberately split into **two independent workflows**, not meant to reconcile with each other:

- **Workflow A — `download/` + `catalog/` + `utils/`**: scrapes vanban.chinhphu.vn into a flat file corpus (`laws/`), tracked by a JSON manifest, no database. Offline dataset-building (text processing, ML, ad-hoc analysis), all 14 Điều 4 tiers. Finished and stable.
- **Workflow B — everything else in `server/src/`**: the production ingestion path into Postgres, scoped to **Trung ương only** (tiers 1–9 — local tiers 10–14 have no nationwide effect and are out of scope), **minus tier 4 (Lệnh, Quyết định của Chủ tịch nước) — deliberately excluded**, since most tier-4 instruments are procedural (công bố luật, bổ nhiệm, khen thưởng, …) rather than substantive legal content.

Workflow B is organised as **stages** (vocabulary used throughout `docs/`; module names are domain names, not stage names):

| Stage | What | Where | Status |
| - | - | - | - |
| **A — crawl** | Citation → 3-source cascade **vbpl.vn → congbao.chinhphu.vn → vanban.chinhphu.vn** → `document` + `document_node` tree | `server/src/crawl/`, `persistence/` | Built, evaluated |
| **B — OCR** | Scanned PDF attachments → full text via VLM | `document-processor/`, `server/src/text-extraction/`, `job-queue/document-processor-handoff-*` | Built, evaluated |
| **C — reference extraction** | LLM walks the node tree → `document_reference` rows. **Sole source of `document_reference` rows** — the old deterministic path (vbpl.vn "Lược đồ" `RELATION_LABEL_MAP`/`upsertRelations`/`extractTextReferences`, congbao's relation map) was deleted (commit `d08c186`) | `server/src/reference-extraction/` | Built, evaluated; runs automatically after a successful node sync |
| **D — dangling-ref healing** | Re-link references whose target wasn't in the corpus at extraction time (document-level, node-level, or both) | `server/src/reference-healing/` | **D1 (document-level) built; D2 (node-level) not started** — `docs/plan/stage-d-implementation-plan.md` |

Then, still downstream and mostly unbuilt: CDC + `document_sync_state` + reconciliation (not started) → OpenSearch/ChromaDB/Neo4j projectors (OpenSearch index-admin/backfill/search exists; ChromaDB/Neo4j not started) → production agent/orchestration layer (only the `agent-bot` PoC exists).

## Commands

`server/` (all run from `server/`):

```bash
npm run start:dev       # NestJS dev server with watch mode
npm run build            # nest build
npm run lint              # eslint --fix on src/apps/libs/test
npm run format             # prettier --write on src/ and test/
npm test                    # jest unit tests (rootDir is src/)
npm test -- <pattern>        # single spec, e.g. npm test -- law-tier-classifier
npm run test:cov              # jest with coverage
npm run test:e2e               # e2e tests (test/jest-e2e.json)
```

`legal-mcp/` and `agent-bot/` share the same script shape: `npm run start:dev` (tsx watch), `npm run build`, `npm run check:types`, `npm test`. Their `npm test` runs `node --experimental-vm-modules node_modules/jest/bin/jest.js` (ESM Jest — specs import `describe`/`it`/`expect`/`jest` from `@jest/globals`; `node_modules/.bin/jest` is a POSIX shim that fails under plain `node` on Windows). `agent-bot` also has `db:generate`/`db:migrate` for its own session table.

`document-processor/`: `pytest` (config in `pytest.ini`, dev deps in `requirements-dev.txt`).

Infra, from the repo root:

```bash
cp .env.example .env      # then set strong passwords
docker compose up -d
docker compose ps          # all services should be `healthy` within ~60s
```

`docker-compose.yml` runs postgres, opensearch (+dashboards), chromadb, neo4j, redis, document-processor, and server. `docker-compose.test.yml` is a parallel **`test-legal-agent`** stack (own network/volumes) — the one every Stage A/B/C evaluation in `docs/report/` ran against, so its corpus numbers are not the main stack's.

Server config: copy `server/.env.example` to `server/.env` (separate from the root `.env` used by docker-compose). `server/src/config/env.validation.ts` is the authoritative list of env vars and the app fails fast on startup if a required one is missing — note this now includes `REFERENCE_EXTRACTION_LLM_BASE_URL`/`_API_KEY`/`_MODEL` (Stage C) as **required**, plus `DOCUMENT_PROCESSOR_*` (Stage B) settings. **Under docker compose `server/.env` is not read at all** (it is `.dockerignore`'d and there is no `env_file`): the container gets every var from the compose `environment:` block, and Stage C's `REFERENCE_EXTRACTION_LLM_*` come from the root `.env`, each falling back to `DOCUMENT_PROCESSOR_VLM_*` when unset. So with only the `DOCUMENT_PROCESSOR_VLM_*` set, Stage B and Stage C run on the same model.

Swagger/OpenAPI UI is served at `/api` once the server is running.

**Find the server port from this worktree's `server/.env`, never by probing ports or hunting for a process.** This repo may be checked out as several git worktrees at once (`git worktree list` — e.g. under `.kilo/worktrees/`), each on its own branch with its own `server/.env` and `PORT`. A server answering on some port is *not* evidence it belongs to the worktree you're in — it may be a sibling running different code against the same Postgres. Read `PORT` from the `server/.env` of the directory you're actually in (the primary worktree is `PORT=3000`). Never start a server on a port you picked yourself. If a change doesn't appear to take effect, the cause is almost always a failing `npm run build` — `nest start --watch` keeps serving the last good compile silently — so run `npm run build` before concluding anything about the running server.

**Sending Vietnamese text to the API from Git Bash on Windows: use file-based curl I/O** (`curl --data-binary @body.json -o out.json`), never a shell variable expanded into curl's arguments (`curl -d "$BODY"`). MSYS2 mangles multi-byte UTF-8 in a native exe's `argv[]` — "NĐ-CP" arrives as `N�-CP`, so citations silently come back "not found". This cost a real evaluation run (`docs/report/2026-09-22-stage-abc-integration-evaluation.md` §4); it is a client-side artifact, not a server bug.

## Architecture

### Workflow A — `download/`, `catalog/`, `utils/`

Each is registered directly in `AppModule`; routes are `/downloads/*` and `/catalog/*` (see `server/README.md` for the full list).

- **`download/`** — fetches from vanban.chinhphu.vn only, via `VanBanChinhPhuClientService` (HTTP + cheerio) and `vanban-chinh-phu.parser.ts`. `LawDownloadService` orchestrates single-URL, batch (≤100), and filtered-search downloads. `law-tier-classifier.ts` maps type + issuing body to one of the 14 statutory tiers (Điều 4, Luật 64/2025/QH15); unrecognized types return an error rather than guessing, unless the caller passes `subdirOverride`.
- **`catalog/`** — read-only browsing/serving of what's already downloaded. Never touches the network. Fuzzy title search via `fuse.js` with diacritics folding; multi-attachment documents stream back as a zip.
- **`utils/`** — `LawManifestService` (the `laws/manifest.json` / `laws/download-log.csv` layer, the one shared provider in `LawUtilsModule`) plus pure helpers (`document-matcher.ts`, `tier-definitions.ts`, `text-normalize.util.ts`). Workflow B deliberately doesn't use it.

Every Bộ luật/luật document — base, superseded, and amendment laws alike — lands in one flat `02-luat-nghi-quyet-quoc-hoi/luat-bo-luat/` folder regardless of validity: this dataset is a retrieval text corpus, not a "current law" database.

### Workflow B — `server/src/` ingestion modules

History, briefly: workflow B used to live under one `law-index/` umbrella (and vanban.chinhphu.vn under a separate `crawl-chinhphu/`); both were dismantled into the flat top-level modules below (branch `migration/module-reorganize`). Old `/laws/index/...` routes no longer exist. "Law-index" survives only as the name of the overall ingestion process in `docs/monitoring/law-index-*` filenames. Env var names (`VBPL_BASE_URL`, `LAW_INDEX_MAX_TIER`, …) were intentionally kept for `.env` compatibility even though the config namespace is now `crawl`.

`AppModule` registers `RetrieveModule`, `SyncModule`, `OpenSearchModule`, `CrawlModule` directly. `CrawlModule` in turn imports `PipelineLogModule`, `JobQueueModule` (via mutual `forwardRef()` — see `job-queue/`), `TextExtractionModule`, `DocumentProcessorHandoffQueueModule`, and `ReferenceExtractionModule`; `SyncModule` also imports `ReferenceExtractionModule`. Convention: `DocumentRepository`/`DocumentNodeRepository` are re-provided as flat providers in each consuming module (not exported from a shared module — `persistence/` has no module wrapper), all backed by the one `DbModule` Drizzle pool.

**Stale in-code comments to ignore:** `reference-extraction.module.ts`/`reference-extraction.config.ts` say the module "isn't imported by AppModule/CrawlModule yet", and `crawl.module.ts` talks about swapping `NullDocumentTextExtractor` for a real implementation. Both have since happened — trust the actual `imports`/`providers`, not those comments.

#### `crawl/` — Stage A

**Entry point: `DocumentSyncCascadeService`.** Every sync is by citation (never by URL) and tries the three sources in order, stopping at the first that finds the document. A source error is logged and falls through to the next source.

- **vbpl.vn (primary)** — `VbplClientService` drives a headless browser (Playwright), since vbpl.vn is a Next.js SPA whose data renders client-side (not worth reverse-engineering its Server Action/RSC protocol). It returns raw DOM extractions; `vbpl.parser.ts` turns them into typed objects. Chosen as primary for its validity-status field (`Tình trạng hiệu lực` → `document.status`) and clean server-rendered full text. `VbplSitemapService` does plain-HTTP discovery against `sitemap.xml` (Trung ương block only). **Gate 2** (`CrawlService.resolveGate2`): falls back to downloading the original scanned document and sending it through Stage B when vbpl.vn has no "Nội dung" text, or when a trial parse finds genuine duplicate Điều/Khoản ordinals. **Caveat: vbpl.vn is WAF-blocked from the evaluation environment** — every evaluated document so far actually resolved via congbao/vanban, so this leg is exercised in code but never validated end to end.
- **congbao.chinhphu.vn (second)** — plain HTTP, no browser. `CongbaoDiscoveryService` resolves a bare citation to a document URL by binary search over date-sorted category-listing pages (~9 GETs; see `docs/proposal/congbao-source-evaluation.md`). `CongbaoClientService` extracts text **deterministically** from congbao's own PDF/DOCX inline — no Stage B/VLM involved. PDF text goes through the `congbao-pdf` profile of `text-normalization/legal-text-normalizer.ts`, which strips the running "CÔNG BÁO/Số …" page header and conservatively rejoins printed line-wraps (the PDF text layer is one line per printed line). The extracted text is kept as `raw_source.originalText`, with the profile and per-step counts in `raw_source.textNormalization`; congbao's `content_version` hashes the original, not the normalized text. Persisted via `CongbaoDocumentRepository`.
  - Discovery binary-searches each category on the target's (year, number) among same-suffix items, and tolerates congbao's own spellings (no leading zero, Pháp lệnh without `PL-`, year-less `N/NQ-UBTVQH{term}`).
  - It resolved **nothing** until 2026-12-12: a site redesign broke the listing parser, and a year-only search missed most documents. See `docs/monitoring/law-index-flagged-documents.md` §30.
  - Every evaluation corpus before that fix came from vanban.chinhphu.vn only.
- **vanban.chinhphu.vn (last resort)** — `ChinhPhuCrawlService`, plain HTTP + cheerio, reusing `download/`'s `VanBanChinhPhuClientService`/parser (re-provided as `crawl/`'s own instance). It has no server-rendered text at all, so attachments **always** go through Stage B. It has no validity field either, so `document.status` stays `null`. Persisted via `ChinhPhuDocumentRepository`.
- Both non-vbpl repositories are deliberately separate from `DocumentRepository`, whose citation-collision/consolidation logic targets vbpl.vn-specific failure modes (e.g. "Không số" citation reuse). They never overwrite a document already indexed under the same citation by another source (they skip with a `skippedReason` instead), and they share `DocumentRepository.resolveOrCreateIssuingBody`.

For every source, `upsertDocument` → `syncNodes` runs in **one transaction**. A "cấu trúc lạ" structural reject (`NodeSyncRejectedError`, **Gate 3**) rolls back both, leaving zero rows. On `nodeSyncOutcome === 'synced'`, the service then calls `ReferenceExtractionService.extractAndPersist` (Stage C) **outside** that transaction. A Stage C failure is logged and does not undo the sync. A document with no usable text is persisted as `index_scope: 'metadata_only'` with no node tree and gets no references.

`document-node.parser.ts` (pure, DI-free) first runs `fullText` through `text-normalization/legal-text-normalizer.ts` (NFC, quote typos, blank lines, rejoining hard-wrapped "…tại / Điều N …" cross-references — §31; every step idempotent, with per-step counts), then turns it into the tree: `can_cu` (the "Căn cứ…" preamble, which Stage C relies on), `phan`/`chuong`/`muc`/`tieu_muc`/`dieu`/`khoan`/`diem`/`phu_luc`. HTML `<table>` blocks must be line-anchored (`HTML_TABLE_OPEN`/`CLOSE`). Parser edge cases are logged in `docs/monitoring/document-node-parser-edge-cases.md`.

Search: `FallbackSearchService` backs `GET /crawl/search` (read-only, persists nothing). It tries vbpl.vn with the full filter set, then congbao, then vanban.chinhphu.vn (keyword/org/year subset via `ChinhPhuSearchService`). Fallback happens only on zero results or vbpl.vn rejecting an unrecognized `issuingBody` label. A real vbpl.vn outage (`BadGatewayException`) or a held browser lock (`ConflictException`) propagates instead of silently falling back. The response is a `{ source, result }` envelope.

`PipelineLogService` (`pipeline-log/`) appends every gate/reject/fallback/error event to `log/stage-a-events.jsonl`. **Inside the docker `server` container that's `/log/…`** (`PIPELINE_LOG_DIR=/log`, bind-mounted from the repo-root `log/` of whichever compose stack is running). Check that path first when tracing why a document ended up `metadata_only`.

#### `text-extraction/` + `job-queue/document-processor-handoff-*` — the server side of Stage B

The `DOCUMENT_TEXT_EXTRACTOR` port (`crawl/document-text-extractor.ts`) is bound in `DocumentProcessorHandoffQueueModule` to `DocumentProcessorHandoffQueueService`, a BullMQ retry queue (`attempts: 3`) in front of `DocumentProcessorTextExtractorService`. That service downloads attachments (`DocumentDownloadService`), POSTs to `document-processor`, and polls for the result. `DOCUMENT_PROCESSOR_TIMEOUT_MS` defaults to 10 minutes. Raise it well past that before real traffic: a 163-page document took ~100 minutes, and the poll-timeout path resolves normally instead of retrying, so a too-low timeout silently drops large documents to `metadata_only`.

#### `reference-extraction/` — Stage C

`ReferenceExtractionService.extractAndPersist(documentId, citation)` works in four steps:
1. `reference-extraction.node-walker.ts` (a pure function) splits the node tree into units. Over-length Điều are hard-truncated at `REFERENCE_EXTRACTION_CHUNK_CHARS`, not chunked.
2. `BifrostReferenceExtractorService` calls the Bifrost LLM gateway through the `openai` SDK (the `LLM_REFERENCE_EXTRACTOR` port), with an in-process retry-with-correction loop (`REFERENCE_EXTRACTION_MAX_RETRIES`).
3. `reference-extraction.parser.ts` validates the response.
4. `DocumentRepository.insertLlmReference` writes the rows.

`reference_type` values: `cites`, `amends`, `repeals`, `corrects`, `implements`, `guides`, `has_basis`, `explains`, `promulgates`, `consolidates`, `defines_term`. Every row carries a confidence score; there is no threshold filter, everything is written. Rows also carry `source_citation`/`target_citation` columns (with an index on `target_citation` that Stage D is meant to use).

Mechanics that matter when touching this:
- `insertLlmReference` **only inserts**. It dedups on source document + source node + target identity + `targetNodeId` + reference type + change type, where the target identity is `target_document_id` once resolved and `target_citation` while not (`buildLlmReferenceDedupWhere`, shared with Stage D1).
  - Re-running extraction to "fill in" a node-level dangling row therefore creates a duplicate unless the old row is deleted first.
  - Stage C re-runs on unchanged documents (where `syncNodes` keeps the tree and still reports `synced`) depend on this key to stay idempotent, so never add `raw_citation_text` to it: that text varies between LLM runs.
  - Title-only unresolved references still collapse per node and type (flagged-documents §28).
- `document_reference.source_node_id` is `ON DELETE CASCADE`. Any node-tree rebuild therefore deletes every reference sourced from that document, which is why `POST /sync/nodes/rebuild` always re-runs Stage C in the same request.
- `target_node_id` is `ON DELETE SET NULL`, and node rebuilds mint new UUIDs. So rebuilding a *target* document turns inbound node-level references dangling. This is one of Stage D's three dangling categories.

Plan and rationale: `docs/plan/reference-extraction-plan.vi.md` (Vietnamese is the primary doc for this one).

#### `persistence/`

Drizzle schema (`schema/*.schema.ts`), `db.module.ts` (uses the `postgresConfig` namespace), and the repositories. `document.repository.ts` contains:
- `upsertDocument`, gated on a `content_version` hash so unchanged re-scrapes are no-ops
- the citation-collision guard
- `resolveOrCreateIssuingBody`
- `insertLlmReference`
- `findDanglingByTargetCitation`/`resolveDanglingReferenceTarget`/`listDanglingReferences` (Stage D1)
- `findDocumentIdByCitation`/`findDocumentByEquivalentCitation`: match across spellings of one citation (`4/2023` ↔ `04/2023`, `PL-` ↔ bare `UBTVQH` for a Pháp lệnh; `citation-equivalence.ts`, flagged-documents §35). Stored citations keep the source's own spelling, so never compare `citation_id` with `eq()` in new code
- read/search/delete methods used by `retrieve/`

`document-node.repository.ts`'s `syncNodes()` deletes and reinserts a document's whole tree, skipped when content is unchanged and nodes already exist. It accepts a minimal `DocumentTextSource { fullText }`, so every source can feed it. Full text is also kept flat in `document.raw_source` (jsonb). `migrations/` and `drizzle.config.ts` (server root) point at `./src/persistence/...`.

- The schema is **not** a verbatim copy of `docs/schema/legal-agent.dbml`; the DBML has been revised to match what shipped. The schema files' own comments explain each deviation, and `docs/schema/database-design.md` has the full four-store design.
- **Known gap: `migrations/meta/` has no snapshot JSON for 0006/0007.** As a result, `npm run db:generate` offers to recreate 0007's already-applied indexes as a new migration, which would fail if run. If it generates that spurious migration, delete it and its snapshot, restore `_journal.json`, and don't apply it.

#### `retrieve/`, `sync/`, `job-queue/`, `opensearch/`

- **`retrieve/`** — read/search/delete over synced rows: `GET /retrieve`, `/retrieve/nodes`, `/retrieve/references`, `/retrieve/issuing-bodies`, `/retrieve/:id`, `DELETE /retrieve/:id`, `DELETE /retrieve`. This is the API `legal-mcp` wraps (read routes only, never the DELETEs). Array query params use repeated keys (`documentTypes=A&documentTypes=B`), not `[]`. String filters must be NFC: an NFD string silently matches zero rows.
- **`sync/`** — maintenance over existing Postgres data. It never scrapes, though the Stage C routes do call the LLM.
  - `PATCH /sync/refs/document|all|batch`: document-level dangling-ref heal.
  - `POST /sync/refs/extract-llm`: re-run Stage C for one document.
  - `POST /sync/nodes/rebuild`: re-parse stored `fullText` into a fresh tree, then re-run Stage C. Use it to apply a parser fix retroactively.
  - `POST /sync/text/renormalize` (`{documentIds?, dryRun?}`): re-apply each document's stored normalization profile to its `raw_source.originalText` with the current rules; a changed document gets the new `fullText` plus a node rebuild and Stage C re-run. Use it to apply a `text-normalization/` rule change retroactively. Run `dryRun: true` first (no ids needed); writing requires explicit `documentIds` (≤50). Documents without a stored original (non-congbao-PDF sources, congbao PDFs synced before 2026-12-12) are skipped.
  - `GET /sync/refs/dangling`: list dangling refs.
  - Known debt: `PATCH /sync/refs/*` still heal with their own two copies of the old algorithm (`SyncService.healRefsForTarget`, `syncRefsBulkByCitation`'s inline loop), which re-derive the citation with a regex over `raw_citation_text` instead of using `target_citation`. Prefer `reference-healing/`. `crawl/`'s end-of-batch heal already uses D1 (the old `DocumentRepository.healDanglingReferences` was deleted).
- **`reference-healing/`** — Stage D. So far only D1:
  - `PATCH /reference-healing/document-level` (`{citation?}`) heals rows from `target_citation`. Because `target_document_id` is part of the reference dedup key, a row whose resolved form already exists is deleted as a duplicate (`outcome: 'merged'`) instead of updated.
  - `GET /reference-healing/dangling?taxonomy=document|title_only|node` is a paginated, read-only audit. The `node` bucket is only an upper bound on node-level dangling: references that never named a target node look identical in storage, because the locator isn't persisted.
- **`job-queue/`** — no controller; wired in only through its mutual `forwardRef()` with `CrawlModule`. `CrawlController` injects `JobQueueService`, and `JobWorkerService` (`job-worker.ts`) injects the crawl services to run jobs. A single BullMQ worker with concurrency 1, since the vbpl.vn browser lock would serialize jobs anyway. `'cascadeSyncBatch'` → `DocumentSyncCascadeService.syncByCitationsBatch` is the only job type any route can submit. The `'crawlAll'`/`'crawlBatch'`/`'crawlUpdateBatch'`/`'searchAndSync'` cases in `job-types.ts`/`job-worker.ts` are dead code left from removed endpoints. An already-`active` job **cannot** be cancelled through the API (only `waiting` jobs can); stopping one mid-run means stopping the server.
- **`opensearch/`** — index/alias lifecycle (`IndexAdminService`) and backfill/reproject/search (`OpenSearchService`) for a legal-provisions index rolled up to Điều (`legal-provisions.mapping.ts`, `provision.projection.ts`). Routes: `PUT /opensearch/index`, `GET /opensearch/status`, `POST /opensearch/backfill`, `POST /opensearch/reproject`, `PATCH /opensearch/aliases`, `DELETE /opensearch/index/:version`, `POST /opensearch/search`. Projection is manual/on-demand only; nothing propagates Postgres writes automatically (there is no CDC). `docs/plan/opensearch-projector-plan.md`'s header still says "not started", which is out of date.

### `document-processor/` — Stage B service (Python/FastAPI)

Implements `docs/plan/document-processor-implementation-plan.md`. A permanent app service, a sibling of `server/`; it is not `sandbox/` and not `docker/` (that folder holds Dockerfiles for off-the-shelf images only). It handles **PDF only**: `.doc`/`.docx`/`.rtf` are rejected, so those documents permanently stay `metadata_only`.

FastAPI app (`app/main.py`), single uvicorn worker. `POST /extract` always returns `200 {jobId}`. A format or seal rejection only ever shows up as a terminal `status:'rejected'` from `GET /extract/{jobId}`, never as an HTTP error, because a non-2xx would trigger the caller's BullMQ retry for an outcome that retrying can't change.

Per-page pipeline (`app/jobs/runner.py`, `app/pipeline/`):
1. Magic-byte format check.
2. Content-hash + Redis checkpoint resume check.
3. `pdf_inspector` classify (descriptive only; every accepted page goes to the VLM).
4. `pypdfium2` render. It is **not** safe under concurrent access; this caused a real corruption bug, since fixed.
5. Bifrost VLM call (model `SDS-AI/softdream`).
6. Parse the seal-marker self-report (`[[SEAL:NONE|SIGNATURE_ONLY|CONTENT]]`). **Any page resolving to `CONTENT` rejects the whole document**, and this is the dominant cause of PDF `metadata_only` outcomes.
7. Normalize (strip markers and code fences, line-anchor `<table>` tags).
8. Join pages in order.

Per-page retry is 3 inner attempts × 3 outer rounds.

Job/page state lives in Redis on logical DB `/1`, separate from BullMQ's `/0` (`app/jobs/store.py`). Page checkpoints are keyed by content hash, so a caller-side retry with a fresh `jobId` resumes completed pages. `app/recovery.py` re-launches in-flight jobs when the process starts. Events go to `log/document-processor-events.jsonl`.

**Known open defect:** VLM output is not deterministic. One document's letterhead repeated 291× in one run and came back clean on a plain re-sync. It hasn't been investigated at corpus scale (`docs/report/2026-09-19-stage-c-backfill-evaluation.md` §6).

Deployed as the compose `document-processor` service on **host port 8008** (chromadb owns 8000). It needs `DOCUMENT_PROCESSOR_VLM_BASE_URL`/`_API_KEY`/`_MODEL` in the root `.env`, plus `server/.env`'s `DOCUMENT_PROCESSOR_BASE_URL=http://localhost:8008`.

### `legal-mcp/` and `agent-bot/`

- **`legal-mcp/`** — the reusable retrieval harness: an MCP server (Streamable HTTP) that talks to `server/` only over HTTP (`LAW_API_BASE_URL`) and never to Postgres directly. By design it offers **retrieval tools, not a baked-in agent workflow**, so any agent or model can consume it. Model-specific prompting compensations belong in the consumer, not here. `docs/plan/legal-mcp-plan.md`'s "not started" header is out of date.
- **`agent-bot/`** — PoC Discord bot (mention or DM) plus a manual `POST /agent/chat` Express route. It runs a hand-rolled `openai`-SDK tool-calling loop over `legal-mcp`'s tools and stores sessions in Postgres (its own Drizzle schema). Two quirks specific to its LLM: the self-hosted Qwen behind Bifrost needs `reasoning_effort: "none"` to disable hidden reasoning, and the system prompt has to spell out a numbered search → fetch-nodes → answer order. Background and design: `docs/plan/agent-bot-plan.md`.

### `laws/` — the workflow-A dataset

A data directory, not source code. It has 14 tier folders (`01-hien-phap/` … `14-quyet-dinh-ubnd-cap-huyen/`) mirroring Điều 4 of Luật 64/2025/QH15 (see `laws/README.md`). `manifest.json` tracks every downloaded file, and `download-log.csv` is an append-only HTTP log. Only `download/`/`catalog/` write here. Manual edits to `manifest.json` will drift from what's actually on disk.

### Config pattern

The server uses `@nestjs/config` `registerAs` namespaces:
- core ones in `server/src/config/configuration.ts`: `app`, `postgres`, `opensearch`, `neo4j`, `chromadb`
- the rest colocated with their modules: `lawDownload`, `crawl`, `jobQueue`, `opensearchProjector`, `pipelineLog`, `documentProcessor`, `referenceExtraction`

All of them are loaded globally in `AppModule` and validated by one Joi schema (`env.validation.ts`). When adding an external dependency, add a `registerAs` factory plus Joi keys, and add the factory to `AppModule`'s `load` array. Don't read `process.env` ad hoc in services.

The one exception is `drizzle.config.ts` (server root): a standalone `drizzle-kit` CLI config that reads `POSTGRES_*` through `dotenv`. `legal-mcp`/`agent-bot` use a plain `config.ts` with a fail-fast `requireEnv` helper instead.

### Planned but not implemented

Check `README.md` and `docs/schema/database-design.md` before building against these:

- **Stage D2** node-level healing. D2 needs a delete-then-re-extract because of the insert-only dedup described above.
- CDC (Debezium Server) → `document_sync_state` → reconciliation job.
- ChromaDB and Neo4j projectors, and automatic (CDC-driven) OpenSearch projection.
- RRF fusion and a production agent/orchestration layer beyond the `agent-bot` PoC.

`docs/vn-legal-document-structure.md` describes the Vietnamese legal-document hierarchy (the 14 tiers and the Điều/Khoản/Điểm structure). Read it before changing tier classification or designing chunking.

### Where evaluation stands

`docs/report/` holds dated, bilingual evaluation reports. Start with `2026-09-19-stage-abc-pipeline-overview.md`, then `2026-09-22-stage-abc-integration-evaluation.md`, then `2026-12-12-stage-abcd-reload-evaluation.md`, then `2026-12-12-congbao-source-measurement.md`, then `2026-12-15-congbao-200-rerun-comparison.md`.
- 22/09 ran 200 genuinely new citations through A→B→C on the test stack: 185 synced, 0 pipeline errors. Corpus afterwards: 584 documents (344 with full text), 6,476 references, 46.6% of them dangling.
- 12/12 rebuilt the test stack from an **empty** database and re-ran the same 200 through A→B→C→D1: 181 synced (87 full, 94 `metadata_only`), 1,774 references. The 22/09 corpus no longer exists.
- 12/12 also found that congbao resolved 0/200 (flagged-documents §30), and that Stage C output varies materially between runs: an additive re-run added +51% rows.
- 2026-12-14 re-ran the same 200 from an empty database with congbao fixed (§30) and the same Stage C model as 12/12 (`SDS-AI/softdream`): 193 found (175 full, 18 `metadata_only`; 172 from congbao), 4,027 references. **That is the test stack's current corpus** (`2026-12-15-congbao-200-rerun-comparison.md`).

Open threads:
- flagged-documents §36: wrapped cross-reference lists in congbao PDF text ("Điều 27, Điều 28 …", "Chương III Nghị định này", "Phụ lục I ban hành kèm theo …") read as headings. Fixed in code (`isInlineUnitReference`, shared by the normalizer and the parser), but the 30 affected test-stack trees are not rebuilt yet (`POST /sync/nodes/rebuild`). `detectStructureAnomalies` now logs a bent tree as `gate3`/`flagged`.
- flagged-documents §37 (open): congbao documents printed across several Công báo issues are stored truncated (text ends "(Xem tiếp Công báo số …)"); 6 on the test stack, e.g. 51/2014/QH13 stops at Điều 41 of 133.
- 6 citations from 2018–2025 congbao should carry but didn't resolve (report §8); the `title_only` reference share rose to 45%.
- vbpl.vn has never been validated end to end.
- VLM non-determinism hasn't been studied at scale.
- A duplicate-node-path backfill is paused at 70/636 (`2026-08-05-phase0-duplicate-node-paths.md`).
- `PATCH /sync/refs/all` hasn't been run since the last evaluation.

A round-2 200-candidate sample is staged in `docs/monitoring/stage-abc-eval-round2-candidates-200.*` (built by `sandbox/stage-abc-eval/build-abc-eval-candidates-round2.js`).

## Running a scrape/backfill pass

When asked to scrape more documents (e.g. "scrape tier N", "backfill the remaining X documents"), follow this workflow; it's what has actually worked in practice.

**Endpoints** (`crawl.controller.ts`; the controller has no route prefix):
- `POST /crawl/citation`: one document. Body is `{citation, issuingYear?, issuingBody?, force?}`.
- `POST /crawl/citation/batch`: same shape, up to 100 citations, run as an async BullMQ job. Poll `GET /jobs/:jobId` for `{status, processed, total, result}`. A per-citation failure lands in `result.errors` without failing the job. `POST /jobs/:jobId/cancel` only works on a job that is still `waiting`.
- `GET /crawl/search`: read-only discovery.
- `GET /retrieve`: the same filters, run against rows already in Postgres.

The old per-URL, per-source, and bulk endpoints (`/crawl/url`, `/crawl/chinhphu/url`, `/crawl/batch`, `/crawl/all`, `POST /crawl/search`) were **removed** (`docs/plan/stage-a-implementation-plan.md` Phase 3). Candidates are identified and synced **by citation**.

**1. Discover candidates.** Prefer the offline catalog `docs/legal-document-catalog.json` (11,609 entries; clean `citation`/`issuing_year`/`issuing_body` fields that map straight onto the batch DTO). **It is gitignored and may not be present in your checkout**; if it's missing, ask the user where it is rather than assuming it doesn't exist.

Only fall back to live discovery via `GET /crawl/search?documentTypes=…&issuingBodies=…` (`pageSize=100`) when no catalog covers the pass. Known flaky spots (`docs/monitoring/law-index-flagged-documents.md` §8):
- `keyword` appears to ignore the query.
- Some `documentTypes` values (e.g. `"Hiến pháp"`) return `total: 0` or time out once `pageSize` is set.

To cross-check, fetch `https://vbpl.vn/sitemap.xml` directly over plain HTTP. The Trung ương block is `sitemap/1.xml`–`sitemap/12.xml`, and its slugs are ASCII and human-readable (e.g. `hien-phap-nam-1959--889`), so you can grep them.

**2. If you discovered via `GET /crawl/search`, never trust its `citation`/`title`/`issuingBody` fields.** vbpl.vn search results have a confirmed mojibake bug (UTF-8 decoded as Windows-1252 in `VbplClientService.searchDocuments`). `sourceUrl` is unaffected, so:
- Dedupe merged candidate lists, and diff against Postgres (`document.raw_source->>'sourceUrl'`), by `sourceUrl`.
- Before calling `/crawl/citation`, resolve a clean citation for each candidate from the sitemap slug or the catalog.

Deduping by the corrupted citation once collapsed ~50 distinct pre-1976 "Không số" documents into one (flagged-documents §9).

**3. Sync via `POST /crawl/citation/batch` in chunks.** Start with ~20 as a stability check, then continue in chunks of ~50, reporting results after each chunk. Large unattended single-shot batches have collapsed before (flagged-documents §6). Send request bodies from a file (see the UTF-8 note under Commands).

Before starting, check the server is actually up: `curl http://localhost:<PORT>/api`, with `PORT` taken from this worktree's `server/.env`. After any gap, assume it died and restart it. If a run is interrupted (machine or Docker restart, or a deliberate stop), recover by diffing the chunk's citation list against Postgres and resubmitting only the remainder.

Expect a typical Stage B pace of several minutes per OCR'd document. Expect a sizeable `metadata_only` share: `.doc`/`.rtf` attachments are out of Stage B's scope, and seal-over-content rejections are by design. Neither is a failure.

**4. Between chunks, drop both synced *and* permanently-skipped candidates** from your pending list. `upsertDocument`'s citation-collision guard returns `{documentId: null, skippedReason}` for a document that collides with an already-`không còn hiệu lực` row under the same citation (common for pre-1990s "Không số" documents). That outcome is deterministic, so retrying it is wasted work.

Track what remains in `docs/monitoring/law-index-pending-<name>-resync.csv`, and delete that file once the pass completes.

**5. After the pass, heal dangling references.** The batch endpoint runs the D1 heal once when it finishes, but a pass driven by individual `POST /crawl/citation` calls gets no heal at all. Either way, run `PATCH /reference-healing/document-level` (no body) once at the end, checking `GET /reference-healing/dangling` before and after. Prefer it over the older `PATCH /sync/refs/all`, which guesses citations from raw text. Node-level dangling refs wait for Stage D2. Every source now gets references through Stage C, including vanban.chinhphu.vn documents once Stage B has OCR'd them. Only `metadata_only` documents produce none.

**6. Log any new pipeline bug** in `docs/monitoring/law-index-flagged-documents.md` and its sibling CSV, following the existing per-section format (root cause, fix, regression test, example). Stage B issues go in `docs/monitoring/document-processor-flagged-documents.md`. These files are the project's only record of data-quality issues and are meant to be appended to.
