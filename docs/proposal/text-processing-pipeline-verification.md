# Verification: separate document-processing service for the 3-source pipeline

**Status: design verification, not implementation.** This doc validates the
pipeline in `docs/proposal/Pipeline cào dữ liệu văn bản pháp luật.jpg` against
the actual codebase, the resolved design decisions in
`docs/Một số câu hỏi về luồng xử lí văn b.txt`, and the validated sandbox
evidence — and surfaces the technical decisions the **separate-service**
architecture choice raises. It is the thing to read before committing to
implementation.

## What changed since the original proposal

Two things moved the design forward from
`congbao-vanban-document-processing-pipeline.md`:

1. **The parser-table conflict is resolved.** `document-node.parser.ts`
   already handles a real `<table>...</table>` block: `HTML_TABLE_OPEN`/
   `HTML_TABLE_CLOSE` (lines 279-280) put the parser into `inHtmlTable`
   state and append every line of the block **verbatim into the
   currently-open node's `textContent`** (lines 957-968). `textContent` is
   `text` in the schema (`document-node.schema.ts` line 81), not a strict
   line-list, so a full HTML table sits in it unchanged. This is exactly the
   resolution in the Q&A file (2b: "Nội dung có thể bao gồm cả bảng (định
   dạng HTML)"). No parser change needed for the table case — the
   `looksLikeTableFragment`/`TABLE_HEADER_PATTERN` suppression heuristics are
   now explicitly RETIRED-PRIMARY for this path (kept as fallback for the
   original flat vbpl.vn scrape and for VLM output that failed to wrap a
   table).
2. **The 5 open questions are all answered** (Q&A file section 3):
   - 3a (cấu trúc lạ): any QPPL document must have ≥1 Điều; 0 Điều nodes →
     auto-reject + log to DB.
   - 3b (error vs reject): error = timeout / network (pipeline didn't finish);
     reject = finished but untrustworthy (seal covers content, weird structure,
     RTF unsupported).
   - 3c (log format): **JSON Lines** at project-scope `log/` (not under
     `server/`).
   - 3d (RTF): reject (not a separate "skip" state).
   - 3e (rescrape): keep old + new in parallel (versioning) until quality
     verified — do NOT overwrite by citation_id.

## The architectural decision: separate service

The Q&A confirms the document-processing pipeline (document-processor + the
classify/extract/normalize steps) is **a separate service**, not a module
inside the scraper `server/`. This is the load-bearing decision the rest of
this verification hangs on. It is the right call for these reasons, all
grounded in the actual evidence:

- **The tooling is Python, the scraper is TypeScript.** document-processor's real
  extractors are `pdf-inspector`/docling/`pdfjs`/`mammoth`
  (`sandbox/congbao-evaluation`, `sandbox/extract-tool-resilience`), and the
  VLM is a self-hosted local model behind a Bifrost/vLLM gateway
  (`DOCLING_VLM_REPORT.md`). None of that lives in or is a dependency of the
  NestJS `server/`. A separate Python service reuses the sandbox code
  directly instead of forcing a Node re-implementation or a child-process
  bridge.
- **The cost profile is wildly different and long-running.** VLM pages run
  23-50s each (`DOCLING_VLM_REPORT.md` Metrics), whole documents take minutes,
  and vanban.chinhphu.vn is expected to be ~100% VLM (every document, every
  page — no digital-PDF path at all). That is a different throughput/failure
  class from the scraper's sub-second Playwright/HTTP scrapes. Co-locating
  them in one process would let a 163-page document's ~37s/page VLM load
  starve or destabilize the scraper's browser lock.
- **Independent failure + retry semantics.** document-processor has hard ~6% timeouts
  on table-dense pages that are *probabilistic* (same doc fails once, passes
  on retry — `DOCLING_VLM_REPORT.md` "3/50 documents fail outright"). That
  needs its own retry/checkpoint layer (the sandbox already builds
  checkpointed per-page processing). The scraper's job-queue
  (`job-queue/`, BullMQ) is a different unit of work and shouldn't own it.
- **The reject/error logging + versioning are service-local concerns.**
  JSONL logs at `log/` and the "keep in parallel until verified" rescrape
  policy are about *producing trusted text*, not about *scraping sources*.

### What this decision means for the boundary

The boundary between "scraper server" and "processing service" is **the
downloaded raw file** (PDF/DOC/DOCX), plus a **normalized fullText** on the
way back. Concretely, the interface the two services share is small and
stable:

- **In (scraper → service):** the document's metadata (citation, title,
  issuing body, dates, source) + the raw file bytes (or a URL to fetch).
