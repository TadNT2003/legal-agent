# Stage A: legal-document scraping pipeline — final design

**Status: decided design.** This is the synthesis of every decision made across
`docs/Một số câu hỏi về luồng xử lí văn b.txt`, the two pipeline diagrams
(`docs/proposal/Pipeline cào dữ liệu văn bản pháp luật.jpg`,
`docs/proposal/Luồng xử lí văn bản.jpg`), the two source-evaluation proposals
(`congbao-source-evaluation.md`, `congbao-vanban-document-processing-pipeline.md`),
`text-processing-pipeline-verification.md`, the parser edge-case catalog
(`docs/monitoring/document-node-parser-edge-cases.md`), and the sandbox
evaluation reports (`sandbox/congbao-evaluation/`, `sandbox/extract-tool-resilience/`).
It replaces the need to re-derive this from chat history or from the earlier,
now-superseded proposal drafts.

**Scope: Stage A only** — the source cascade, its decision gates, and how it
hands a raw document off for processing. **document-processor** (per-page format
classification, OCR/VLM extraction, table recovery) is described here only as
an input/output contract Stage A depends on — its internal operation is out of
scope for this document. document-processor is a **separate service** (Python/FastAPI),
not a module inside the NestJS scraper (`server/`); this document treats it as
an external dependency reached over HTTP.

## 1. Input shape

Every entry point into the pipeline — the sync endpoints, the batch/job
endpoints, a future scheduled backfill — accepts the same three fields,
regardless of which source ultimately serves the document:

| Field | Required? | Purpose |
| --- | --- | --- |
| Citation (số hiệu văn bản) | **Mandatory** | The only field guaranteed to exist and be usable across all three sources; the legally-mandated unique identifier per Luật Ban hành văn bản QPPL. |
| Issuing year | Optional | Narrows lookup where the source's own citation string doesn't embed a year (e.g. ad-hoc-numbered Quyết định like `93/QĐ-BCĐPTCNBD`). |
| Issuing body | Optional | Narrows lookup where citation + year alone is ambiguous, or where a source's discovery path is organized by issuing body rather than by type. |

This shape is uniform at the **entry point**; each source's own internal
lookup mechanism differs and is not part of this contract:

- **vbpl.vn**: sitemap-based discovery (`sitemap/1.xml`–`sitemap/12.xml`) or its
  own search UI.
- **congbao.chinhphu.vn**: no working citation-search endpoint exists at all
  (see §2). Lookup is a binary search over its date-sorted, paginated
  category-listing pages, using the citation's embedded year (or, if absent,
  a bounded linear walk) — see `congbao-source-evaluation.md`, "Citation →
  document URL lookup, without the search bar."
- **vanban.chinhphu.vn**: its own search form (`ChinhPhuSearchService`),
  scoped to keyword/org/year.

A citation without an embeddable year is the one shape that changes lookup
strategy internally (congbao falls back to an org-scoped or bounded linear
walk instead of binary search) — this is handled inside that source's own
lookup, not by widening the Stage A contract.

## 2. Source cascade and comparison

### 2.1 Fallback order

**vbpl.vn → congbao.chinhphu.vn → vanban.chinhphu.vn → report failure.**

