# law-index: flagged documents log

**Status: manually maintained.** Nothing in `server/src/law-index/` writes to this file (or the CSV below) automatically — see [Not yet automated](#not-yet-automated). Every record here was found by ad-hoc SQL spot-checks after a reindex pass, not by an automated check.

**How the two files split:** this file is the issue narrative — what went wrong, root cause, fix, DB impact, open follow-up. **[`law-index-flagged-documents.csv`](law-index-flagged-documents.csv)** holds one row per affected document, tagged with the `section` number it belongs to below. Append to both (never overwrite) when a future pass finds something new.

CSV columns: `section` (matches `###` below) · `section_title` · `status` (`Resolved` / `Unresolved` / `Won't fix` / `Info — no action needed`) · `internal_id` (vbpl.vn's own doc id, where relevant) · `citation` (`document.citation_id`) · `title` · `enacted_date` · `validity_status` (standardized to the DB's `validity_status` enum: `con_hieu_luc` / `het_hieu_luc` / `het_hieu_luc_mot_phan` / `chua_co_hieu_luc` / `ngung_hieu_luc`, blank if unknown) · `validity_verified_date` (date the status was last confirmed live against vbpl.vn, blank if not explicitly re-verified) · `nodes_built` (`document_node` row count after the fix, where applicable) · `issue` · `resolution` · `notes` (asides that don't fit `issue`/`resolution`, e.g. a cross-reference to another section).

**Status legend**, used consistently in every table below:

| Symbol | Meaning |
| --- | --- |
| ✅ Resolved | Fixed and verified; nothing outstanding. |
| ✅ Resolved — note | Fixed for everything actionable; a specific, bounded remainder is deliberately not pursued further (a won't-fix decision, or a permanent limitation of the current approach) — see the note below the table. |
| ⚠️ Partially resolved | Some real fix has landed, but a defined part of the original scope is still open or unaudited. |
| ⚠️ Unresolved | No fix yet. |

**Current corpus-wide state, 2026-08-11:** 87 documents still carry a `dedupeOrdinal` uniqueness-backstop suffix (down from 125 after [§18](#18-vbplvns-digitized-text-sometimes-garbles-the-dđ-ordinal-pair-specifically)/[§19](#19-some-older-documents-use-a-hyphen-instead-of-a-period-as-the-khoản-separator)'s fixes, down from 591 at the start of the 2026-08-08 duplicate-path push, itself down from 636 at [§12](#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes)'s initial Phase 0 audit). Real `(document_id, path, node_type)` collisions have held at 0 throughout every pass — see [§17](#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket) and [§18](#18-vbplvns-digitized-text-sometimes-garbles-the-dđ-ordinal-pair-specifically)/[§19](#19-some-older-documents-use-a-hyphen-instead-of-a-period-as-the-khoản-separator) for the current breakdown of what's left.

---

## At a glance

Every issue below falls into one of four categories, by where the defect actually lives — not by which document type surfaced it. **Parser bugs** and **source data quality issues** are the two big ones (our own Điều/Khoản/Điểm structural parsing vs. vbpl.vn's data itself being wrong); **crawler client & tooling** and **persistence & infrastructure** hold everything else. A few sections (§12, §17) contain more than one root-cause type — each is listed once, under its dominant category, with a note pointing to where its other part is discussed.

### Parser bugs — document-node/vbpl structural parsing (`document-node.parser.ts`, `vbpl.parser.ts`)

Our own Điều/Khoản/Điểm/annex recognition logic missed a valid structural shape. Fixable by teaching the parser the shape; no source data is wrong here.

| # | Issue | Status | Docs | DB impact |
| --- | --- | --- | --- | --- |
| [1](#1-annex-content-dropped-by-footer-strip-logic) | Annex text after the signature block silently dropped | ✅ Resolved | 2 | `document_node` was missing annex content |
| [2](#2-điều-header-without-a-period--zero-nodes) | Điều header without a period → parser produced no structure | ✅ Resolved | 17 | `document_node` tree was entirely empty |
| [7](#7-quoted-multi-khoản-replacement-text-mis-nested) | Quoted replacement text spanning multiple Khoản mis-nested as top-level siblings | ✅ Resolved — scope decision noted | 1 shape; corpus-wide scope folded into §12c | Collisions gone; full nested reconstruction deliberately not built |
| [12](#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes) | Duplicate `document_node` paths — 3 parsing causes (repeated Phụ lục header, table data misread as Khoản, quoted-text numbering) | ✅ Resolved — residual noted | 636 originally scoped; see §17 for current total | Path uniqueness restored corpus-wide; tree shape correct for every confirmed cause *(§12 also has an unresolved database-race footnote — see [Persistence & infrastructure](#persistence--infrastructure--repositoryschemamigrationconcurrency-and-undiagnosed-ops))* |
| [17](#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket) | Duplicated/re-attached content colliding with real structure — several parser-fixable sub-causes across 6 passes | ✅ Resolved for every confirmed shape — residual noted | 466 resolved across all passes (591→125) | Tree correct for every fixed shape *(the still-open residual is source data quality — see [below](#source-data-quality-issues--vbplvns-own-servedscraped-data-is-wrong-inconsistent-garbled-or-mislabeled))* |
| [19](#19-some-older-documents-use-a-hyphen-instead-of-a-period-as-the-khoản-separator) | Some older (pre-1990s) documents use a hyphen instead of a period as the Khoản separator ("2-" not "2.") | ✅ Resolved | 1 confirmed (73-CP); broadened corpus-wide | Included in the 125 → 87 drop above |

### Source data quality issues — vbpl.vn's own served/scraped data is wrong, inconsistent, garbled, or mislabeled

Nothing our code chose wrong — the underlying page, DOM, or digitized text itself is incorrect or internally inconsistent. Fixes here are defensive normalization/reclaiming, not new structural understanding.

| # | Issue | Status | Docs | DB impact |
| --- | --- | --- | --- | --- |
| [5](#5-issuing_body-mis-attributed-to-the-drafting-ministry--a-vbplvn-data-quality-issue) | `issuing_body` attributed to the drafting ministry instead of the legally mandated issuer | ⚠️ Partially resolved — 4 tiers unaudited | 5 | `document.issuing_body` legally wrong for the 5 confirmed rows |
| [15](#15-vbplvns-điều-khoản-được-sửa-đổi-bổ-sung-amendment-annotation-rendering-duplicates-and-reorders-khoản-content--a-5th-distinct-cause-of-the-12-symptom-found-via-the-opensearch-projector) | vbpl.vn's amendment-annotation rendering duplicates Khoản content in the scrape itself | ✅ Resolved | 221 | Backstop-suffix footprint dropped; scraped text no longer duplicated |
| [16](#16-some-documents-scraped-text-is-unicode-nfd-instead-of-nfc-silently-breaking-every-diacritic-pattern-match) | Some documents' scraped text is Unicode NFD instead of NFC, silently breaking diacritic pattern matches | ✅ Resolved | 171 (5.1% of corpus) | `document_node` tree now structurally correct; backstop count dropped 273→242 |
| [17](#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket) | *(residual only)* genuinely duplicated content with no recoverable signal, plus vbpl.vn's own digitized text missing Điều/Khoản headings entirely | ⚠️ Unresolved residual | ~8 documents (2 shapes) | Permanent backstop-only; see §17's "what's genuinely still open" |
| [18](#18-vbplvns-digitized-text-sometimes-garbles-the-dđ-ordinal-pair-specifically) | vbpl.vn's digitized text garbles the "d)"/"đ)" ordinal pair specifically (drops one, duplicates the other) | ✅ Resolved | 23+ documents investigated, corpus-wide fix | Backstop-suffixed document count: 125 → 87 |
| [20](#20-a-single-vbplvn-page-serves-wrong-legislationtypelegislationidentifierlegislationpassedby-for-an-unrelated-document) | One vbpl.vn page's own JSON-LD claims to be a Nghị định it isn't — the real document is a different type/issuer entirely | ⚠️ Unresolved — found outside the ingestion pipeline | 1 confirmed | None yet — not synced by `crawl/`; excluded from the ad-hoc tier-5 catalog pass that found it |
| [21](#21-vbplvns-legislationidentifier-field-for-thông-tư-tier-8-carries-several-distinct-corruption-patterns--found-building-the-offline-legal-document-catalog-tier-8-pass) | Tier-8 `legislationIdentifier` corruption: Cyrillic homoglyphs, stray punctuation, missing code segment, wrong-year citations, genuine collisions | ✅ Resolved for the offline catalog — unaudited against production | ~30+ corrupted-field cases, 4 wrong-year duplicate pairs, 2 genuine collisions | None yet — tier 8 not synced by `crawl/`; found and fixed only in the offline catalog pass |
| [22](#22-legislationpassedby-is-unusable-for-thông-tư-liên-tịch-tier-9--vbplvn-reports-only-one-of-several-joint-issuers--plus-the-same-citation-corruption-shapes-as-21-at-multi-code-scale) | `legislationPassedBy` names only one of several joint issuers on a Thông tư liên tịch; same §21 citation-corruption shapes at multi-code scale | ✅ Resolved for the offline catalog — unaudited against production | All 43 raw records (field unusable by construction), 3 duplicate-page pairs | None yet — tier 9 not synced by `crawl/`; found and fixed only in the offline catalog pass |
| [23](#23-tier-5-backfill-to-2015-found-one-more-wrong-legislationdate-duplicate-page-same-shape-as-2122) | One more wrong-`legislationDate` duplicate page (~7 years off), same shape as §21/§22; confirmed Nghị quyết của Chính phủ absent from vbpl.vn's sitemap for 2009–2024 | ✅ Resolved for the offline catalog — unaudited against production | 1 confirmed | None yet — tier 5's 2015–2019 range not synced by `crawl/`; found and fixed only in the offline catalog pass |
| [24](#24-tier-5-backfill-to-2010-found-a-bogus-placeholder-legislationdate-no-duplicate-page-to-fall-back-on-this-time--plus-a-transient-vbplvn-502-outage-mid-fetch) | A bogus placeholder `legislationDate` with no duplicate page to fall back on; plus a transient vbpl.vn 502 outage mid-fetch (recovered, not a block) | ✅ Resolved for the offline catalog — unaudited against production | 1 confirmed | None yet — tier 5's 2010–2014 range not synced by `crawl/`; found and fixed only in the offline catalog pass |
| [25](#25-tier-8-backfill-to-2015-found-the-same-corruption-shapes-as-21-at-a-new-scale-plus-3-citation-digit-drop-mislabels-initially-mistaken-for-genuine-collisions) | Same §21 corruption shapes at 2015–2019 scale, a new BNV placeholder-date pattern, a today's-date artifact, and 3 citation-digit-drop mislabels initially mistaken for genuine collisions | ✅ Resolved for the offline catalog — unaudited against production | 7 unmapped-code cases, 7 wrong/placeholder-date cases, 3 digit-drop mislabels | None yet — tier 8's 2015–2019 range not synced by `crawl/`; found and fixed only in the offline catalog pass |

### Crawler client & backfill tooling bugs — Playwright automation, request/exception handling, ad-hoc scripts

Bugs in `VbplClientService` (browser automation, search, tab/attribute extraction) or one-off backfill scripts — outside the structural parser, not a source-data problem.

| # | Issue | Status | Docs | DB impact |
| --- | --- | --- | --- | --- |
| [3](#3-attributes-tab-content-leaked-into-fulltext) | Attributes table scraped as document body on docs with no digitized text | ✅ Resolved | 8 (+653 backfilled) | `fullText` was corrupted; `original_document_urls` now populated corpus-wide |
| [6](#6-tier-3-100-document-pass--three-pipeline-bugs) | Tier-3 100-doc pass surfaced 4 pipeline bugs (search `pageSize`, page-cache recovery, orphaned browser processes, a broken internal-id regex) | ✅ Resolved | 2 direct + corpus-wide reliability | `document_node` missing on 2 docs; ~7% of corpus silently missing `original_document_urls` |
| [9](#9-cross-search-citation-dedup-silently-undercounted-the-tier-3-backfill) | A backfill script deduped search results by corrupted `citation`, silently dropping real documents | ✅ Resolved | 56 | No wrong data written, just missing rows |
| [10](#10-validitystatus-advanced-dropdown-500s-instead-of-400ing) | `crawl/search`'s `validityStatus` filter 500s instead of 400ing/succeeding | ⚠️ Unresolved | N/A (search-only) | None — blocks this one filter, worked around client-side |

### Persistence & infrastructure — repository/schema/migration/concurrency, and undiagnosed ops

Bugs in `DocumentRepository`/`DocumentNodeRepository`, the schema/migrations, or the dev environment itself — not text parsing, not vbpl.vn's data.

| # | Issue | Status | Docs | DB impact |
| --- | --- | --- | --- | --- |
| [4](#4-citation-collision-documents-silently-overwritten-or-permanently-blocked) | Shared/reused vbpl.vn citations overwrote or permanently blocked documents | ✅ Resolved — 70 won't-fix noted | 74 | `document` row silently overwritten, or never created |
| [8](#8-văn-bản-hợp-nhất-has-no-ngày-ban-hành--upsert-threw-instead-of-falling-back) | `upsertDocument` threw on any "Văn bản hợp nhất" document — no "Ngày ban hành" field | ✅ Resolved | 1 | Blocked ingestion for this document type entirely |
| [11](#11-server-crashed-and-self-recovered-repeatedly-during-the-tier-5-pass) | Dev server died mid-batch and self-recovered (new PID) 6 times over ~2,000 docs — cause undiagnosed | ⚠️ Unresolved | 0 (every occurrence recovered cleanly on retry) | None directly; wasted retries, ~30–60s pause each time |
| [12](#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes) | *(footnote only)* concurrent `syncNodes()` calls for the same document can produce a fully duplicated tree — a database race, not a parser bug | ⚠️ Unresolved | 3 confirmed | Resolved individually each time by a single non-overlapping re-sync |
| [13](#13-sanitizeordinalforltree-silently-stripped-the-vietnamese-letter-đ--a-repository-layer-bug-not-a-parser-one) | `sanitizeOrdinalForLtree` stripped `đ` instead of transliterating it | ✅ Resolved | 7 real collisions + 1,436 cosmetic-precision docs | 10 rows shared a path with an unrelated sibling; ~12,400 rows had imprecise (not wrong) paths |
| [14](#14-missing-indexes-on-document_nodedocument_reference-fk-columns-made-every-syncnodes-delete-an-ocorpus-size-operation) | No index on 5 FK columns made every `syncNodes()` delete an O(corpus size) scan | ✅ Resolved | 0 (performance only) | Delete time for a 1,636-node document: 3+ min → <9s |

---

## Parser bugs — document-node/vbpl structural parsing

The sections below share one root-cause shape: our own Điều/Khoản/Điểm/annex recognition logic (`document-node.parser.ts`, `vbpl.parser.ts`) didn't yet model a structural pattern that turned out to be valid and real. Every fix in this category taught the parser something new; none of them involved vbpl.vn's underlying data being wrong.

### 1. Annex content dropped by footer-strip logic

|                         |                                                            |
| ----------------------- | ---------------------------------------------------------- |
| **Status**        | ✅ Resolved — 2026-07-30                                  |
| **Found**         | First 50-document `document_node` reindex                 |
| **Docs affected** | 2                                                          |
| **DB impact**     | `document_node` tree was missing the annex text entirely |

**Root cause:** the parser's footer-stripping logic only resumed structured parsing on the literal word "Phụ lục". Annexes placed after the signature block under other labels (a QCVN technical standard, a "Biểu số" report form) were silently dropped in full.

**Fix:** generalized the footer-escape trigger (`ANNEX_RESTART_PATTERN`) to also recognize a re-stated Quốc hiệu header or a standalone "Biểu số/Mẫu số/QCVN/TCVN `<code>`" title line.

**Example:** `46/2026/TT-BXD` — a ~145KB QCVN annex went from 0% captured to 96%.

---

### 2. Điều header without a period → zero nodes

|                         |                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved — 2026-07-31                                                                       |
| **Found**         | `document_node` backfill for all Luật/Bộ luật documents                                    |
| **Docs affected** | 17                                                                                              |
| **DB impact**     | `document_node` tree was entirely empty despite the document having real, parseable structure |

**Root cause:** older "Luật sửa đổi, bổ sung" amendment laws (1962–2019 in this batch) write their Điều header without a period — bare `"Điều 1"`, `"Điều 1:"`, or `"Điều 1 <heading>"`. `DIEU_KHOAN_PATTERN` required a literal period, so none of these matched.

**Fix:** made the separator after the Điều number optional (`[.:]?` instead of mandatory `.`).

**Example:** `04/1998/QH10` — 0 nodes → 37 nodes built.

---

### 7. Quoted multi-Khoản replacement text mis-nested

|                         |                                                                                                                                                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved — scope decision noted. Collisions fixed via[§12c](#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes) (2026-08-08); full nested reconstruction was a deliberate non-goal, not a live gap |
| **Found**         | 2026-07-31, investigating[§2](#2-điều-header-without-a-period--zero-nodes)                                                                                                                                                                          |
| **Docs affected** | 1 originally confirmed (`61/2014/QH13`); corpus-wide scope (597 documents) found and fixed via §12c                                                                                                                                                |
| **DB impact**     | None remaining — quoted content is now suppressed to flat text on the citing node instead of spawning colliding top-level siblings                                                                                                                   |

**Root cause:** when an amending Điều quotes a foreign document's replacement text that itself spans multiple numbered Khoản, only the parser's leading-quote-mark signal distinguished "quoted" from "real structure" — every subsequent quoted line had no such marker, so each quoted Khoản/Điểm got inserted as a real top-level sibling of the amending Điều instead of nested inside the quote.

**Resolution:** §12c's suppression fix (quote-open/close tracking in `document-node.parser.ts`) eliminates the collision — quoted content is folded into flat text on the citing node rather than generating its own nodes. Building a correct nested sub-tree (a real `document_node` per quoted sub-clause) was deliberately not attempted: the quoted target document, once separately scraped, already carries that content as first-class nodes under its own tree, so per-clause reconstruction here was judged low-value for the cost/risk — see §12's "suppress, don't reconstruct" decision.

**Example:** `61/2014/QH13`, Điều 1 (a quoted replacement "Điều 8" containing Khoản 1–9) — clean, no collisions.

---

### 12. Duplicate `document_node` paths — Phase 0 of the OpenSearch projector plan, three distinct causes

|                         |                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved — residual noted. All three original causes (12a/12b/12c) fixed 2026-08-08; a uniqueness backstop covers everything else. Current corpus-wide total: see[§17](#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket) |
| **Found**         | 2026-08-05, auditing`document_node` for `(document_id, path)` uniqueness ahead of the OpenSearch projector — [`../plan/opensearch-projector-plan.md`](../plan/opensearch-projector-plan.md) Phase 0                                                                                                                                                         |
| **Docs affected** | 636 of 3,338 (19%) originally scoped across all three causes                                                                                                                                                                                                                                                                                                      |
| **DB impact**     | Uniqueness restored corpus-wide; tree shape now correct for every confirmed cause (12a/12b/12c and their broadened variants)                                                                                                                                                                                                                                      |

Three distinct root causes, all now fixed:

- **12a — a repeated "Phụ lục N" running page-header mis-opened as a new sibling annex.** Every restatement of the header (once per subsection, not once per document) opened a fresh annex node at the same ordinal. **Fixed:** a repeated header matching the currently-open annex's ordinal folds into that annex's body text instead. Example: `22/2026/NQ-CP`, 21 duplicate nodes → 1.
- **12b — tabular/statistical data misread as Khoản numbering.** `KHOAN_PATTERN` matches any `<digits>.` line, which also matches thousands-separated table cells and decimal classification codes in land-use/tax-schedule statistics tables. **Fixed:** a recognized table-header line (`Đơn vị tính`, `Thứ tự`/`STT`, `Loại đất`, `Bậc`, and later a broader structural check — see [§17's 2026-08-11 update](#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket)) suppresses everything until the next real container heading. Example: `25/2007/NQ-CP`, 558 collisions → 0.
- **12c — quoted "sửa đổi ... như sau: `<text>`" replacement text carries its own independent numbering** (extends [§7](#7-quoted-multi-khoản-replacement-text-mis-nested)). Every quoted excerpt restarts its own numbering at 1, colliding with the amending document's real structure or with other quoted excerpts under the same parent. **Fixed:** a citing line ending in `:` followed by an opening quote (straight or curly) suppresses everything until the quote closes. Example: `12/2017/QH14`, 82 duplicate groups (worst: 99 copies) → 0.

**Backstop, still the permanent safety net for anything the above three don't catch:** `dedupeOrdinal` in `document-node.parser.ts` appends a counter suffix (`"1"` → `"1_2"`) to any node type that would collide with an existing sibling — `label` stays exactly as parsed, only the internal ordinal driving the ltree `path` changes. This is what every later section (§13–§17) builds on.

**Verification (2026-08-08):** 30/30 parser tests pass, corpus-wide gate (`(document_id, path, node_type)` duplicates) held at 0. Full backfill of all then-affected documents completed same day, backstop-suffixed document count 591 → 273 (refined further by §13–§17).

**This audit's spinoff findings became their own sections:** a repository-layer `đ`-stripping bug ([§13](#13-sanitizeordinalforltree-silently-stripped-the-vietnamese-letter-đ--a-repository-layer-bug-not-a-parser-one)), a missing-FK-index performance bug ([§14](#14-missing-indexes-on-document_nodedocument_reference-fk-columns-made-every-syncnodes-delete-an-ocorpus-size-operation)), vbpl.vn's own amendment-annotation DOM duplication ([§15](#15-vbplvns-điều-khoản-được-sửa-đổi-bổ-sung-amendment-annotation-rendering-duplicates-and-reorders-khoản-content--a-5th-distinct-cause-of-the-12-symptom-found-via-the-opensearch-projector)), an NFD/NFC Unicode mismatch ([§16](#16-some-documents-scraped-text-is-unicode-nfd-instead-of-nfc-silently-breaking-every-diacritic-pattern-match)), and the "nested-list-restart" bucket ([§17](#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket)).

**Related, still unresolved — listed under [Persistence & infrastructure](#persistence--infrastructure--repositoryschemamigrationconcurrency-and-undiagnosed-ops), not repeated here: concurrent `syncNodes()` calls for the same document can produce a fully duplicated tree — a database-layer race, not a parser bug.** `syncNodes()` does a plain `delete` followed by a recursive `insert` with no transaction wrapping the two and no lock against a second concurrent call for the same `documentId`. Confirmed live 3 times during this pass's backfill (`104/2026/NĐ-CP`, `31/2008/NQ-CP`, `29/NQ-CP` — each resolved individually by a single non-overlapping re-sync). No server-side fix applied — avoid overlapping `force=true` retries for the same document until this is closed with a lock or `ON CONFLICT`-safe upsert.

---

### 17. A root-level Điều/Chương whose ordinal duplicates an existing sibling is a duplicated/re-attached block, not a genuine collision — partial fix for the "nested-list-restart" bucket

|                         |                                                                                                                                                                                                                                         |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved for every confirmed shape — residual noted. 6 passes, 2026-08-08 through 2026-08-11                                                                                                                                        |
| **Found**         | 2026-08-08, investigating the "nested-list-restart" bucket §12's 2026-08-07 update flagged as tentative (68 documents, 2 individually verified)                                                                                        |
| **Docs affected** | 466 of 591 backstop-suffixed documents resolved across all passes (591 → 125)                                                                                                                                                          |
| **DB impact**     | Tree now structurally correct for every fixed shape; the small remainder is genuinely duplicated content with no distinguishing signal at all, or (1 confirmed document) a missing heading in vbpl.vn's own digitized text — see below |

**Root cause, several distinct shapes with the same structural signature.** Điều numbering is continuous and never restarts within one document (unlike Khoản, which restarts every Điều by design), so a root-level or document-wide Điều/Chương whose ordinal duplicates an existing sibling is never a legitimate second occurrence. Confirmed shapes, all fixed:

- **A short "ban hành" decree whose attached "QUY ĐỊNH"/"QUY CHẾ" restarts its own Điều numbering at 1**, or a document whose scraped text contains the entire document twice verbatim. **Fixed:** `wouldRestartAtRoot`/`openGenericAnnex` folds the duplicate into one flat annex node once a root-level ordinal collision is detected. Later broadened from root-only to document-wide after finding a document can duplicate just one inner Điều nested inside an otherwise-real Chương (`wouldRestartDocumentWide`).
- **An outer grouping level the parser had no representation for** — a single uppercase letter, or a roman numeral, period- or hyphen-separated (`"A. ..."`, `"I. ..."`, `"I- ..."`), used as a category heading above the normal Khoản list. **Fixed:** `GROUP_MARKER_PATTERN` recognizes the shape; everything after the first marker's own list is suppressed until the next container boundary.
- **Amendment-annotation-adjacent Khoản/Điểm collisions** — amendment content for a *different* Điều's topic gets linearized right after a real Điều's own Khoản/Điểm list, each correctly preceded by a genuine `"Điều khoản được sửa đổi, bổ sung"` annotation, colliding with the enclosing Điều's real numbering. **Fixed:** a Khoản/Điểm immediately following this annotation is checked against its current siblings and only suppressed if it would actually collide (`wouldCollideWithSibling`, shared across both node types). **Broadened 2026-08-11** (investigating the ~40-document unclassified backlog below): vbpl.vn has a sibling annotation for a REPEALED clause, `"Điều khoản được bãi bỏ"`, that produces the identical collision shape — confirmed on `08/2012/QH13`, where a repealed Điểm a ("Trường cao đẳng") gets linearized after a later Khoản's own real Điểm list and collides with that Khoản's real Điểm a. `AMENDMENT_ANNOTATION_LINES` (renamed from the singular `AMENDMENT_ANNOTATION_LINE`) is now a `Set` of both trigger phrases, reusing the exact same `wouldCollideWithSibling` suppression logic — `08/2012/QH13` now fully clean (was 1 collision, now 0).
- **Table-fragment and multi-target-quote refinements (2026-08-11):** `looksLikeTableFragment()` rejects a `KHOAN_PATTERN` match outright when the captured remainder is pure digits/periods/commas (a thousands-separator tail or decimal code) or the line contains a raw tab character — no header vocabulary needed at all, generalizing past §12b's original table-header-trigger approach. `citingQuoteActive` keeps quote-suppression sticky across an entire multi-target citing sentence ("...thành các điều 45, 45a và 45b như sau:" followed by 3 separate quoted blocks) instead of only the first target.
- **A source-data typo, corrected as text rather than taught to the parser** *(the one source-data-quality item in this section — see [Source data quality issues](#source-data-quality-issues--vbplvns-own-servedscraped-data-is-wrong-inconsistent-garbled-or-mislabeled))***:** one document closed §12c-style quotes with `''` (two apostrophes) instead of a real closing quote — per explicit direction, corrected via `fullText.replace(/''/g, '"')` alongside the existing NFC-normalization step, not a new quote-glyph case in the parser's matching logic.

**Verification:** 46/46 parser tests pass (progressively added across all passes), 529/529 full suite. Corpus-wide gate held at 0 throughout every re-sync; backstop-suffixed document count: 242 → 180 → 170 → 163 → 146 → 125 across the 6 passes.

**What's genuinely still open, confirmed live 2026-08-11 — two distinct remaining mechanisms, both source data quality, not parser gaps:**

- **Real content duplicated with no recoverable signal at all** — the same ordinal reused a 2nd time for genuinely different content, with no annotation, heading, quote marker, or even a blank line distinguishing the two occurrences. Permanent backstop-only; not expected to ever be fixable by a line-based parser. Confirmed clauses: `117/2020/NĐ-CP` (Chương III, Điều 107, Khoản 3, Điểm b — two consecutive `"b)"` items with the amendment annotation misplaced after both, annotating the following `"c)"` instead); `168/2024/NĐ-CP` (Chương II, Mục 2, Điều 16, Khoản 2, Điểm đ — skips `"d)"`, reuses `"đ)"`; Mục 5, Điều 40, Khoản 3, Điểm c and Điểm đ — a garbled `a) b) c) đ) đ) c)` sequence); `02/2026/NĐ-CP` (Chương II, Điều 9, Khoản 1, Điểm d — reuses `"d)"` for two consecutive items instead of `"d)"` then `"đ)"`); `133/2016/NĐ-CP` (Điều 4, Khoản 2, Điểm a — a "g)" item reused as a second "a)" instead, isolated, not part of the đ/d family below); `63/2015/NĐ-CP` and `11/2026/NQ-CP` (a duplicate `"b)"`/`"a)"` respectively with genuinely different content and no marker at all); `02/2011/QH13` (Điều 31, Khoản 2, Điểm i — a duplicate `"i)"`, the last item in its list, so there's no following letter to confirm a gap); `23/2012/QH13` (a duplicate `"b)"` with `"đ)"` present and correctly placed elsewhere in the same list, so not part of the §18 pair either).
- **A more specific, different cause found the same day: vbpl.vn's own digitized text is missing an Điều/Khoản heading entirely.** `02/2026/NĐ-CP`'s stored `fullText` jumps directly from "Điều 13" to "Điều 15" — Điều 14's real content is present but unlabeled, silently absorbed into Điều 13, and its own Khoản 1/2 collide with Điều 13's real Khoản 1/2 (Chương II, Điều 13, Khoản 1 and Khoản 2). Confirmed against the scanned original document, which does have Điều 14 — this is a vbpl.vn data-quality gap in their own "Nội dung" text, not a DOM-extraction bug, so there's no live-page re-scrape fix available. Architecturally different from every fix above: recovering it would mean synthesizing a node for a heading absent from the source rather than suppressing/reclassifying present content — not attempted, flagged for a scoping decision. **3 more confirmed instances, 2026-08-11** (investigating the ~40-document unclassified backlog below): `181/2026/NĐ-CP` (Điều 30, Khoản 2 heading survives only as a fragment — the leading digit and most of "kiểm soát viên" are gone, left as ". Đối với người đại diện phần vốn nhà nước, kiểm soát vi"); `105/2026/NĐ-CP` (Điều 13, Khoản 4 heading similarly truncated — "quyên và quy trình xem xét tạm dừng đóng kinh phí côn", missing "Thẩm " and its own digit); `16/2011/UBTVQH12` (Điều 18, Khoản 2 heading is missing outright — no fragment survives at all, content jumps straight from Khoản 1 to Khoản 3). All 4 (including `02/2026/NĐ-CP`) share the same architecture: not attempted, same reasoning as above.
- **The ~40-document unclassified backlog from the original 364-document audit ([§12](#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes)) and the §16-adjacent unclassified population — investigated 2026-08-11.** Broke down into 2 new fixable causes (see [§18](#18-vbplvns-digitized-text-sometimes-garbles-the-dđ-ordinal-pair-specifically), [§19](#19-some-older-documents-use-a-hyphen-instead-of-a-period-as-the-khoản-separator)) plus 3 more confirmed instances of the two already-open buckets directly above. Of the 40, 32 are now fully clean; the remaining 8 are accounted for in those two bullets, not a new mystery.

---

### 19. Some older documents use a hyphen instead of a period as the Khoản separator

|                         |                                                                                                                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved                                                                                                                                                                                                                                                            |
| **Found**         | 2026-08-11, investigating the ~40-document unclassified backlog flagged in[§17](#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket) |
| **Docs affected** | 1 confirmed (`73-CP`, a pre-1990s document — 3 of its 6 collisions, `a`/`a_2`/`a_3`/`b`/`b_2`/`b_3`)                                                                                                                                                    |
| **DB impact**     | `73-CP` fully clean (was 6 collisions, now 0); included in §18's corpus-wide 125 → 87 drop                                                                                                                                                                         |

**Root cause.** `KHOAN_PATTERN` required a literal period (`\.`) as the ordinal separator. `73-CP` (an old Nghị định predating the modern citation/formatting convention) numbers its Khoản with a hyphen instead: `"1. Bộ Ngoại giao... / 2- Những người nước ngoài... / 3- Những đối tượng..."`. `"2-"` and `"3-"` silently failed to match, so Khoản 2 and Khoản 3's entire content — including their own `"a)"`/`"b)"` Điểm lists — got absorbed as trailing text onto the still-open Khoản 1, colliding with Khoản 1's real `"a)"`/`"b)"` the same way any other unrecognized-heading case does.

**Fix.** `KHOAN_PATTERN` broadened from `/^(\d+)([a-zđ]?)\s*\.\s*(.*)$/u` to `/^(\d+)([a-zđ]?)\s*(?:\.\s*|-\s+)(.*)$/u` — same `[.-]` precedent already used for `GROUP_MARKER_PATTERN` ([§17](#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket)'s outer-grouping fix). The hyphen alternative requires at least one trailing whitespace (unlike the period, which allows zero) specifically to avoid misreading an inline number range like `"3-4 người"` — never observed with a following space in real prose — as a fake Khoản header; confirmed via a dedicated negative test.

**Verification:** 2 new parser tests (the hyphen shape + the number-range negative case), included in §18's 49/49 parser / 552/552 full-suite verification run and the same corpus-wide re-sync pass.

---

## Source data quality issues — vbpl.vn's own served/scraped data is wrong, inconsistent, garbled, or mislabeled

Every section below has a root cause on vbpl.vn's side, not ours — confirmed either by cross-checking against an ordinary browser (ruling out a scraper artifact) or against independent sources. Fixes here are defensive: normalizing, reclaiming, or excluding bad data, not modeling new valid structure.

### 5. `issuing_body` mis-attributed to the drafting ministry — a vbpl.vn data-quality issue

|                         |                                                                                                                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ⚠️ Partially resolved — fixed for the 2 tiers found (2026-07-31); tiers 4–7 share the same risk shape and haven't been audited                                            |
| **Found**         | Postgres tier audit (Luật/Bộ luật); recurred in the tier-3 (Pháp lệnh) 100-document pass                                                                                 |
| **Docs affected** | 5 confirmed — 3 tier 2, 2 tier 3                                                                                                                                             |
| **DB impact**     | `document.issuing_body` legally impossible for the 5 confirmed rows; the same corruption could be silently sitting in already-indexed tier 4–7 documents today, undetected |

**Root cause — a vbpl.vn data-quality issue, not a scrape bug.** vbpl.vn's own "Cơ quan ban hành" field sometimes reports the drafting/reviewing ministry instead of the body legally empowered to issue the document. Điều 4 of Luật 64/2025/QH15 restricts several tiers to exactly one issuing body regardless of drafter, so the wrong value is structurally detectable by document type — confirmed wrong on tier 2 (`Luật`/`Bộ luật`/`Nghị quyết` → must be Quốc hội) and tier 3 (`Pháp lệnh`/`Nghị quyết` → must be UBTVQH).

**Fix:** `correctQuocHoiIssuingBody` (`vbpl.parser.ts`), called from `parseAttributes`. `Luật`/`Bộ luật`/`Pháp lệnh` are corrected unconditionally (only one legal issuer exists for those types); ambiguous `Nghị quyết` is corrected only when its citation carries the issuing body's own numbering pattern. `computeContentVersion` now hashes `issuingBody` too, so the correction can't be silently swallowed by an otherwise-unchanged re-sync.

**Not yet audited — same single-mandated-issuer shape, may already be silently wrong in the DB:** tier 4 (Lệnh/Quyết định → Chủ tịch nước), tier 5 (Nghị định/Nghị quyết → Chính phủ), tier 6 (Quyết định → Thủ tướng Chính phủ), tier 7 (Nghị quyết → HĐTP TANDTC). Tiers 8–9 (Thông tư) legitimately vary per issuer, so this guard pattern doesn't directly transfer there.

**Example:** `149/2025/QH15` — corrected "Bộ Tài chính" → "Quốc hội". `11/2016/UBTVQH13` — corrected "Quốc hội" → "Uỷ ban Thường vụ Quốc hội".

---

### 15. vbpl.vn's "Điều khoản được sửa đổi, bổ sung" amendment-annotation rendering duplicates and reorders Khoản content — a 5th distinct cause of the §12 symptom, found via the OpenSearch projector

|                         |                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved — 2026-08-07 (shadow-DOM duplicate cards) + 2026-08-08 (dual-badge same-label bug) + 2026-08-11 (final residual re-scraped) |
| **Found**         | Syncing Postgres → OpenSearch; the projector surfaced a Điều with a duplicated Khoản label, traced back to the raw scrape            |
| **Docs affected** | 221 total (216 original + 5 more found via the 2nd bug)                                                                                  |
| **DB impact**     | None beyond the existing`dedupeOrdinal` backstop while unfixed; the scraped text itself no longer duplicates post-fix                  |

**Root cause 1 — shadow-DOM duplicate cards.** vbpl.vn renders each amended-Khoản annotation as a card; some cards are duplicated into a "shadow" copy meant to stay hidden (`display: none` + a `parent-id` marker) but a competing CSS rule made it visible anyway — confirmed live, and confirmed not a scraper artifact (an ordinary browser shows the same duplicate). **Fix:** strip every `[parent-id]` element from the tab pane before reading text, so the duplicate is never captured.

**Root cause 2, found 2026-08-08 — dual-badge same-label collision.** Each card renders one badge per non-empty classification attribute (`type`/`new-types`); legitimate when the two resolve to different labels, but on the rare card where both resolve to the *same* label, it's a visible duplicate with no `parent-id` marker at all. **Fix:** dedupe sibling badge buttons within each card by their own rendered text.

**Re-sync:** all 221 documents re-scraped (this bug lives in what gets captured, not in already-stored text) — 0 errors throughout, including a final residual batch of 8 re-scraped 2026-08-11.

**Example:** `38/2005/QH11`, Điều 41 — Khoản 2 appeared twice and Khoản 1 was out of order; both artifacts gone post-fix.

---

### 16. Some documents' scraped text is Unicode NFD instead of NFC, silently breaking every diacritic pattern match

|                         |                                                                                                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved — 2026-08-08, fixed and all 171 affected documents re-synced same day                                                                                             |
| **Found**         | Root-causing`368/2025/NĐ-CP` — a document whose collision showed an entire Điều's content absorbed into the previous one despite a perfectly normal-looking heading      |
| **Docs affected** | 171 of 3,338 (5.1%) confirmed via`normalize(fullText, NFC) <> fullText`; only 38 had a visible collision — the rest had no detectable symptom at all                        |
| **DB impact**     | Corpus-wide backstop-suffixed document count dropped 273 → 242; the other ~133 documents' fix isn't visible via that metric, only via the tree now being structurally correct |

**Root cause — a vbpl.vn source-encoding inconsistency, worked around defensively in the parser.** the parser's structural patterns are written as NFC (precomposed) Unicode literals. Some documents' scraped `fullText` is instead NFD (canonically-decomposed) — visually identical, but a different codepoint sequence, so an NFC-literal regex silently fails to match an NFD heading, with no error. **More severe than every other cause on this page:** it isn't self-limiting to a detectable collision — a document where the absorbed section's own numbering doesn't happen to overlap with what it merged into shows *zero* symptoms while still having a wrong tree, undetectable by this log's usual duplicate-path check. Skewed toward recent enactment years (~12% NFD for 2022–2026 vs. 5.2% corpus-wide), suggesting a CMS/authoring-pipeline change on vbpl.vn's side rather than legacy OCR.

**Fix:** a single `fullText.normalize('NFC')` call at the top of `parseDocumentBody()` — fixes both already-stored documents (re-parseable with no re-scrape) and any future scrape from one choke point. `document.raw_source.fullText` itself is left untouched (audit copy).

**Example:** `368/2025/NĐ-CP` — now has a correct `chuong1.dieu6` node that didn't exist pre-fix.

---

### 18. vbpl.vn's digitized text sometimes garbles the "d)"/"đ)" ordinal pair specifically

|                         |                                                                                                                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved                                                                                                                                                                                                                                                            |
| **Found**         | 2026-08-11, investigating the ~40-document unclassified backlog flagged in[§17](#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket) |
| **Docs affected** | 23+ of the 40 investigated (30 of their 46 total collisions); corpus-wide`diem` ordinal `d`/`đ` collisions dropped from 85+9=94 to 7 (the 7 remaining are unrelated genuine duplicates, not this shape — see §17)                                             |
| **DB impact**     | Backstop-suffixed document count: 125 → 87                                                                                                                                                                                                                            |

**Root cause.** Vietnamese Điểm lists are alphabetically ordered with `đ` immediately following `d` (a, b, c, d, đ, e, ..., per `docs/vn-legal-document-structure.md`). Confirmed live across 23+ documents, vbpl.vn's own digitized "Nội dung" text sometimes garbles this specific pair — always in a way that leaves the OTHER member of the pair completely absent from the same Điểm list, never both correctly present alongside a collision:

- **A second "d)" where "đ)" belongs** (the dominant shape, 26 of 30 collision instances) — confirmed on `113/2025/NĐ-CP` (5 separate occurrences in one document alone): `"...d) Riêng biệt với DC. / d) Kết nối kỹ thuật để đồng bộ dữ liệu với DC. / e) Đủ năng lực..."` — both are literal ASCII `d` (U+0064), byte-inspected, not a diacritic-stripping artifact at the extraction layer (that's [§13](#13-sanitizeordinalforltree-silently-stripped-the-vietnamese-letter-đ--a-repository-layer-bug-not-a-parser-one), already fixed, and at a different layer — the repository, not the source text itself).
- **The mirror shape: a second "đ)" where "d)" belongs** (4 collision instances) — confirmed on `103/2016/NĐ-CP`: `"...c) Riêng biệt... / đ) Phòng xét nghiệm phải kín... / đ) Cửa sổ và cửa ra vào... / e) Hệ thống..."` — `"d)"` never appears at all in the list; also confirmed on `102/2016/NĐ-CP`, `04/2018/NĐ-CP`, `56/2015/NĐ-CP`.

Since the other member of the pair never appears anywhere else in the same Điểm list in either shape, this is deterministic to correct, not a guess — the content is genuinely present, just mislabeled by the source. This is architecturally different from the missing-heading gap in [§17](#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket): no content is missing here, only mislabeled.

**Fix.** `reclaimDDiacriticCollisions()` (`document-node.parser.ts`) runs once over the fully-built tree (needs the complete sibling list to confirm the other letter never appears — a lookahead-only check inline during parsing would misfire on the ~5 corpus-wide cases where a real `đ` legitimately follows a `d`/`d` collision). For each Điểm-bearing sibling group: a `d`/`d_2` collision with no `đ` anywhere in the list relabels the second occurrence to `đ`; a `đ`/`đ_2` collision with no `d` anywhere relabels the FIRST occurrence to `d` and the second back to plain `đ`. Left untouched (falls through to the ordinary `dedupeOrdinal` backstop) whenever the other letter is already present elsewhere in the list — confirmed necessary: naively relabeling on collision alone would misfire on documents where a real `đ`/`d` correctly follows the collision.

**Verification:** 3 new parser tests (2 shapes + 1 negative case confirming the "other letter already present" guard), 49/49 parser tests pass, 552/552 full suite (also includes §19's tests). Re-synced corpus-wide via the same no-rescrape-needed pattern as §13/§16 (raw text unchanged, only parser logic changed) — 125 documents re-processed, 0 failures.

---

### 20. A single vbpl.vn page serves wrong `legislationType`/`legislationIdentifier`/`legislationPassedBy` for an unrelated document

|                         |                                                                                                                                                                                                                                                         |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ⚠️ Unresolved — found outside the ingestion pipeline                                                                                                                                                                                                 |
| **Found**         | 2026-08-18, building the offline`docs/legal-document-catalog.json` tier-5 pass (Nghị định + Nghị quyết của Chính phủ, 2020–2026) — a paced raw-HTML fetch against vbpl.vn detail pages, not the actual `crawl/`/`CrawlService` endpoint |
| **Docs affected** | 1 confirmed                                                                                                                                                                                                                                             |
| **DB impact**     | None yet — this page has not been synced through`POST /crawl/url`; excluded from the catalog pass that found it                                                                                                                                      |

**Root cause.** `https://vbpl.vn/van-ban/chi-tiet/nghi-dinh-so-63-2024-nd-cp-...--177109` (vbpl.vn internal id `177109`) — slug, JSON-LD `name`, `legislationType` ("Nghị định"), and `legislationIdentifier` ("63/2024/NĐ-CP") all consistently claim this page is Nghị định 63/2024/NĐ-CP ("Quy định công tác kiểm tra, kiểm soát và xử lý vi phạm pháp luật trong lĩnh vực giao thông đường sắt của Cảnh sát giao thông"), `legislationPassedBy` "Chính phủ". Independent sources (baochinhphu.vn, congbao.chinhphu.vn, thuvienphapluat.vn) confirm that title/date is actually **Thông tư số 63/2024/TT-BCA** (Bộ Công an), not a Nghị định at all — the real "63/2024/NĐ-CP" is a separate, unrelated document (a liên thông điện tử thủ tục hành chính decree, vbpl.vn id `170853`, confirmed correct). This isn't a citation collision between two real documents sharing a number (the §4 pattern) — id `177109`'s own structured data is internally self-consistent but wrong end-to-end for every field checked, meaning whatever produced this specific vbpl.vn page mislabeled it as a different document's citation/type rather than a scrape/parse-layer error on our side.

**Fix.** None applied to `crawl/` — this page hasn't been ingested. Excluded the one bad record from the tier-5 catalog pass (kept the correct `170853` entry for the real 63/2024/NĐ-CP). If `crawl/url` is ever pointed at this specific URL, `DocumentRepository.upsertDocument` would write a `document` row with a legally wrong citation/type/issuing_body under vbpl.vn's own (bad) source data — no citation-collision guard would catch it, since nothing else in the corpus currently claims id `177109`'s slug.

**Verification:** cross-checked via WebSearch (baochinhphu.vn, congbao.chinhphu.vn, thuvienphapluat.vn all agree on the real Thông tư 63/2024/TT-BCA citation/date/issuer); not yet checked against the live production corpus since this document was never synced.

---

### 21. vbpl.vn's `legislationIdentifier` field for Thông tư (tier 8) carries several distinct corruption patterns — found building the offline legal-document-catalog tier-8 pass

|                         |                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved for the offline catalog (`docs/legal-document-catalog.json`) — ⚠️ not yet audited against the live production corpus, since none of this went through `crawl/url`      |
| **Found**         | 2026-08-19, building the offline `docs/legal-document-catalog.json` tier-8 pass (Thông tư của Chánh án TANDTC / Viện trưởng VKSNDTC / Bộ trưởng, Thủ trưởng cơ quan ngang Bộ / Tổng Kiểm toán nhà nước, 2020–2026) — same paced raw-HTML JSON-LD scrape as §20, not the actual `crawl/`/`CrawlService` endpoint |
| **Docs affected** | ~30+ confirmed with a corrupted `legislationIdentifier` (mix of shapes below), out of 3,753 candidates fetched; 4 confirmed wrong-enactment-year duplicate pairs; 2 confirmed genuine citation collisions |
| **DB impact**     | None yet — tier 8 has not been bulk-synced via `crawl/url`; this was found entirely in the offline catalog pass                                                                       |

Unlike §20 (one page's structured data wrong end-to-end for an unrelated document), tier 8's `legislationIdentifier` corruption is concentrated in the citation-string field itself, in several distinct shapes — all confirmed via either raw-record inspection (duplicate pages for the same real document) or independent WebSearch:

- **Cyrillic homoglyph substitution** — С/А/О/Е (Cyrillic U+0421/0410/041E/0415) substituted for Latin C/A/O/E in the citation and sometimes the title, e.g. a citation rendering as `TT-BTCС` (trailing Cyrillic С) instead of `TT-BTC`. Confirmed on multiple BTC (Bộ Tài chính) citations.
- **Stray internal whitespace / wrong separator** — `"TT- BCA"` (space after hyphen), `"TT/BKHĐT"` (slash instead of hyphen), `"BKH,CN"` (comma instead of hyphen inside the code segment, e.g. `182673`).
- **Leading stray punctuation, not caught by the normalizer's original trailing-only strip** — a literal `"Số"` label glued onto the number with no space preserved (`"Số107/2026/TT-BCA"`, vbpl.vn id `cc529cf0-7ff4-11f1-ba62-eb7a9ce1404a`), and one or more leading apostrophes (`"'42/2022/TT-BCT"` id `158686`, `"'18/2022/TT-BCT"` id `157158`, `"'18/2024/TT-BCT"` id `170299`, `"''17/2022/TT-BCT"` id `156996`, `"'31/2022/TT-BCT"` id `156993`, `"'56/2020/TT-BCT"` id `156203`) — the last of these escaped generic dedup entirely and sat in the catalog as a spurious extra row alongside the real, clean `56/2020/TT-BCT` (id `148034`) until the leading-strip fix let it collapse in.
- **Ministry-code segment missing outright** — one record's `legislationIdentifier` was simply `"52/2022/TT-"` with no code at all; confirmed via WebSearch (chinhphu.vn/thuvienphapluat.vn) to be `52/2022/TT-BTC`.
- **`legislationIdentifier` naming the wrong document type/citation entirely, correct title present** — one record's field held a `"VBHN-..."` (văn bản hợp nhất) citation on a page whose own title clearly read "Thông tư số 57/2024/TT-BYT"; recovered via a title-text fallback rather than trusting the field.
- **Wrong enactment year embedded in an otherwise-plausible citation** — `05/2025/TT-BCT` (vbpl.vn id `186885`) is actually `05/2026/TT-BCT` (content/date, 2026-01-30, is guidance on Nghị định 289/2025 issued in 2026); `41/2022/TT-BTC` (id `178477`) is actually `41/2025/TT-BTC` (content/date, 2025-06-16, is the TABMIS/Kho bạc amendment issued in 2025). Both confirmed via WebSearch.
- **Duplicate-page pairs where one copy has an implausible ~20-years-off enactment year** — 4 confirmed: id `179135` (2001) vs. the real `06/2021/TT-BVHTTDL` (id `148827`, 2021); id `155154` (2002) vs. the real `05/2022/TT-BYT` (id `159338`, 2022); id `184180` (2015) vs. the real `106/2025/TT-BCA` (id `187281`, 2025); id `178389` (2019-12-05) vs. the real `01/2020/TT-BTTTT` (id `141590`, 2020-02-07) — each pair's wrong-year copy dropped, correct-year copy kept.
- **Genuine citation collisions — two distinct real documents legitimately share one citation number**, both independently confirmed via each ministry's own official site, most likely from the 2025 ministry-merger transition (BGTVT absorbed into BXD; UBDT → BDTTG; BKHCN absorbed BTTTT's functions; BTNMT+BNNPTNT → BNNMT): `01/2025/TT-BXD` — BXD's own cost-management-circular amendment (id `174686`) vs. its absorbed-from-BGTVT aviation-personnel-circular amendment (id `176739`); `01/2025/TT-BKHCN` — a household-electrical-equipment technical regulation (id `182673`) vs. a radio-frequency-device appendix amendment (id `177030`). Both resolved via the existing `"<citation> (vbpl-<id>)"` disambiguation convention already used for tier-2/tier-5 collisions (§4).
- **One page returned vbpl.vn's generic fallback ("Văn bản pháp luật | CSDL quốc gia về pháp luật") instead of real content** on both the original fetch and a manual retry (`71/2025/TT-BXD`), isolated to 1/3,753 requests — resolved via WebSearch rather than a further retry.

**Fix (catalog-side only):** `normalizeCitation()` in the ad-hoc `build_tier8.js` script hardened progressively — Cyrillic-to-Latin substitution, internal-whitespace stripping, slash/comma-to-hyphen normalization, a `citationFromTitle()` fallback when the field doesn't match the expected `TT-XXX` shape at all, plus (found last, after the rest of tier 8 was already merged into the catalog) a leading-punctuation strip (`Số`/`số` label prefix, leading quote/apostrophe runs) that the original normalizer only did for trailing punctuation. Individual manual overrides for the missing-code, wrong-year, and duplicate-year cases (`CITATION_OVERRIDES`/`CITATION_FIX_BY_ID`/`EXCLUDE_IDS`), and disambiguation suffixes for the two genuine collisions (`DISAMBIGUATE_BY_ID`) — same pattern as §4/§20.

**Not applied to `crawl/`/`DocumentRepository`** — none of tier 8 has been synced to Postgres yet. If/when it is, the same corruption would hit `document.citation_id` the way §20's single bad page would, except at higher volume (dozens of records, not one) — worth revisiting `VbplClientService`'s own extraction or `DocumentRepository.upsertDocument`'s normalization once tier-8 ingestion is actually scheduled, rather than re-deriving this fix from scratch.

**Verification:** confirmed via a mix of raw dual-record comparison (duplicate-page cases) and independent WebSearch (chinhphu.vn, moc.gov.vn, mst.gov.vn, and other ministry sites) for every wrong-year/missing-code/collision case; the Cyrillic/whitespace/leading-punctuation shapes are self-evident from the raw `legislationIdentifier` string itself, no external check needed.

**Follow-up spot-check (2026-08-19), 127-document stratified sample across all 26 issuing bodies:** 124/127 independently confirmed clean (citation, year, issuing body, and title/topic all matched luatvietnam.vn/thuvienphapluat.vn/chinhphu.vn/vanban.chinhphu.vn/congbao.chinhphu.vn/the issuing ministry's own site). 3 minor findings, none affecting the catalog's tracked fields (`citation`/`issuing_body`/`issuing_year`):

- **`45/2025/TT-NHNN`** — the document's own citation/year/body are all correct, but its title (verbatim from vbpl.vn's `name` field, confirmed in the raw scrape, and baked into the page's own URL slug too) misnames the year of the circular it amends: "Thông tư số 18/**2025**/TT-NHNN" should be "18/**2024**/TT-NHNN" per luatvietnam.vn. A vbpl.vn source-text error in referenced-document prose, not in this document's own identity.
- **`01/2024/TT-BTNMT`** — citation/year/body all correct; the title (again verbatim from vbpl.vn) uses the wrong legal term, "đánh giá **tác động** môi trường chiến lược" instead of the correct "đánh giá môi trường chiến lược" (ĐMC — strategic environmental assessment, for quy hoạch/plans) — conflating it with the distinct ĐTM (đánh giá tác động môi trường, used for individual projects). Confirmed correct term via vanban.chinhphu.vn.
- **`04/2026/TT-BDTTG`** — could not be independently confirmed (too recent — dated 2026-07-31, ~3 weeks old at spot-check time — for luatvietnam.vn/thuvienphapluat.vn to have mirrored it yet). Not treated as an error: internally consistent with its own sequence (`01/2026`–`03/2026/TT-BDTTG` all independently confirmed, same issuing body, plausible sequential dates) and its topic matches a confirmed-real sibling instrument from the same ministry (Quyết định 132/QĐ-BDTTG, same "danh sách các dân tộc còn gặp nhiều khó khăn... giai đoạn 2026-2030" subject).

Neither title-text issue was corrected in the catalog — both are vbpl.vn's own served prose (not this project's citation/body/year fields, which the catalog actually tracks), and the catalog's stated purpose is identifying which documents to scrape into the DB, not serving as a verified-correct text corpus.

---

### 22. `legislationPassedBy` is unusable for Thông tư liên tịch (tier 9) — vbpl.vn reports only one of several joint issuers — plus the same citation-corruption shapes as §21, at multi-code scale

|                         |                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved for the offline catalog — ⚠️ not yet audited against the live production corpus (tier 9 has not been synced via `crawl/url`)                                            |
| **Found**         | 2026-08-24, building the offline `docs/legal-document-catalog.json` tier-9 pass (Thông tư liên tịch giữa Chánh án TANDTC, Viện trưởng VKSNDTC, Tổng KTNN, Bộ trưởng/Thủ trưởng cơ quan ngang Bộ, 2020–2026) — same paced raw-HTML JSON-LD scrape as §20/§21 |
| **Docs affected** | All 43 raw records (`legislationPassedBy` unusable for every one, by construction — see below); 3 confirmed duplicate-page pairs; a handful of citation-string corruption cases   |
| **DB impact**     | None yet — tier 9 has not been bulk-synced via `crawl/url`; found entirely in the offline catalog pass                                                                                |

**`legislationPassedBy` names only ONE of a Thông tư liên tịch's several joint issuers, not all of them** — e.g. `02/2020/TTLT-BCA-BQP-BYT-BNG-TANDTC-VKSNDTC` (six joint issuers by its own citation) reports `legislationPassedBy: "Bộ Công an"` alone; `05/2021/TTLT-TANDTC-VKSNDTC-BCA-BQP-BTP` reports `"Bộ Công an"` despite TANDTC being first in its own citation. Every one of tier 9's earlier tiers (5–8) could rely on `legislationPassedBy` (corrected where needed per §5's single-mandated-issuer guard) precisely because those tiers have exactly one legal issuer; tier 9 structurally never does, so this field is not a data-quality bug so much as the wrong field entirely for a joint instrument. **Fix (catalog-side only):** `issuing_body` is instead derived purely from parsing the citation's own `TTLT-<CODE1>-<CODE2>-...` suffix through the same ministry-code map used for tier 8, extended with `TANDTC`→"Chánh án Tòa án nhân dân tối cao", `VKSNDTC`→"Viện trưởng Viện kiểm sát nhân dân tối cao" (both already present from tier 8's own `TANDTC`/`KTNN` entries), and joined in citation order — the same approach already established for tier 3's NQLT multi-party citations, not a new pattern.

**Same citation-corruption shapes as §21, now also affecting multi-code segmentation specifically:**
- Stray internal whitespace inside a multi-code citation (`"TTLT-BCA- TANDTC- VKSNDTC"`, `"TTLT-BCA-BQP -VKSNDTC-TANDTC"`, `"04 /2025/TTLT-..."`) — same trailing/leading-whitespace normalizer from §21 handles it once whitespace is stripped globally.
- **New shape, specific to multi-code citations:** the Bộ Nông nghiệp và Phát triển nông thôn code sometimes appears split across a hyphen or joined with an ampersand — `"BNN-PTNT"` or `"BNN&PTNT"` — instead of the normal single token `"BNNPTNT"`. Since code segments are split on `-`, an un-normalized `"BNN-PTNT"` would parse as two meaningless tokens instead of one recognized code. Fixed with a targeted `BNN[&-]PTNT → BNNPTNT` rewrite before segment-splitting.
- A `"số Số"` doubled-label artifact in the title text (not the citation itself) on 2 pages, e.g. `"Thông tư liên tịch số Số 02/2025/TTLT-..."` — collapsed to a single `"số "` the same way tier 8 handled its own title-label duplication artifacts.
- `"NHNNVN"` used as the Ngân hàng Nhà nước Việt Nam code (instead of tier 8's `"NHNN"`) on `03/2020/TTLT-BCA-BQP-BTP-NHNNVN-VKSNDTC-TANDTC` — not corrected (both spellings are real vbpl.vn usage, per the project's established practice of preserving real ministry-code spelling variants rather than rewriting them — see tier 8's `BGDĐT`/`BGDDT` precedent), just added as a second `CODE_MAP` key alongside `NHNN`.
- **3 confirmed duplicate-page pairs**, each the same real document scraped under two different vbpl.vn ids with an identical citation and identical enactment date, differing only in minor title wording or the presence/absence of the `"số Số"` artifact above: `02/2025/TTLT-BCA-VKSNDTC-TANDTC` (ids `182867`/`175571`, both dated 2025-02-27), `03/2025/TTLT-BCA-VKSNDTC-TANDTC` (ids `182868`/`176653`, both dated 2025-03-01), `04/2025/TTLT-BCA-VKSNDTC-TANDTC` (ids from `thong-tu-lien-tich-04-2025-...` and the `-179024` page, both dated 2025-06-27). Unlike §21's duplicate pairs, none needed an `EXCLUDE_IDS` entry — once whitespace-normalized, both copies' citations were already identical strings, so ordinary first-seen-wins dedup collapsed each pair on its own.

**Verification:** 43 raw records fetched (0 fetch failures), 43/43 mapped to a recognized issuing-body code combination on the first pass (0 unmapped), 40/43 remaining after dedup (the 3 pairs above). Citation-embedded year cross-checked against `issuing_year` for all 40 — 0 mismatches.

### 23. Tier-5 backfill to 2015 found one more wrong-`legislationDate` duplicate page, same shape as §21/§22

|                         |                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved for the offline catalog — unaudited against production (tier 5's 2015–2019 range has not been synced via `crawl/url`) |
| **Found**         | 2026-08-24, extending the offline `docs/legal-document-catalog.json` tier-5 range from 2020–2026 back to 2015–2019 (Nghị định của Chính phủ; the same sweep also confirmed no Nghị quyết của Chính phủ exist on vbpl.vn's Trung ương sitemap for any year 2009–2024 at all — not a bug, see below) |
| **Docs affected** | 1 confirmed (`166/2018/NĐ-CP`)                                                                                                          |
| **DB impact**     | None yet — this range has not been synced by `crawl/`; found only in the offline catalog pass                                          |

**Root cause.** vbpl.vn id `178815` — a duplicate scrape of `166/2018/NĐ-CP` (di tích lịch sử - văn hóa/danh lam thắng cảnh planning-approval procedures) — reports `legislationDate: "2025-06-30"`, ~7 years off from the citation's own embedded year. The sibling record (id `132859`) reports the correct `2018-12-25`, confirmed via WebSearch (thuvienphapluat.vn, congbao.chinhphu.vn, tulieuvankien.dangcongsan.vn all agree on 2018-12-25, effective 2019-02-15) — same pattern as §21's wrong-year duplicate pairs and §22's `04/2025/TTLT-BCA-VKSNDTC-TANDTC` pair, just with a full year+ discrepancy instead of a same-year date-typo.

**Fix:** excluded id `178815` before mapping (same `EXCLUDE_IDS`-by-doc-id pattern as §21), keeping the correct-dated sibling.

**Aside, not a bug — a real content gap confirmed while scoping this extension:** grepping vbpl.vn's Trung ương sitemap directly for `nghi-quyet-*-nq-cp` slugs by year found **zero** for any year 2009–2024 (Nghị quyết của Chính phủ only appears for 1997–2008 and 2025–2026 on the sitemap) — so extending tier 5 further back than 2015 will keep adding Nghị định only, no Nghị quyết, until the range reaches back past 2008.

**Verification:** 720 raw records fetched for 2015–2019 (0 fetch failures), 719 after the exclusion above, 698 after dedup (21 more harmless duplicate-page pairs, all same-date/same-citation, collapsed via ordinary first-seen dedup). Citation-embedded year cross-checked against `issuing_year` for all 698 — 0 mismatches after the fix. 0 collisions against the rest of the catalog.

### 24. Tier-5 backfill to 2010 found a bogus placeholder `legislationDate` (no duplicate page to fall back on this time) — plus a transient vbpl.vn 502 outage mid-fetch

|                         |                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**        | ✅ Resolved for the offline catalog — unaudited against production (tier 5's 2010–2014 range has not been synced via `crawl/url`) |
| **Found**         | 2026-08-25, extending the offline `docs/legal-document-catalog.json` tier-5 range from 2015–2019 back to 2010–2014                    |
| **Docs affected** | 1 confirmed (`92/2012/NĐ-CP`)                                                                                                           |
| **DB impact**     | None yet — this range has not been synced by `crawl/`; found only in the offline catalog pass                                          |

**Root cause.** Unlike every prior wrong-date case in this log (§21, §22, §23), which all had a second, correctly-dated duplicate scrape of the same document to fall back on, `92/2012/NĐ-CP` (vbpl.vn id `27914` — quy định chi tiết và biện pháp thi hành Pháp lệnh tín ngưỡng, tôn giáo) has only ONE scraped record, and its `legislationDate` is `"2001-01-01T00:00:00"` — a suspiciously round placeholder date, not a plausible real scrape artifact (no digit-transposition or off-by-one-day pattern like the others). Confirmed via WebSearch (chinhphu.vn, luatvietnam.vn, congbao.chinhphu.vn all agree) the real enactment date is 2012-11-08, matching the citation's own embedded year.

**Fix:** a `YEAR_FIX_BY_ID` override (keyed by vbpl.vn internal id, same convention as §21's `CITATION_FIX_BY_ID`) corrects `issuing_year` to 2012 for this one record.

**Aside — a transient vbpl.vn outage, not a data-quality issue:** the initial paced fetch hit 5 consecutive failures and safety-aborted at index 115/689 — investigated and found to be a real `502 Bad Gateway` from vbpl.vn itself (confirmed via a direct manual re-fetch), not a block: a retry loop showed 5 more `502`s roughly 20 seconds apart before the site returned `200` again on the 6th attempt (~2 minutes total). Resumed the paced fetch from the failure point once confirmed recovered; all 689 fetched cleanly afterward. Consistent with this project's existing "real outage propagates, doesn't silently look like zero results" pattern (see §10's/`FallbackSearchService`'s note on `BadGatewayException`), just encountered here in the ad-hoc catalog-building script rather than `VbplClientService` itself.

**Verification:** 689 raw records fetched for 2010–2014 (0 failures after the outage-caused retry), 671 after dedup. Citation-embedded year cross-checked against `issuing_year` for all 671 — 0 mismatches after the fix. 0 collisions against the rest of the catalog.

### 25. Tier-8 backfill to 2015 found the same corruption shapes as §21 at a new scale, plus 3 citation-digit-drop mislabels initially mistaken for genuine collisions

|                         |                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved for the offline catalog — unaudited against production (tier 8's 2015–2019 range has not been synced via `crawl/url`) |
| **Found**         | 2026-08-25, extending the offline `docs/legal-document-catalog.json` tier-8 range from 2020–2026 back to 2015–2019 — 3,463 raw candidates, nearly the size of the original 2020–2026 pass (3,753) |
| **Docs affected** | 7 unmapped-code cases, 7 wrong/placeholder-date cases, 3 citation-digit-drop mislabels (see below); 3,463 → 3,428 after all fixes and dedup |
| **DB impact**     | None yet — this range has not been synced by `crawl/`; found only in the offline catalog pass                                          |

**Unmapped citation-code cases (7), all resolved without any new WebSearch-driven ministry additions except one:**
- `25/2016/TT_NHNN` — underscore typo'd for the `TT-` separator; generalized the existing `TT/CODE→TT-CODE` fix to also catch `TT_CODE`.
- `06/2018/TT-BNNPTN` — missing trailing `T` (`BNNPTNT`); confirmed via `legislationPassedBy` ("Bộ Nông nghiệp và Phát triển nông thôn"), fixed with a targeted regex.
- `15/2016/TT-BKHĐT K` → `BKHĐTK` after whitespace-collapse — a stray trailing `K`; confirmed via `legislationPassedBy`, fixed with a targeted regex. Already had a clean sibling copy (id `116335`) so this one collapses into it via ordinary dedup once cleaned.
- **`01/2015/TT-CA` and `01/2016/TT-CA`** — NOT a truncation. Confirmed via WebSearch (thuvienphapluat.vn, vanban.chinhphu.vn, hoatieu.vn) that `TT-CA` is the real, independently-cited citation form vbpl.vn's own Chánh án TANDTC circulars used in 2015–2016, before standardizing to the `TT-TANDTC` form seen in later tiers. Added `CA` as a new `CODE_MAP` key (same target as `TANDTC`), not a citation rewrite.
- `07/2015/TT-BN` — missing trailing `V` (`BNV`); confirmed via `legislationPassedBy` + WebSearch, but this record turned out to be a duplicate of an already-cleanly-cited sibling (id `162663`) with a correct date too — excluded rather than fixed (see below).
- `07/2017/TT-BCT kiên ttcp` — trailing garbage text of unclear origin; confirmed via WebSearch (Bộ Công Thương, cửa khẩu nhập khẩu phân bón) but again a duplicate of an already-clean sibling (id `121994`) — excluded rather than fixed.

**Wrong/placeholder-date cases (7), a mix of two distinct root causes:**
- **A new placeholder-date shape, seemingly specific to Bộ Nội vụ (BNV) records in this batch:** 3 records (`04/2019/TT-BNV`, `09/2019/TT-BNV`, `06/2016/TT-BNV`) all show a suspiciously round `legislationDate` of `2001-04-01`, `2001-03-15`, and `2001-07-25` respectively — three different day/months but all sharing the same bogus year `2001`, with no duplicate page to fall back on for any of them. All three real dates confirmed via WebSearch (thuvienphapluat.vn, moha.gov.vn, luatvietnam.vn): 2019-05-24, 2019-06-14, 2016-11-24. Fixed via `YEAR_FIX_BY_ID`, same mechanism as §24.
- **One record showing today's date at fetch time:** `03/2017/TT-BVHTTDL` (id `127767`) had `legislationDate: "2026-08-25"` — no time component (unlike every other record in the batch), matching the literal date this pass was run. Real date confirmed via WebSearch: 2017-08-15. Fixed via `YEAR_FIX_BY_ID`.
- **3 duplicate-page pairs, same shape as §21/§23/§24** (`38/2018/TT-BGTVT`, `08/2017/TT-BTC`) plus **one new sub-shape**: `56/2017/TT-BYT`'s wrong-dated copy (id `129005`) shows `2018-03-01` — not an arbitrary wrong date, but the circular's own confirmed EFFECTIVE date, apparently scraped into the enactment-date field instead of its actual 2017-12-29 enactment date. All three confirmed via WebSearch; wrong-dated copy excluded, correctly-dated sibling kept.

**3 citation-digit-drop mislabels, initially mistaken for genuine citation collisions:** the original per-citation duplicate-title audit (checking every duplicate-citation group for content differences, same method as §21) surfaced what looked like real collisions — two *completely unrelated* documents sharing one citation, differing dates and totally different titles. Deeper investigation showed each was actually a single missing/wrong digit in the citation of an otherwise-correct scrape, not two real documents:
- **`74/2018/TT-BTC`** (id `128678`, government-debt-accounting topic vs. a Lào/Campuchia student-training-funding topic under the same number) — WebSearch confirmed the training-funding document's real citation is `24/2018/TT-BTC` (a `7`↔`2` first-digit substitution), and a correctly-cited sibling copy (id `128753`) already existed in the batch. Excluded the mislabeled copy.
- **`44/2017/TT-BTC`**'s second copy (id `127547`, a Nghị định-151/2017 public-asset-management guidance, vs. the real `44/2017/TT-BTC`'s resource-tax-pricing topic) — WebSearch confirmed the real citation for the asset-management document is `144/2017/TT-BTC` (a dropped leading `1`), and a correctly-cited sibling (id `128034`) already existed. Excluded the mislabeled copy.

Both cases underscore that a duplicate-citation group with genuinely different content is not automatically a real collision (the established §4/§21 `DISAMBIGUATE_BY_ID` case) — it can also be a single-digit citation corruption on an otherwise-fine scrape that happens to already have a clean sibling elsewhere in the same batch. Confirming whether the "other" citation the mislabel points to already exists in the dataset was the deciding factor each time.

**Verification:** 3,463 raw records fetched (0 fetch failures), 3,456 mapped after all code/exclude fixes (0 unmapped), 3,428 after dedup. Citation-embedded year cross-checked against `issuing_year` for all 3,428 — 0 mismatches. 0 collisions against the rest of the catalog.

**Follow-up spot-check (2026-08-24), all 40 entries (tier 9 is small enough to check exhaustively rather than sample):** 38/40 independently confirmed clean (citation, year, issuing-body-code combination, and topic all matched thuvienphapluat.vn/luatvietnam.vn/congbao.chinhphu.vn/vanban.chinhphu.vn or a relevant ministry site). 2 could not be independently confirmed: `11/2026/TTLT-BCA-TANDTC-VKSNDTC-BQP-BTP` and `02/2026/TTLT-BCA-BQP-BTP-VKSNDTC-TANDTC` — both dated mid-2026 (2026-06-30 and 2026-05-01), too recent for third-party aggregator sites to have mirrored at spot-check time; for the first, bocongan.gov.vn shows an earlier-stage draft-consultation document on the same topic, which is consistent with (not contradictory to) a final joint circular being issued later. Both raw vbpl.vn records are internally well-formed (proper detail-page URL matching the citation, consistent date, `legislationLegalForce: "InForce"`) with no red flags of the kind that identified genuine errors elsewhere in this log (no implausible date, no duplicate-page conflict) — treated the same as tier 8's `04/2026/TT-BDTTG` finding: unconfirmed-but-plausible due to recency, not treated as an error, not removed from the catalog.

---

## Crawler client & backfill tooling bugs — Playwright automation, request/exception handling, ad-hoc scripts

Everything here lives in `VbplClientService` (browser automation, search, tab/attribute extraction) or in one-off backfill scripts written during a pass — not the structural parser, and not a vbpl.vn data problem.

### 3. Attributes-tab content leaked into `fullText`

|                         |                                                                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved — 2026-07-31; the related`original_document_urls` backfill also completed (2026-08-03, see §6)                                 |
| **Found**         | Luật/Bộ luật backfill; recurred in the tier-3 (Pháp lệnh) 100-doc batch                                                                   |
| **Docs affected** | 8 direct; 653 corpus-wide for the related`original_document_urls` extension                                                                  |
| **DB impact**     | `document.rawSource.fullText` was corrupted (an attributes table instead of real body); `document_node` built on top of it was meaningless |

**Root cause:** these 8 documents have no "Nội dung" (full-text) tab on vbpl.vn at all — only a scanned "Văn bản gốc" file. `extractScopeTitleAndFullText()` read whichever tab pane was active, assuming Nội dung was always default-active; for these 8, Thuộc tính (attributes) was, so its table got captured as `fullText`.

**Fix:** the extractor now checks for `data-node-key="toan-van"` before trusting the active pane; absent that, `fullText` is stored as real `null` instead of the wrong pane's text. Repository code updated to treat `fullText === null` as a legitimately empty tree, not a parse failure.

**Extended scope:** since these documents have no digitized text, the scanned PDF behind "Văn bản gốc" became the only usable content — its download URL is now captured for every document (not just these 8) into a new `document.original_document_urls` column, built against a public MoJ-operated MinIO gateway. The corpus-wide backfill for this column hit its own reliability issues (see §6) but is now complete: 653/653 documents populated.

**Example:** `35/2002/QH10` — `fullText` was a 305-char attributes table, now `null`, with `original_document_urls` populated instead.

---

### 6. Tier-3 100-document pass — three pipeline bugs

|                         |                                                                                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved — 2026-07-31; follow-up bugs found 2026-08-03 also resolved                                                                                         |
| **Found**         | First 100 Pháp lệnh (tier 3) documents end to end; follow-ups surfaced re-attempting the §3 corpus-wide backfill                                              |
| **Docs affected** | 2 direct data-loss cases; the internal-id fix alone protected ~7% of the corpus (48/653 docs)                                                                    |
| **DB impact**     | `document_node` silently missing on 2 docs; search results silently truncated; `original_document_urls` silently staying empty on real slug-URL/UUID-id docs |

Four bugs found in `server/src/law-index/crawl/`:

- **`pageSize` silently ignored** — `selectPageSize()` ran before the filtered search submitted, against the page's unfiltered default list. Fixed by reordering the calls.
- **Stuck/broken Playwright page had no recovery path** — one bad navigation degraded every subsequent request sharing the same cached page, surfacing as an escalating failure rate during the §3 corpus-wide backfill. Fixed with `resetPage()`/`withPageRetry()`: a failed navigation resets the browser/page and retries once before throwing.
- **2 documents lost their `document_node` tree** from the above bug mid-sync (`document`/`document_reference` rows persisted, node-build error swallowed). Re-synced (305/404 nodes respectively); a full corpus sweep found no other real-`fullText`-zero-node documents.
- **Re-attempting the §3 backfill hit an escalating (not stable) failure rate, traced to `main.ts` never calling `app.enableShutdownHooks()`** — every server restart orphaned its Chrome process instead of closing it, accumulating to 3.6GB and starving available memory. Fixed by adding the hook and cleaning up the orphans. Two more bugs found investigating this: `extractVbplInternalId` silently returned `null` for most real vbpl.vn URLs (rewritten to take the text after the URL's last `"--"`); and the "Văn bản gốc" tab renders in more than one DOM shape, which the original filename-scraping approach missed entirely for some documents (redesigned to capture the download URL directly off the network response instead).

**Outcome:** the `original_document_urls` backfill this pipeline blocked is now complete — 653/653 documents populated (see §3). Tier-1 (Hiến pháp, 2 docs) and tier-3 (Pháp lệnh, 415 docs) backfills both completed the same investigation window. Tier-5 (Nghị định + Nghị quyết Chính phủ, `còn hiệu lực` scope) completed 2026-08-05: 2,368/2,368 candidates synced, 0 failures — tier 4 (Lệnh, Quyết định của Chủ tịch nước) remains deliberately out of scope per `CLAUDE.md`.

---

### 9. Cross-search citation dedup silently undercounted the tier-3 backfill

|                         |                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**        | ✅ Resolved — 2026-08-03                                                                                                            |
| **Found**         | Investigating an apparent document-count regression after the tier-3 backfill (the regression itself was a red herring — see below) |
| **Docs affected** | 56 (54 Pháp lệnh + 2 Nghị quyết)                                                                                                 |
| **DB impact**     | None — no wrong data was written; these 56 documents were simply never attempted                                                    |

**Root cause:** the tier-3 backfill's candidate-list script merged two separate `documentTypes` search queries and deduplicated the merged list by `citation` — corrupted by the same mojibake bug noted in §4. Many genuinely distinct pre-1976 documents share the literal citation `"Không số"`, and the corrupted string collided across all of them in the dedup step, so only the first-seen survived the merge.

**Fix — methodological, not code:** re-ran candidate search per type (no cross-type merge), diffed each type's results against Postgres independently by `sourceUrl`. Now called out explicitly in `CLAUDE.md`'s law-index scraping runbook: never deduplicate `crawl/search` results by `citation` across multiple queries — dedupe (or diff against Postgres) by `sourceUrl` only.

**Example:** of the 54 recovered Pháp lệnh, 44 were additional `"Không số"` collisions correctly skipped by §4's mechanism; 10 were genuine new rows.

---

### 10. `validityStatus` advanced-dropdown 500s instead of 400ing

|                         |                                                                                                                                        |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ⚠️ Unresolved                                                                                                                        |
| **Found**         | Tier-5 (Nghị định + Nghị quyết Chính phủ) candidate discovery, trying to narrow the search to`còn hiệu lực` documents only |
| **Docs affected** | N/A — a`crawl/search` request bug, not a persistence bug; no `document` row is ever at risk                                       |
| **DB impact**     | None                                                                                                                                   |

**Root cause:** `GET /laws/index/crawl/search?...&validityStatus=Còn hiệu lực` reliably returns a bare `{"statusCode":500,"message":"Internal server error"}`. In `VbplClientService.selectAdvancedDropdown` (`vbpl-client.service.ts:460-477`), the dropdown-opening click sits **outside** the function's own `try/catch` — only the subsequent option-click is guarded, converting a not-found *option* into a clean `BadRequestException`. If the click that opens the dropdown itself throws (e.g. a Playwright timeout/interception on the advanced panel not being fully settled), that raw error propagates uncaught all the way to Nest's default exception filter, which returns a generic 500 for any non-`HttpException` — the same class of bug as §8's `enactedDate` guard.

**Fix — not applied, worked around instead.** For the tier-5 pass, `validityStatus` was avoided entirely: fetched the full unfiltered `documentTypes` result set and filtered client-side on each item's `validityStatus` field using its corrupted-but-deterministic mojibake form (`'CÃ²n hiá»‡u lá»±c'` — see §4's mojibake note; the corruption is a consistent 1:1 transform, so exact-matching the corrupted string is reliable). A real fix would wrap `selectAdvancedDropdown`'s opening click the same way §8 wraps its `NOT NULL` guard — a try/catch around the whole function body, not just the second half — but this hasn't been done since the client-side workaround was sufficient for this pass.

---

## Persistence & infrastructure — repository/schema/migration/concurrency, and undiagnosed ops

Bugs in `DocumentRepository`/`DocumentNodeRepository`, the schema/migrations, or the dev environment itself — not text parsing, and not vbpl.vn's data.

### 4. Citation collision: documents silently overwritten or permanently blocked

|                         |                                                                                                                                                                                                                                                                   |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved — 2026-08-01 (tier 2), 2026-08-03 (tier 1); 70 of 74 confirmed documents are a deliberate won't-fix, noted below                                                                                                                                     |
| **Found**         | Rechecking vbpl.vn Luật/Bộ luật coverage against Postgres; recurred identically on tier 1 (Hiến pháp)                                                                                                                                                        |
| **Docs affected** | 74 — 70 tier 2 (Luật/Bộ luật/Nghị quyết), 4 tier 1 (Hiến pháp)                                                                                                                                                                                            |
| **DB impact**     | A later "Không số" document's sync silently overwrote an earlier one's`document` row (title, dates, `raw_source`, cascaded `document_node` tree); 69 documents were structurally unable to ever be stored |

**Root cause:** `document.citation_id` is `UNIQUE`, and `upsertDocument` looked up "already synced?" purely by citation. Pre-Đổi Mới laws (1946–1997) mostly share the literal citation `"Không số"` ("no number") — dozens of distinct laws collide on it, plus 2 confirmed cases of vbpl.vn reusing a real citation across two different laws issued in the same batch.

**Fix — permanent mechanism in `upsertDocument`:** a re-sync of the same document is now recognized by `rawSource.sourceUrl`, not citation. A genuine collision against a document that is **not** `còn hiệu lực` is skipped, not overwritten (`{ documentId: null, skippedReason }`). A collision against a document that **is** `còn hiệu lực` is disambiguated by appending vbpl.vn's internal id (`"<citation> (vbpl-<id>)"`) and inserted as its own row.

**Won't-fix, 70 of 74 — considered resolved as of this scope, not tracked as open work.** All 70 (66 tier-2 + 4 tier-1) are confirmed `Hết hiệu lực toàn bộ` (fully expired), each superseded by a later law under a different citation. Loosening `citation_id UNIQUE` to reach them would need re-validating every citation-keyed lookup in the repository for content with no bearing on current law — not worth it for a fully enumerated, small, historical-only set (precedent: `server/src/law/` made the same call, commit `d441189`). Revisit only if scope ever grows to historical/repealed-law research.

**The other 4 of 74 were pulled out and fixed individually** rather than folded into the won't-fix set, since excluding live law is a correctness bug, not a scope call: 3 confirmed still `Còn hiệu lực` (in force), plus the original `"Không số"` occupant (`Luật Cải cách ruộng đất`) treated the same way for consistency.

**Example:** `Luật Cải cách ruộng đất` (1953) — renamed `Không số` → `Không số (vbpl-1105)`, resolved. `3-LCT/HĐNN7` (1981) — confirmed expired, won't-fix.

---

### 8. "Văn bản hợp nhất" has no "Ngày ban hành" — upsert threw instead of falling back

|                         |                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved — 2026-08-03                                                                      |
| **Found**         | Tier-1 (Hiến pháp) pass, syncing`52/VBHN-VPQH` (the consolidated current Hiến pháp text) |
| **Docs affected** | 1 confirmed live; generalizable to any "Văn bản hợp nhất" document                         |
| **DB impact**     | None — the throw happened before any write, so the failure was clean, just blocking           |

**Root cause:** a "Văn bản hợp nhất" (consolidated text compiled by an office, not promulgated by a legislative body) has no "Ngày ban hành" row on its attributes tab — only "Ngày ký xác thực" (certification date). `document.enactedDate` is `NOT NULL`, and the repository's guard for a missing date was a plain uncaught `throw`, surfacing as a 500 with no domain-specific message.

**Fix:** `parseAttributes` now falls back to "Ngày ký xác thực" when "Ngày ban hành" is absent — a no-op for every other document type.

**Related, still unresolved (search-only, not a data-correctness issue):** `documentTypes=["Hiến pháp"]` reliably returns `total: 0` despite 6 real matching documents existing (worked around via direct sitemap URLs); `keyword`-based search returns the same fixed result set regardless of keyword content. Neither has been root-caused.

**Example:** `52/VBHN-VPQH` — synced successfully, `enactedDate` populated from "Ngày ký xác thực" (2025-07-21).

---

### 11. Server crashed and self-recovered repeatedly during the tier-5 pass

|                         |                                                                                                                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**        | ⚠️ Unresolved / undiagnosed                                                                                                                                                                                                                    |
| **Found**         | Tier-5 backfill, batches of ~50 documents run back-to-back over roughly 2,000 documents                                                                                                                                                          |
| **Docs affected** | 0 — every occurrence was caught by the batch script (all 50 items in the affected chunk failed with`TypeError: fetch failed`) and fully recovered by retrying the same chunk once the server responded again; no partial writes, no data loss |
| **DB impact**     | None directly — cost was operational (each occurrence paused the batch chain for roughly 30–60 seconds until the server came back)                                                                                                             |

**Symptom:** 6 times across the ~2,000-document tier-5 pass, an entire in-flight batch of 50 `POST /laws/index/crawl/url` calls failed instantly and uniformly with `TypeError: fetch failed` (a client-side connection error, not an HTTP error response) — `curl http://localhost:3000/api` confirmed the port was unreachable (`000`) at the same moment. Within roughly 30 seconds to a couple of minutes, the server was reachable again on its own, under a **new PID** (confirmed via `netstat`), without any restart command issued by this session. Roughly one occurrence per ~300–400 documents processed, though not perfectly regular.

**Investigated and ruled out:** checked for the exact failure mode already documented in §6 (orphaned Playwright/Chromium processes from a missing `enableShutdownHooks()`, causing memory exhaustion) — found none: every `chrome.exe` process running at the time belonged to the machine's own interactive Chrome browser, not a headless Playwright-launched instance, and no non-Chrome-app Chromium process was found at all. `main.ts` already calls `enableShutdownHooks()` (the §6 fix). Free memory was not critically low at the times checked.

**Not diagnosed:** the actual crash cause is unknown. Nothing in this session started or supervised the dev server process directly enough to capture its stdout/stderr at the moment of failure, and the process kept self-recovering before a new capture could be attached. Whatever is restarting it (Nest's own `--watch` file-watcher doesn't restart on an uncaught crash by default, so something else — an external supervisor, a scheduled task, or manual intervention — is more likely) was never identified either.

**Mitigation applied:** none beyond retrying. The batch script already treats a fully-failed chunk as safe to blindly re-run (it only removes rows from its pending-CSV queue after a *successful* `changed`/`skippedReason` response), so no special handling was needed — just checking `curl .../api` before retrying.

**Follow-up, not attempted:** capture `stdout`/`stderr` to a persistent, rotating log file for the dev server (not deleted between passes) so the next occurrence can actually be diagnosed instead of just retried.

**Recurrence, 2026-08-05 (Phase 0 re-scrape, §12).** Happened again during a 20-document `PUT /crawl/batch?force=true` smoke test — new PID confirmed, 6/20 documents had completed before the request died silently. Investigated the same way and got the same answer: 32 `chrome.exe` processes running, but 0 headless — every one is the interactive browser, not an orphaned Playwright instance. Free memory was tight (3.3GB/27.9GB) but not exhausted. Notably this occurrence landed much sooner than the ~300–400-document interval observed during the original tier-5 pass — within the first 6 of a 20-document batch — which doesn't fit a purely load-triggered explanation either. Still unresolved; recovery (retry the un-processed remainder against the new PID) worked cleanly, no data loss.

---

### 13. `sanitizeOrdinalForLtree` silently stripped the Vietnamese letter `đ` — a repository-layer bug, not a parser one

|                         |                                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved — 2026-08-07                                                                                                                                |
| **Found**         | Auditing batch 2 of the §12 backfill — a document still showed duplicate paths after an isolated re-sync, ruling out §12's race-condition explanation |
| **Docs affected** | 7 with real path collisions; 1,436 with a cosmetic precision-only issue (no duplication)                                                                 |
| **DB impact**     | 10 rows across 7 documents shared a path with an unrelated sibling; ~12,400 rows had an imprecise (not wrong) path                                       |

**Root cause:** `sanitizeOrdinalForLtree` stripped every character outside `[A-Za-z0-9_]`, including `đ` — a real, common Vietnamese ordinal letter that `document-node.parser.ts`'s own pattern accepts. This made `"146đ"` sanitize identically to `"146"`, colliding with the real "Điều 146".

**Fix:** transliterate `đ`/`Đ` → `"dd"` before stripping, rather than dropping it (not plain `"d"`, since a real `"d)"` and `"đ)"` are commonly adjacent siblings in the same list). Re-synced the 7 collision documents immediately, then the remaining 1,436 documents via a no-re-scrape-needed script reusing already-stored `fullText` (bare `đ` alone never causes a collision, so this population was never part of §12's original 636).

**Example:** `17/2017/QH14` — 14 duplicate `(path, node_type)` groups → 0.

---

### 14. Missing indexes on `document_node`/`document_reference` FK columns made every `syncNodes()` delete an O(corpus size) operation

|                         |                                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved — 2026-08-07, migration`0007_add_missing_fk_indexes.sql`                                 |
| **Found**         | Running §13's re-sync — a single 1,636-node document's delete step was still running after 3+ minutes |
| **Docs affected** | None directly — performance only                                                                       |
| **DB impact**     | None — additive indexes only                                                                           |

**Root cause:** 5 FK columns (`document_node.document_id`/`parent_id`/`superseded_by_node_id`, `document_reference.source_node_id`/`target_node_id`) had no supporting index. Every `syncNodes()` delete paid for both an unindexed `WHERE` lookup and Postgres's own per-row referential-integrity check — each a full sequential scan of a 507K-row table.

**Fix:** migration `0007` adds plain B-tree indexes on all five columns. Confirmed live: the same 1,636-node document dropped from 3+ minutes to under 9 seconds.

**Aside, still unresolved:** `drizzle-kit generate` is currently unusable for a clean diff due to pre-existing journal/snapshot drift found while adding this migration (this migration was hand-written and applied via `psql` instead) — worth fixing before the next schema change needs a generated migration.

---

## Not yet automated

Every record above was found by ad-hoc SQL spot-checks (comparing `document.rawSource.fullText` length against total `document_node.text_content` length, then manually inspecting outliers) run by hand after each reindex pass — nothing in `server/src/law-index/` detects or records these automatically. For this log to stay current as new documents get synced, that detection needs to become a real step (a coverage-ratio check the sync flow runs and logs, or a periodic query against the corpus) rather than a habit of remembering to check.