- **Out (service → scraper):** `fullText` (normalized, table-as-HTML, see
  1e below) + `extractionMethod` + a **status** of `ok` | `rejected` |
  `error` + the reject reason (if rejected) + the per-page provenance
  (which pages went to VLM vs plain extraction — needed for the
  content-filter silent-drop detection, see "Open risks").

This is **already the shape of the existing `DOCUMENT_TEXT_EXTRACTOR` port**
(`document-text-extractor.ts`): `extractText(fileUrls) → { fullText, extractionMethod }`. The separate service is a real implementation of that
port, reached over HTTP instead of in-process. The scraper keeps the port
interface; only the provider changes from `NullDocumentTextExtractor` to an
HTTP client that talks to the processing service. **That is the smallest
possible change to the scraper** — and it means the scraper's
`ChinhPhuCrawlService`/`CrawlService` wiring, `DocumentRepository`, and the
`metadata_only` → `full` `indexScope` upgrade path all stay as-is.

> **Verification finding (the one to confirm before building):** the
> `DocumentTextExtractor.extractText(fileUrls: string[])` contract is
> **URL-only** — it cannot carry the per-document metadata, and it returns
> only `{ fullText, extractionMethod }` with **no status/reject-reason field**.
> To host the reject/error/versioning semantics from the Q&A file, the port
> must be widened to (a) accept the document's citation + a way to fetch the
> raw file, and (b) return a `status` + `rejectReason` alongside
> `fullText`. This is a small, contained change to one interface + the one
> provider, but it is a **real schema/contract change** and the thing to
> verify deliberately, not discover mid-implementation.

## Stage A — source cascade (verified against current code)

The diagram's `vbpl → congbao → vanban` cascade matches the source hierarchy
already decided in `congbao-source-evaluation.md` ("Decision: source
hierarchy is vbpl.vn → congbao.chinhphu.vn → vanban.chinhphu.vn").

| Source              | Status in code                                                                          | What the cascade needs                                                                                                                                                     |
| ------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| vbpl.vn             | **Done** (`CrawlService`, `VbplClientService`, full `document_node` + refs) | Its own text-error/table fallback into document-processor is the new 4th entry point — see "vbpl.vn's missing Nội dung tab → document-processor fallback" below                               |
| congbao.chinhphu.vn | **Not built** (sandbox + recon only)                                              | New client (plain HTTP + cheerio, binary-search discovery per`congbao_lib.py`), parser, repository, `/crawl/congbao/url`; reuse `DocumentRepository` so it gets refs |
| vanban.chinhphu.vn  | **Done, metadata-only** (`ChinhPhuCrawlService`)                                | Its attachments are the input to document-processor; stays last-resort (archive reaches pre-1976)                                                                                     |

The current `FallbackSearchService` is `vbpl → vanban` (read-only search
only). The cascade in the diagram is a **sync** path (vbpl → congbao →
vanban), which is a different code path from read-only search — the search
fallback and the sync cascade both express the same ordering but the sync
one doesn't exist yet. **Verification finding:** do not conflate them; the
diagram's cascade is the per-citation sync path, and congbao must be inserted
between vbpl and vanban in *both* the search fallback and the new sync
cascade (or the sync cascade may be built only where it's actually needed —
verify which).

## document-processor — shared raw-document pipeline (verified against the resolved Q&A)

The diagram's document-processor (raw doc → split pages → per-page classify/extract →
merge → normalize → parse → Postgres) maps to these concrete, now-decided
steps:

1. **Per-page classify** (Q&A 1a): OCR decision = `pdf-inspector`'s
   classifier; table decision = a **custom** detector (not pdf-inspector's
   `has_table`, which has a 49% false-positive rate per the congbao
   REPORT); combine the two. pdf-inspector's page-granular
   `extract_pages_markdown(pages=...)` is the right API (not the
   whole-document `process_pdf()`), per the original proposal's "Why
   per-page" section.