Decided in `congbao-source-evaluation.md` ("Decision: source hierarchy is
vbpl.vn → congbao.chinhphu.vn → vanban.chinhphu.vn"). Each source in the
cascade only gets a document if the one before it reports it doesn't have one
(`Có văn bản = Không`, see §3.1) — this is a three-tier fallback, not a
two-source swap.

### 2.2 Comparison

| | vbpl.vn (primary) | congbao.chinhphu.vn (1st fallback) | vanban.chinhphu.vn (last resort) |
| --- | --- | --- | --- |
| Full text | Server-rendered HTML | PDF with a real text layer (whole archive back to ~Dec 2010) + DOCX (~2026-)/DOC (~2017–2020) direct download | None — PDF/DOC/RTF attachments only |
| OCR/VLM needed? | No (usual case; see §3.2 for the exception) | No, for either era | Yes, structurally — no digital-PDF path at all |
| Relationship graph | Yes — 13 concepts × inbound/outbound (26 total) | Yes — 11 categories, populated but recency may lag | **None, ever, by design** |
| Validity status | Explicit `Tình trạng hiệu lực` field | None (derivable only from relation counts) | None |
| Archive depth | Back to pre-1976 for some tiers | ~Dec 2010 onward only | Unscoped by date — the source that recovers pre-1976 "Không số" citations |
| Access | Playwright (Next.js SPA, client-rendered) | Plain HTTP, no browser | Plain HTTP (cheerio) |
| Discovery | Sitemap XML | Category-listing pages + binary search (no working search endpoint) | Own search form |

### 2.3 Why this order

congbao is promoted above vanban despite being built second because it closes
both of vanban's permanent, by-design gaps — a real relations graph and
OCR-free extraction for its entire archive — but its ~Dec-2010 archive start
is a hard wall vanban doesn't share. vanban's own corpus reaches further back
and is what recovered dozens of pre-1976 "Không số"-citation documents in an
earlier backfill (`docs/monitoring/law-index-flagged-documents.md` §9), so it
stays as the last resort for whatever predates congbao's archive rather than
being removed. Net effect: a three-tier fallback, not a two-source swap.

Cross-source dedup uses the same three-key scheme throughout (citation,
issuing year, issuing body) — congbao slots into it without a scheme change;
see `congbao-source-evaluation.md`, "Cross-source dedup keys, with congbao
added" for the exact matching rules (name-string match on issuing body, not
any source's internal numeric id).

## 3. Decision gates

Four distinct gates, at four different points in the flow. They are easy to
conflate because more than one of them can look like "check the text, then
decide" — they are not interchangeable, and mixing them up either wastes
document-processor cost on documents it can't help, or lets bad content reach Postgres.

### Gate 0 — DB validation at pipeline entry

Runs immediately after the endpoint receives the target citation, **before**
any source is contacted. This is the existing citation-collision logic
already implemented in `DocumentRepository.upsertDocument` (skips with a
`skippedReason` when the citation collides with an already-indexed,
`không còn hiệu lực` row under the same citation) — conceptually the first
gate in the pipeline's sequence, since there is no reason to spend a scrape
(let alone a document-processor round trip) on a citation already resolved or already a
known permanent collision.

### Gate 1 — "Có văn bản" (per source, existence check)

At each cascade step: does this source have a document under this citation?
`Có` → scrape it (§4/§5). `Không` → fall through to the next source in the
cascade. `Không` at vanban.chinhphu.vn (the last tier) → report scrape failure,
terminal.

### Gate 2 — vbpl.vn fallback trigger ("Lỗi dữ liệu text của vbpl HOẶC có bảng")

Only meaningful on the vbpl.vn branch — congbao and vanban have no
server-rendered text to trust in the first place, so their raw documents
always go to document-processor unconditionally (see §5). For vbpl.vn, this gate decides
whether to trust the scraped "Nội dung" text directly or to download the
original document and re-derive text through document-processor instead. Two conditions,
either one sufficient:

1. **Duplicate Điều/Khoản** — the `dedupeOrdinal` backstop fired during a
   trial parse, **excluding** the citation-quote case (`document-node-parser-edge-cases.md`
   #8 — a document quoting another one in full, in `"…"`, is expected,
   working-as-designed behavior, not scrape damage). Including that case
   would trigger this fallback on every document that quotes another one in
   full, for no benefit — document-processor can't fix content that was never damaged.
2. **`fullText` is null or empty** — no "Nội dung" tab exists on vbpl.vn for
   this document, only a scanned "Văn bản gốc." Already a distinguishable,
   already-populated state in the schema today (`fullText: null` with
   `original_document_urls` populated) — no new detection logic needed. This
   is also the cleanest-cut trigger: it's exactly the case document-processor exists
   for, not a maybe-helps guess.

A third candidate from the original proposal — "`fullText` suspiciously short
relative to expected length" — was considered and **dropped**: it was never
operationalized (no defined "expected length" baseline exists), unlike the
two above. Both decided criteria are provisional design choices, not final —
they may be revised once real trigger-rate data exists.

`Có` on either condition → download the original document from vbpl.vn (its
"Tải về"/"Văn bản gốc" sections both expose it) → hand off to document-processor (§5).
`Không` → keep vbpl's own scraped text, parse it directly, proceed to Gate 3.

### Gate 3 — pre-index validation (right before writing to Postgres)

Applies to whichever text is the final candidate — vbpl's own direct text
(Gate 2 said no) or document-processor's processed output (Gate 2 said yes, or the
document came from congbao/vanban) — after `document_node` parsing has run
inside Stage A. This is Stage A's **own** validation, and the only thing it
decides is:

