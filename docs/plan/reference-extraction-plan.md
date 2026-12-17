# LLM-based legal cross-reference extraction

## Context

Two gaps motivate this:

1. **vanban.chinhphu.vn documents get zero `document_reference` rows, permanently, by current design** — that source has no "Lược đồ" relations tab and (until `document-processor` finishes OCR-ing an attachment) no full text either. `ChinhPhuCrawlService.syncDocument` never even calls the existing regex extractor.
2. **The existing regex extractor is citation-number-only.** `document.repository.ts`'s `extractBodyReferences`/`classifyBodyReference` (~line 794-843) matches a numeric citation pattern (`CITATION_RE`, e.g. `63/2024/NĐ-CP`) and classifies by surrounding keywords. A reference that names a law by title only — "Điều 3 Bộ luật Dân sự", no number — is invisible to it on *either* source, vbpl.vn included.

Investigating this session's separate vbpl.vn-reachability issue surfaced that vanban.chinhphu.vn is likely to carry a growing share of the corpus in some environments, which makes gap (1) concrete rather than theoretical, and (2) is what the user wants closed regardless.

The `document_reference` schema was **already built anticipating this**: `extractionMethod` enum (`deterministic`/`llm` — currently never set to `'llm'` by anything) and `confidence: real` (currently always null) exist and are simply unpopulated. `sourceNodeId`/`targetNodeId` (→ `document_node.id`) also already exist but are explicitly deferred here (see Decisions).

**Decisions already made with the user (do not relitigate):**
- Extraction approach: **LLM-prompt-based**, reusing the Bifrost gateway already used by `document-processor`'s VLM call and `agent-bot`'s LLM client — not a trained NER model.
- Granularity: **document-level only** (`sourceDocumentId`/`targetDocumentId`). Điều/Khoản-node-level resolution (`sourceNodeId`/`targetNodeId`) is an explicit fast-follow, out of scope here.

## Approach

### 1. New module: `server/src/reference-extraction/`

Sibling to `text-extraction/`, not folded into `crawl/` or `persistence/` — it's consumed by three places (`crawl.service.ts`, `chinhphu-crawl.service.ts`, `sync/`'s backfill), same cross-cutting shape `text-extraction/` already has. Mirror `text-extraction/`'s port pattern (`text-extraction/document-text-extractor.ts` + `text-extraction.module.ts`, which deliberately keeps the module thin — providers only, no controller, no token binding — and lets the DI token get bound elsewhere):