2. **Per-page extract**:
   - table page → docling VLM, `table.export_to_html()` (NOT
     `export_to_markdown()` — docling's markdown export has a rowspan/colspan
     bug, `DOCLING_VLM_REPORT.md`), prompt tells the VLM to emit real
     `<table>` with `colspan`/`rowspan` for merged cells and pipe-table
     otherwise (Q&A 1f).
   - non-table, no-OCR page → plain digital path: `pdfjs`/`pdf-parse` for
     PDF (congbao's whole archive is digital, no OCR needed), `mammoth` for
     `.docx`.
   - scan/OCR page → VLM transcribe (plain text + tables-as-HTML per the
     prompt), **local VLM only** — the cloud (Gemini) model silently
     content-filter-drops government-letterhead pages and returns empty
     without error (`DOCLING_VLM_REPORT.md`); must use `reasoning_effort: "none"` + a large `max_tokens` budget.
   - `.rtf` → **reject** (Q&A 3d).
3. **Merge pages** (Q&A 1e): concatenate page outputs; **strip the congbao
   per-page running header** (`"CÔNG BÁO/Số N+M/Ngày D-M-Y"`) at this step,
   not in the VLM prompt (Q&A 2d); rejoin sentences/Khoản/Điều that span a
   page break as if the break never happened (this was a real bug fixed by
   prompt in `DOCLING_VLM_REPORT.md` — page numbers fusing onto the next
   Điều's line).
4. **Normalize to text** (Q&A 1e): output is **HTML**; blank line between
   paragraphs, NO blank line from in-paragraph wrap; strip every tag except
   the table's own `<table>/<tr>/<th>/<td>`; the parser then sees only the
   table markup (matches `document-node.parser.ts`'s `inHtmlTable` contract
   exactly).
5. **Parse** (Q&A 2b/c): run `parseDocumentBody()` (the existing,
   battle-tested parser). It recovers Phần/Chương/Mục/Tiểu mục/Điều/Khoản/
   Điểm + Phụ lục (same level as Điều, no children if present), heading +
   content per node, content may include the HTML table. The full edge-case
   list (2c: 263/2025/QH15 no-Điều body, 107/2016/QH13 line-wrap, d)/đ)
   collision, NFD/NFC, annex-restart vocabulary, dd-reclaim, dedupeOrdinal
   backstop) is **already implemented** in `document-node.parser.ts` —
   verified by reading the file, not assumed.
6. **Reject gate** (Q&A 1b/3a): reject when (i) a seal covers content other
   than the final signer block, (ii) structure is non-standard (0 Điều
   nodes for a type that must have them — the 263/2025/QH15 shape), (iii)
   RTF. On reject: log (citation, title, reason) as **JSONL at `log/`** and
   persist the rejection to DB (3a says "reject kết quả này lưu vào DB").
7. **Error gate** (Q&A 3b): timeout / network = `error` (distinct from
   reject), retried per the sandbox's checkpointed per-page scheme.
8. **Persist** (Q&A 3e): write to Postgres as a **new/parallel version** —
   do NOT overwrite the existing citation_id row; keep old + new in parallel
   until quality is verified, then reconcile.

### Cost asymmetry (by design, from the original proposal — keep it)

congbao: ~77.5% of documents need zero OCR, 4.65% of pages (congbao
REPORT). vanban: ~100% VLM (every page, structurally — no digital PDF).
vbpl.vn: very low document-processor trigger rate (its text is usually fine; the
fallback is a safety net for the *next* not-yet-found scrape bug).

## Open technical decisions the separate-service choice raises

These are not in the original proposal (which assumed the pipeline lived
next to the scraper) and are the things to verify before committing:

1. **How the service fetches raw files.** congbao's download URLs are
   **short-lived signed tokens** regenerated per page-render (`congbao- source-evaluation.md`), so the scraper cannot pass a stable URL to the
   service — it must fetch the bytes itself (fresh token) and ship them over,
   or pass the *page* and have the service re-fetch (re-fetching is wasteful
   and the token is already spent). vbpl.vn's `originalDocumentUrls` and
   vanban's `attachmentFileUrls` are more stable but still external.
   **Decision needed:** scraper downloads the file and POSTs bytes (or a
   short-lived signed URL it generates) to the service.
2. **The `DocumentTextExtractor` contract must be widened** (see verification
   finding above) to carry metadata in and `status`/`rejectReason` out.