- **Cấu trúc lạ** ("unusual structure") — **reject**. Any Vietnamese QPPL
  document must have at least one `Điều` — this is a hard legal-drafting
  convention, not a heuristic. A parsed tree with **zero `Điều` nodes** for a
  document type that requires them is automatically "cấu trúc lạ" and
  rejected (`document-node-parser-edge-cases.md` #14, `263/2025/QH15`). Not
  indexed; not written to Postgres at all. This is the one reject criterion
  that genuinely belongs to Stage A, since it needs the parsed tree — which
  only exists after Stage A receives text from either path and runs
  `parseDocumentBody()` on it.

**Seal overlap, unsupported RTF, and timeout/network error are document-processor's own
reject/error gate — not Stage A's.** These are decided *inside* document-processor,
before Stage A ever gets a result back:

- Seal detection runs against rendered pages during document-processor's own OCR/VLM
  step — any page (other than the routine seal in the final signer section)
  with a seal covering content rejects the **entire** document, all-or-nothing,
  since a legal document needs to be complete, not partially indexed. (The
  confirmed failure mode: an overlapping seal is what caused
  citation-number hallucination in the VLM evaluation — see
  `DOCLING_VLM_REPORT.md`. No independent citation cross-check was added as a
  second line of defense; the problem is scoped specifically to
  seal-overlap regions.)
- RTF is document-processor's own format-classification outcome (§4) — always rejected,
  not a separate "skip" state.
- Gateway timeout / network error is a document-processor processing failure — an
  operational failure, not a quality judgment, and a retry candidate rather
  than a permanent outcome.

Stage A does not re-evaluate any of these. It receives a `status`
(`ok` / `rejected` / `error`) plus a reason back from document-processor — via the
`DocumentTextExtractor` contract, widened for exactly this purpose per
`text-processing-pipeline-verification.md` — and on `rejected`/`error`, simply
does not index the document, logging the outcome the same way it logs its
own "cấu trúc lạ" reject, without re-deciding the criterion itself.

Every outcome — Stage A's own "cấu trúc lạ" reject, and whatever document-processor
reports — is logged identically, never silently dropped, as **JSON Lines**
at a project-root `log/` folder (not under `server/`), one line per event,
with at minimum the citation, title, stage, and reason. Append-only logging
was chosen over a single JSON array specifically because it survives a
mid-run crash without corrupting prior entries — relevant given this
project's own history of unattended-batch reliability issues
(`docs/monitoring/law-index-flagged-documents.md` §6/§11).

## 4. Raw document formats handed to document-processor

Stage A only needs to know the format range document-processor accepts as input — not
how document-processor routes or extracts each one:

| Format | document-processor support | Source it typically comes from |
| --- | --- | --- |
| PDF | Supported | All three sources — vbpl.vn's downloadable original, congbao's signed PDF (real text layer, whole archive), vanban's attachments |
| DOCX | Supported | congbao (~2026-onward direct download), vanban attachments (rare — concentrated in one legacy transcription batch, not evenly distributed) |
| DOC (legacy binary) | Supported | congbao (~2017–2020 direct download), vanban attachments |
| RTF | **Not supported — reject** | vanban attachments only |

Per-format extraction strategy, table-vs-OCR routing, and the VLM pipeline
itself are document-processor's internal concern (see `docs/proposal/Luồng xử lí văn
bản.jpg` and its own docs) and are intentionally not detailed here.

## 5. Document download and handoff to document-processor

**Storage:** a new top-level `temp/` folder (sibling to `laws/`, `docs/`,
`server/` — not reused from `laws/`, which stays workflow A's own corpus).
Follows `laws/`'s per-document-folder convention (a document and every file
associated with it live together in one folder named after the document) but
**without** `laws/`'s 14-tier subdivision — one flat folder per document,
nothing else.

**Handoff boundary:** since document-processor is a separate service, Stage A must
actually download the raw file's bytes itself before handing them over — it
cannot simply pass a URL for document-processor to fetch on its own. This matters
concretely for congbao specifically: its download links resolve through a
**short-lived signed token** regenerated per page-render
(`congbao-source-evaluation.md`, "Full-text extraction") — the token cannot be
cached or handed to another process to redeem later, so Stage A must fetch
the file while the token is still valid and ship the bytes onward, not defer
the fetch to document-processor. vbpl.vn's `originalDocumentUrls` and vanban's
`attachmentFileUrls` are more stable but are still treated the same way for
consistency — Stage A downloads to `temp/`, then hands the local file to
document-processor.

**What triggers a download:** the vbpl.vn branch downloads the original only
when Gate 2 fires (§3). The congbao and vanban branches download
unconditionally — see §2.2, neither has server-rendered text to trust in the
first place, so their raw document always needs document-processor.

## 6. Keeping document-processor's output consistent with vbpl.vn's own text shape

vbpl.vn's own scraped `fullText` is plain `innerText` — natural paragraph line
breaks, no HTML, no Markdown. `document-node.parser.ts` is built against
exactly that shape. document-processor's normalized output has to match it closely
enough that the **same parser**, unmodified, can consume either one — this is
achieved two ways:

1. **Plain text, real paragraph breaks only.** document-processor's VLM transcription
   step is explicitly instructed to rejoin any line that only broke because
   of the source page's print-layout word-wrap, and to insert a line break
   only at a real `Điều`/`Khoản`/`Điểm` or paragraph boundary — never at a
   mid-sentence wrap. (This is the fix verified live on `107/2016/QH13`, see
   `document-node-parser-edge-cases.md` #13 — before the fix, a wrapped
   cross-reference sentence produced a spurious line-start match.) The
   "Chuẩn hóa dữ liệu dạng text" normalization step downstream of extraction
   enforces the same rule and strips every other markup artifact (Markdown
   headings, bold/italic, congbao's per-page running header) so the result
   reads exactly like vbpl.vn's own `innerText` would.
2. **HTML only for genuine tables, nowhere else.** The parser already has
   native support for this, verified directly in
   `document-node.parser.ts`: `HTML_TABLE_OPEN`/`HTML_TABLE_CLOSE`
   (`^<table\b`/`^<\/table\s*>`) put the parser into an `inHtmlTable` state
   that appends every line of the block — opening tag through closing tag —
   verbatim onto whichever node is currently open, unmodified, as recovered
   structure rather than suppressed text. This is a genuinely different code
   path from the older `looksLikeTableFragment`/`TABLE_HEADER_PATTERN`
   suppression heuristics (`document-node-parser-edge-cases.md` #3/#4), which
   are retained only as a fallback for flattened text with no `<table>`
   wrapper at all.

**vbpl.vn's own tables are never retrofitted into HTML.** If vbpl's own
scraped text shows table symptoms, the correct response is not to
post-process that flattened text into a table — Gate 2 (§3) replaces the
*entire* document's text with document-processor's re-derived version instead, which is
where the real `<table>` markup actually comes from. A document that never
triggers Gate 2 keeps vbpl's own plain, table-free-by-construction shape
untouched.

## 7. `document_node` parser

One shared `parseDocumentBody()` implementation consumes text from **either**
path — vbpl.vn's own direct scrape or document-processor's normalized output — with no
per-source branching in the parser itself; the two paths converge before
parsing because they're shaped identically per §6. It recovers the full
Phần/Chương/Mục/Tiểu mục/Điều/Khoản/Điểm hierarchy plus Phụ lục (same level as
Điều, no child nodes), heading and content per node, with content able to
contain an embedded HTML table.

The parser's real-world edge cases — punctuation variance, flattened tables,
un-modeled outer-list grouping, quoted-citation collisions, amendment
annotations, digitization artifacts, and the two found through this pipeline
specifically (a line-wrap false-positive and an annex-vocabulary gap) — are
cataloged in full, with code references and worked examples, in
[`docs/monitoring/document-node-parser-edge-cases.md`](../monitoring/document-node-parser-edge-cases.md).
That catalog is the authoritative, living reference; it is not repeated here.

## Cross-references

- [`congbao-source-evaluation.md`](congbao-source-evaluation.md) — full
  congbao.chinhphu.vn reconnaissance and the source-hierarchy decision.
- [`congbao-vanban-document-processing-pipeline.md`](congbao-vanban-document-processing-pipeline.md) —
  the original document-processor proposal (superseded in shape by the decisions in this
  document and the Q&A file, kept for its reasoning trail).
- [`text-processing-pipeline-verification.md`](text-processing-pipeline-verification.md) —
  verification of the diagrams against real code, including the
  separate-service architectural decision and the open contract-widening
  items for `DocumentTextExtractor`.
- [`../monitoring/document-node-parser-edge-cases.md`](../monitoring/document-node-parser-edge-cases.md) —
  the parser edge-case catalog.
- [`../Một số câu hỏi về luồng xử lí văn b.txt`](../Một%20số%20câu%20hỏi%20về%20luồng%20xử%20lí%20văn%20b.txt) —
  the full decision log this document was synthesized from.