- `reference-extraction.module.ts` — providers only (`BifrostReferenceExtractorService`, config), following `text-extraction.module.ts`'s minimal shape.
- `reference-extraction.config.ts` — `registerAs('referenceExtraction', ...)`, same pattern as `crawl/crawl.config.ts`.
- `llm-reference-extractor.ts` — port interface + DI token + `ExtractedReferenceCandidate` type.
- `reference-extraction.prompt.ts` — pure string template (DI-free).
- `reference-extraction.parser.ts` — pure functions: `chunkText`, `parseLlmResponse` (strips code fences defensively before `JSON.parse`, same defensive habit as `document-processor`'s normalize step), `dedupeCandidates` (collapses duplicate mentions from chunk overlap).
- `bifrost-reference-extractor.service.ts` — real implementation, `openai` SDK against Bifrost.
- `reference-extraction.service.ts` — orchestration: `extractAndPersist(documentId, ownCitationId, fullText)`.

**Persistence stays inside `DocumentRepository`** — the new module never touches Drizzle directly; it calls repository methods (below), preserving the existing rule that `DocumentRepository` owns all `document_reference` writes.

### 2. LLM call design

- **Chunking is required**: a long Bộ luật's `fullText` won't fit reliably in one completion. Line-aligned char chunks (`REFERENCE_EXTRACTION_CHUNK_CHARS`, default 12000) with overlap (`REFERENCE_EXTRACTION_CHUNK_OVERLAP_CHARS`, default 800) so a mention isn't split across a boundary.
- **One call per chunk does both extraction and classification.** Request shape follows `agent-bot/src/agent/agentService.ts`'s exact precedent — note the real pattern there: `llmClient.ts` is just `createLlmClient()` returning `new OpenAI({baseURL, apiKey})`; the actual reasoning-effort workaround lives in `agentService.ts`:
  ```ts
  const REASONING_EFFORT_NONE = 'none' as unknown as NonNullable<
    ChatCompletionCreateParamsNonStreaming['reasoning_effort']
  >;
  ...
  reasoning_effort: REASONING_EFFORT_NONE,
  ```
  Reuse this exact cast — required for this Bifrost/Qwen deployment.
- **Prompt asks for a JSON array only**, one object per mention: `{ rawText, targetCitation: string|null, targetTitle: string|null, referenceType, changeType: string|null, confidence: number }`. Classification categories mirror `vbpl.parser.ts`'s `RELATION_LABEL_MAP` (lines 32-177), restricted to the 9 types where "this document is always the source" makes sense for a body-text mention: `cites, amends, repeals, corrects, implements, guides, has_basis, explains, promulgates` — **excluding `defines_term`** (the schema comment reserves it for a separate future definition-extraction feature).
- **No `response_format` json mode** — neither `document-processor`'s VLM call nor `agentService.ts` uses it against this Bifrost deployment, so it's an unvalidated bet; rely on strict prompt instructions + defensive parsing instead.
- **Retry: single-tier, not `document-processor`'s two-tier ladder.** That ladder exists because a VLM job runs for tens of minutes; a chat completion here is seconds, and every call site already wraps this in try/catch (matching how `extractTextReferences` is already called). Default 3 attempts (`REFERENCE_EXTRACTION_MAX_RETRIES`), short backoff; a parse-failure retry appends a corrective instruction ("respond with only the JSON array"). Final failure throws — caller's existing try/catch logs and continues.

### 3. Target-document resolution

Extend `document.repository.ts`:
- `targetCitation` present → reuse `findDocumentIdByCitation` unchanged (same lookup the regex path uses).
- `targetCitation` null, `targetTitle` present → new `findDocumentIdByTitle(title): Promise<string | null>`.
- Neither → `null` (dangling by construction, same as today).

`document-matcher.ts` (workflow-A's fuzzy matcher) is **not directly reusable** — it's typed against `ManifestEntry` (an in-memory flat-file manifest) and assumes the whole candidate set is preloaded; loading every `document.title` per lookup doesn't scale. What **is** reusable: the `fuse.js` dependency already in `server/package.json`, and `text-normalize.util.ts`'s `foldDiacritics` (already DI-free — `text.normalize('NFD').replace(...).replace(/đ/gi, 'd')`, same helper `document-matcher.ts` itself imports).

`findDocumentIdByTitle` v1: normalize the query title with `foldDiacritics`, bounded Postgres `ILIKE` prefilter (`LIMIT 100`) to fetch a small `{id, title}` candidate set, rank with `Fuse.js` in memory (same 0.4 threshold convention as `document-matcher.ts`), return top match under threshold else `null`. A `pg_trgm`/GIN-index upgrade is an explicit fast-follow if the `ILIKE` prefilter proves imprecise — not built now.

**Flag, don't fix:** the existing heal endpoints (`PATCH /sync/refs/document|all|batch`) re-derive a citation number from `raw_citation_text` to heal dangling refs — a name-only dangling reference has nothing to extract, so it won't self-heal once its target is later scraped. Worth a line in the PR description; not this plan's job to fix.

### 4. Wiring — run alongside the regex extractor, don't replace it

The regex extractor is free and already correct for the numeric-citation case. The LLM step's value is (a) name-only references, and (b) vanban.chinhphu.vn documents where *neither* extractor runs today. Both write through `DocumentRepository`'s existing dedup path — **generalize, don't duplicate it**: extract the shared `dedupWhere` logic currently duplicated between `insertReferenceIfNotExists` (line 542) and `insertReferenceIfNotExistsCheck` (line 589) into one private helper, then add `insertLlmReference(params: {..., confidence: number})` on top of it, setting `extractionMethod: 'llm'`. If the LLM and regex path agree on `(target, referenceType, changeType)`, the existing dedup key silently collapses them into one row; genuine disagreements produce two rows — acceptable, no consumer depends on exactly-one-row-per-reference today.

Three call sites, each a new try/catch immediately after the existing extraction step, same `if (parsed.fullText !== null)` guard already there:
- `crawl.service.ts` `syncDocument`, right after the existing `extractTextReferences` try/catch (~line 281-286).
- `crawl.service.ts` `updateDocumentByUrl`, the mirrored block (~line 403-410).
- `chinhphu-crawl.service.ts` `syncDocument` (~line 172-191) — **also wire in the existing, currently-unused regex `repo.extractTextReferences(documentId, parsed)` call here in the same change** (it's fully written, just never invoked for this source). Both go inside the same `if (parsed.fullText !== null)` block that already guards `nodeRepo.syncNodes`.

**Backfill:** new `POST /sync/refs/extract-llm` (sibling to the existing `POST /sync/refs/extract`, not a mode flag on it — keeps that endpoint's contract unchanged, matches the existing one-endpoint-one-job convention). `SyncController.reExtractLlmRefs` → new `SyncService.reExtractLlmReferences(documentId)`, structured exactly like `reExtractTextRefs` (`sync.service.ts` lines 338-364): load `document.rawSource.fullText`, call `ReferenceExtractionService.extractAndPersist`, return counts. This is the path that backfills chinhphu.vn documents once OCR text lands, with no vbpl.vn/chinhphu.vn network dependency.

### 5. Config — no schema migration needed

`extractionMethod`/`confidence` already exist on `document_reference`; title-resolution v1 uses plain `ILIKE`, no new extension.

- `server/package.json`: add `"openai"` (match the version already pinned in `agent-bot/package.json`).
- `server/src/config/env.validation.ts`: `REFERENCE_EXTRACTION_LLM_BASE_URL` (required, uri), `REFERENCE_EXTRACTION_LLM_API_KEY` (required), `REFERENCE_EXTRACTION_LLM_MODEL` (required), `REFERENCE_EXTRACTION_CHUNK_CHARS` (default 12000), `REFERENCE_EXTRACTION_CHUNK_OVERLAP_CHARS` (default 800), `REFERENCE_EXTRACTION_MAX_RETRIES` (default 3), `REFERENCE_EXTRACTION_MIN_CONFIDENCE` (default 0).
- `reference-extraction.config.ts` reads these via `registerAs`, following `crawl.config.ts`'s pattern.
- **Insert policy**: default `MIN_CONFIDENCE = 0` — insert everything with its confidence recorded rather than threshold-gating; no live consumer depends on a confidence bar today (`GET /retrieve/references` doesn't even expose the column yet), so silently dropping under-threshold rows would just hide information a future consumer could otherwise filter on.

### 6. Verification

Unit tests:
- `reference-extraction.parser.spec.ts` — `chunkText` boundary/overlap, `parseLlmResponse` on valid/code-fenced/garbage input, `dedupeCandidates`.
- `bifrost-reference-extractor.service.spec.ts` — mock the `openai` client the way `agent-bot`'s own agent-service specs mock `chat.completions.create`; assert request shape (`reasoning_effort` cast, model, chunk text), the parse-failure corrective-retry path, and that final failure throws.
- `reference-extraction.service.spec.ts` — mocked port, assert citation-vs-title resolution branching, assert `insertLlmReference` gets the right `extractionMethod`/`confidence`.
- Extend `persistence/document.repository.integration.spec.ts` (existing better-sqlite3-backed spec) with real insert/dedup round-trips for `insertLlmReference` and `findDocumentIdByTitle`.

Manual E2E, no vbpl.vn/vanban.chinhphu.vn network access required (mirrors why `reExtractTextReferences`/`POST /sync/refs/extract` were built as network-free backfill methods in the first place):
1. Pick any already-synced document with non-null `document.rawSource.fullText` in the local dev Postgres.
2. `POST /sync/refs/extract-llm` with its `documentId` — only needs the local Bifrost gateway reachable, a separate already-working dependency independent of this session's vbpl.vn-reachability findings.
3. Inspect via `SELECT * FROM document_reference WHERE source_document_id = '<id>' AND extraction_method = 'llm'` (note `GET /retrieve/references`'s current DTO doesn't surface `confidence`/`extractionMethod` — direct SQL is needed unless that DTO is extended, which is out of scope here).
4. Offline fixture check (fast feedback, no live model call): a hand-written paragraph with one numeric citation + one name-only reference, fed through `chunkText`/`parseLlmResponse`/resolution against a hand-authored fake LLM JSON response.

### Critical files
- `server/src/persistence/document.repository.ts` (extend: shared dedup helper, `insertLlmReference`, `findDocumentIdByTitle`)
- `server/src/persistence/schema/document-reference.schema.ts` (no changes — already supports this)
- `server/src/crawl/crawl.service.ts`, `server/src/crawl/chinhphu-crawl.service.ts` (wiring)
- `server/src/sync/sync.controller.ts`, `server/src/sync/sync.service.ts` (new backfill endpoint)
- `server/src/crawl/vbpl.parser.ts` (`RELATION_LABEL_MAP`, reference for prompt categories — not modified)
- `server/src/config/env.validation.ts`
- `agent-bot/src/agent/agentService.ts` (pattern to mirror for the Bifrost call, not modified)