3. **How the service returns a parsed tree vs raw text.** Two options:
   (a) the service returns only `fullText` (normalized) and the *scraper*
   runs `parseDocumentBody()` + `DocumentNodeRepository.syncNodes()` (keeps
   the parser in one place, the TS server — the parser is TS, the service is
   Python, so the service cannot run it); or (b) the service returns a
   serialized node tree. (a) is strongly preferred: `parseDocumentBody` is
   TypeScript and the reject/versioning/Postgres writes are all TS-side in
   `server/`. **Decision: service = text-in → normalized-text-out; scraper
   keeps parse + persist.** This keeps the battle-tested TS parser as the
   single structural authority (the whole point of the VLM-plain-text
   design, per `DOCLING_VLM_REPORT.md`'s "architectural pivot").
4. **Where the 0-Điều reject detection runs.** It needs the parsed tree
   (to count Điều nodes), so it runs in the scraper after `parseDocumentBody`,
   not in the service. The service can additionally return a per-page
   provenance flag so the scraper can detect the cloud-VLM silent-drop
   (empty page with no error) — though since the service uses a local VLM
   that risk is lower; still worth a provenance field.
5. **Concurrency + job ownership.** The service needs its own queue/retry for
   long VLM jobs. The scraper's `job-queue/` (BullMQ, concurrency 1, browser-
   lock-bound) is the wrong owner. **Decision:** service owns its own
   processing queue; the scraper submits an async job and polls, mirroring
   the existing `/jobs/:jobId` pattern.
6. **Transport + deployment.** Python service (FastAPI) + the existing
   Bifrost/vLLM VLM gateway + Postgres (shared with the scraper — Stage A and
   B both write the same `document`/`document_node`/`document_reference`
   schema, per the original proposal's "same instance" note). Deployment:
   the root `docker-compose.yml` already provisions Postgres/OpenSearch/
   Neo4j/ChromaDB; the service + VLM gateway join that compose file.

## What is already true (verified by reading code, not assumed)

- `document-node.parser.ts` handles `<table>` blocks in `textContent`
  (inHtmlTable, lines 279-280/957-968), all 13+ edge cases from 2c,
  NFC/NFD normalization, dd/đ) reclaim, dedupeOrdinal backstop, signature-
  title footer detection, annex-restart vocabulary (incl. "Biểu thuế").
- `DocumentNodeRepository.syncNodes()` accepts the minimal
  `DocumentTextSource { fullText }` contract — any source feeding normalized
  text works, not just vbpl.vn.
- `ChinhPhuDocumentRepository` never overwrites a citation another source
  owns (skips with `skippedReason`) — this is the *opposite* of the 3e
  parallel-versioning policy, so the rescrape path must route through a
  versioning-aware write, not the plain upsert. **Verification finding:**
  the 3e "keep in parallel" policy needs a new persistence path (e.g. a
  `pipeline_version`/`run_id` column or a shadow table) that does not exist
  today; the current `document.repository.ts` upsert is keyed on
  `citation_id` + `content_version` and would overwrite. This is the second
  real contract change to verify before building.
- `NullDocumentTextExtractor` is the drop-in swap point for a real
  provider (`crawl.module.ts` line 72).
- congbao has **zero** server code (confirmed by grep) — only
  `sandbox/congbao-evaluation/` + the two recon docs.

## vbpl.vn's missing Nội dung tab → document-processor fallback (deferred, design only)

**Status: design note, not implemented.** This section records the decision
and the concrete change shape for the one remaining gap on the vbpl.vn side:
what to do when a vbpl.vn document has **no "Nội dung" tab at all** (the
`fullText: null` case), instead of accepting it as a valid
`indexScope='metadata_only'` row with an empty `document_node` tree.

### The current behavior (what we are changing away from)

Today's behavior is *legitimate but lossy*:

- `RawVbplPage.fullText: string | null` (`vbpl-document.interface.ts:34`) —
  null when vbpl.vn has no "Nội dung" tab for this document. The interface
  docstring is explicit: "some (mostly older) documents only offer a scanned
  original via 'Văn bản gốc', no digitized body text."
- `ParsedVbplDocument.fullText` carries the same null
  (`vbpl-document.interface.ts:106`).
- `CrawlService.syncDocument` (`crawl.service.ts:98`) does **not** check
  `parsed.fullText` — it calls `this.nodeRepo.syncNodes(documentId, parsed, changed)` unconditionally.
- `DocumentNodeRepository.syncNodes` (`document-node.repository.ts:82`) is
  where the null is honored:
  ```ts
  const tree = parsed.fullText === null ? [] : parseDocumentBody(parsed.fullText);
  ```

  The comment at line 90-92 is explicit: "Null fullText means vbpl.vn has no
  'Nội dung' tab for this document at all — there is no body text to parse,
  not a parsing failure, so the tree is legitimately empty."
- The `document` row itself is written normally (`DocumentRepository. upsertDocument`), so the document exists in the index with metadata,
  relations, refs — just no body text and no `document_node` tree. Its
  `indexScope` is implicitly `metadata_only` (the schema column's
  "no full text available yet" state — same as the chinhphu.vn case today).

That is the *vanban.chinhphu.vn* behavior applied to vbpl.vn: a vbpl.vn
document with no Nội dung tab is treated the same as a vanban.chinhphu.vn
document whose VLM/OCR step hasn't been wired in yet.

### Why this is wrong for vbpl.vn

The vanban.chinhphu.vn case is a **waiting** state — vanban exposes only
PDF/DOC/RTF attachments, there is no other path, and the OCR/VLM pipeline
is deliberately not wired in yet. `metadata_only` is the honest label for
"a document we know the metadata of but can't read the body of yet."

The vbpl.vn no-Nội-dung-tab case is a **recoverable data gap**, not a
waiting state. Two facts make this recoverable:

1. **The raw file is already on hand.** `RawVbplPage.originalDocumentUrls: string[]` (`vbpl-document.interface.ts:44`) is captured on *every*
   document, not just the no-Nội-dung-tab ones: "Direct download URLs for
   the 'Văn bản gốc' tab's scanned original file(s) — present on every
   document, not just the no-'Nội dung'-tab ones." So when `fullText` is
   null, `originalDocumentUrls` is the exact input document-processor needs (the
   scanned original), and we already have it without an extra fetch.
2. **document-processor is the same pipeline vanban will use.** The whole point of
   the separate-service design (see "The architectural decision: separate
   service" above) is that document-processor's per-page classify/extract/normalize
   path is source-agnostic: it takes a raw file and a citation, returns
   normalized fullText. The same service that will process vanban's
   attachments will process vbpl.vn's scanned originals — no second
   pipeline, no second service, no second queue.

So `fullText: null` on a vbpl.vn document with at least one
`originalDocumentUrls` entry is **not** a "legitimately empty tree" — it's
a "we have the raw file but haven't run it through document-processor yet" state,
which is exactly the state the `DocumentTextExtractor` port was designed
to resolve. The difference from vanban today is only *when* we resolve it:
vanban waits for the port to be implemented; vbpl.vn should resolve it on
the spot, because the port will be implemented anyway and the input is
already captured.

### The fallback, concretely

The change is small and localized. The shape:

1. **Inject `DOCUMENT_TEXT_EXTRACTOR` into `CrawlService`**
   (`crawl.service.ts:91`, alongside the existing four constructor deps).
   Today `NullDocumentTextExtractor` is the only provider
   (`crawl.module.ts:72`), so injecting it changes nothing at runtime until
   a real provider lands — the swap point is exactly the one the port's
   own docstring promises ("Swap the DOCUMENT_TEXT_EXTRACTOR provider in
   crawl.module.ts for a real implementation once one exists").
2. **In `syncDocument` (and `updateDocumentByUrl`, which has the same
   `syncNodes` call at line 221), branch on `parsed.fullText === null`
   before the `syncNodes` call:**
   ```ts
   let fullText = parsed.fullText;
   let extractionMethod: string | null = null;
   if (fullText === null && parsed.originalDocumentUrls.length > 0) {
     const extracted = await this.textExtractor.extractText(
       parsed.originalDocumentUrls,
     );
     fullText = extracted.fullText;
     extractionMethod = extracted.extractionMethod;
   }
   await this.nodeRepo.syncNodes(
     documentId,
     { fullText }, // minimal DocumentTextSource contract, unchanged
     changed,
   );
   ```

   The `originalDocumentUrls.length > 0` guard is the one real condition:
   a vbpl.vn document with no Nội dung tab *and* no scanned original is
   genuinely metadata-only (nothing to run through document-processor), and that
   stays `metadata_only` as today. The no-Nội-dung-tab-with-attachment
   case is the one that changes.
3. **The `syncNodes` contract stays unchanged.** `DocumentTextSource { fullText }` (`document-node.repository.ts`) is already the minimal
   shape; passing `{ fullText }` (with the extracted text, if any) works
   without touching `document-node.repository.ts` at all. The `parsed`
   object currently passed is a `ParsedVbplDocument`, which structurally
   satisfies `DocumentTextSource` because it has a `fullText` field — the
   call site just needs to pass the *resolved* text, not the raw parsed
   one.
4. **The `metadata_only` → `full` upgrade path is the existing one.**
   `document.schema.ts`'s `indexScope` column already has the
   "no full text available yet" → "full text available" transition
   (see `chinhphu-crawl.service.ts:70-74`, which is the reference
   implementation of exactly this upgrade for the vanban side). The
   vbpl.vn fallback reuses that same column transition — no new schema,
   no new state.
5. **Cost guard.** document-processor is long-running (VLM pages run 23-50s each,
   whole documents take minutes — see "The cost asymmetry" above). vbpl.vn
   documents with a Nội dung tab are the *majority* and never hit this
   branch, so the fallback only fires on the no-Nội-dung-tab minority.
   But even within that minority, a first real-provider run will be slow,
   so the branch should be **log-gated** (a logger.info naming the
   citation + the count of `originalDocumentUrls` it's about to process)
   so an unattended `syncAll` run makes the fallback visible, not silent.
   A per-run budget (e.g. "at most N fallback extractions per syncAll
   run") is a follow-up concern, not a blocker — the port is async and
   the job-queue worker already handles long individual jobs.

### What this does NOT change

- **The parser.** `document-node.parser.ts` is untouched — it already
  handles the normalized-text output document-processor produces (tables-as-HTML, see
  "What changed since the original proposal" §1 above). The fallback
  feeds the parser the same shape of input the Nội dung tab already feeds
  it today; the parser doesn't know or care which path produced the text.
- **The `DocumentTextExtractor` port shape, for this change.** This
  fallback uses the port *as it exists today* (`extractText(fileUrls) → { fullText, extractionMethod }`). The port widening called for in "The
  architectural decision: separate service" (metadata in, status/
  rejectReason out) is a **separate** change that the *reject/error
  versioning* semantics need — not this one. This fallback is the first
  consumer of the port, but it doesn't require the widening; it can land
  against the current URL-only contract and be widened later when the
  reject/versioning semantics land. (The two changes are independent and
  should be reviewed as independent.)
- **`metadata_only` semantics for the genuinely-attachmentless case.** A
  vbpl.vn document with no Nội dung tab AND no `originalDocumentUrls`
  entry stays `metadata_only` with an empty tree — that is still the
  honest label, because there is literally no raw file to run through
  document-processor. The fallback only changes the case where the raw file *is*
  on hand.
- **The vanban.chinhphu.vn side.** `ChinhPhuCrawlService` already calls
  the same port (see `chinhphu-crawl.service.ts:70-74`); this fallback
  makes vbpl.vn use it the same way. No changes to the vanban path, no
  changes to `chinhphu-crawl.service.ts`.

### Open question this note defers

Whether the fallback should **block** the `syncNodes` call (synchronous:
the document's tree is only written after document-processor finishes) or **decouple**
it (write the `document` row now as `metadata_only`, submit an async
document-processor job, and upgrade to `full` + tree when the job completes). The
shape above is the synchronous one — simpler, and correct for the
no-Nội-dung-tab minority where the caller is already waiting on a
full-document scrape. The decoupled one matches the separate-service
design's "service owns its own processing queue; the scraper submits an
async job and polls" decision (see "Open technical decisions" §5 above)
and is the right answer once document-processor is actually a separate long-running
service rather than an in-process port. **Decide this when the real
`DocumentTextExtractor` provider lands**, not before — until then the
port is a no-op and either shape is equivalent.

## Verdict on the design

The pipeline as drawn is **sound and consistent with the resolved
decisions**, and the separate-service boundary is the right cut: it reuses
the validated Python/VLM tooling, isolates the long-running high-cost document-processor
from the scraper, and keeps the single battle-tested TS parser as the
structural authority. Two **real contract changes** must be verified and
designed before implementation (not discovered during it):

1. Widen the `DocumentTextExtractor` port to carry metadata in and
   `status`/`rejectReason`/provenance out.
2. Add a versioning-aware persistence path for the 3e "keep old + new in
   parallel until verified" rescrape policy (the current upsert would
   overwrite by `citation_id`).

Everything else in the diagram is either already built (vbpl.vn, the
parser, the `document_node` schema) or a straight port of validated sandbox
code (congbao HTTP client, pdfjs/mammoth/docling extraction, the reject/
error gates).
