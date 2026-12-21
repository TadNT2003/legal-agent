# law-index: flagged documents log

**Status: manually maintained.** Nothing in `server/src/law-index/` writes to this file (or the CSV below) automatically — see [Not yet automated](#not-yet-automated). Every record here was found by ad-hoc SQL spot-checks after a reindex pass, not by an automated check.

**This file holds only currently outstanding issues.** Once an issue is fully resolved (its own Status line reads `✅ Resolved`, with no unresolved residual/footnote still being tracked), its whole section — narrative and CSV rows both — moves to **[`law-index-resolved-documents.md`](law-index-resolved-documents.md)** (companion CSV: [`law-index-resolved-documents.csv`](law-index-resolved-documents.csv)). Section numbers are permanent IDs assigned once and never reused or renumbered, so a number's home file can change over time but the number itself doesn't — a link like `#12-...` only resolves within whichever file that section currently lives in; links crossing the boundary spell out the other file's name explicitly.

**How the two files (this one + the resolved archive) each split into `.md`/`.csv`:** the `.md` is the issue narrative — what went wrong, root cause, fix, DB impact, open follow-up. The companion `.csv` holds one row per affected document, tagged with the `section` number it belongs to. Append to both (never overwrite) when a future pass finds something new; when a section here later becomes fully resolved, move it (and its CSV rows) to the resolved archive rather than just changing its status symbol in place.

CSV columns: `section` (matches `###` below) · `section_title` · `status` (`Resolved` / `Unresolved` / `Won't fix` / `Info — no action needed`) · `internal_id` (vbpl.vn's own doc id, where relevant) · `citation` (`document.citation_id`) · `title` · `enacted_date` · `validity_status` (standardized to the DB's `validity_status` enum: `con_hieu_luc` / `het_hieu_luc` / `het_hieu_luc_mot_phan` / `chua_co_hieu_luc` / `ngung_hieu_luc`, blank if unknown) · `validity_verified_date` (date the status was last confirmed live against vbpl.vn, blank if not explicitly re-verified) · `nodes_built` (`document_node` row count after the fix, where applicable) · `issue` · `resolution` · `notes` (asides that don't fit `issue`/`resolution`, e.g. a cross-reference to another section).

**Status legend**, used consistently in every table below:

| Symbol | Meaning |
| --- | --- |
| ✅ Resolved — note | Fixed for everything actionable; a specific, bounded remainder is deliberately not pursued further (a won't-fix decision, or a permanent limitation of the current approach) — see the note below the table. Sections at this status live in the resolved archive, not here. |
| ⚠️ Partially resolved | Some real fix has landed, but a defined part of the original scope is still open or unaudited. |
| ⚠️ Unresolved | No fix yet. |
| ⚠️ Unresolved residual / footnote | The section's main shape is fixed, but a specific, still-open remainder is being actively tracked (as opposed to a permanent limitation noted in passing) — that remainder is why the section is still here instead of the resolved archive. |

---

## At a glance

Every issue below falls into one of four categories currently represented here, by where the defect actually lives. (A fifth category, **Parser bugs**, has no fully-outstanding members right now — every parser-bug section that reached `✅ Resolved` moved to the resolved archive; §12 and §17 below started as parser-bug audits but are filed here under their still-open residual instead.)

### Source data quality issues — vbpl.vn's own served/scraped data is wrong, inconsistent, garbled, or mislabeled

Nothing our code chose wrong — the underlying page, DOM, or digitized text itself is incorrect or internally inconsistent. Fixes here are defensive normalization/reclaiming, not new structural understanding.

| # | Issue | Status | Docs | DB impact |
| --- | --- | --- | --- | --- |
| [5](#5-issuing_body-mis-attributed-to-the-drafting-ministry--a-vbplvn-data-quality-issue) | `issuing_body` attributed to the drafting ministry instead of the legally mandated issuer | ⚠️ Partially resolved — 4 tiers unaudited | 5 | `document.issuing_body` legally wrong for the 5 confirmed rows |
| [17](#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket) | Duplicated/re-attached content colliding with real structure — every parser-fixable shape is resolved (moved to the archive as part of §12/§18/§19); this entry tracks only the still-open residual | ⚠️ Unresolved residual | ~8 documents (2 shapes) | Permanent backstop-only; see §17's "what's genuinely still open" |
| [20](#20-a-single-vbplvn-page-serves-wrong-legislationtypelegislationidentifierlegislationpassedby-for-an-unrelated-document) | One vbpl.vn page's own JSON-LD claims to be a Nghị định it isn't — the real document is a different type/issuer entirely | ⚠️ Unresolved — found outside the ingestion pipeline | 1 confirmed | None yet — not synced by `crawl/`; excluded from the ad-hoc tier-5 catalog pass that found it |
| [21](#21-vbplvns-legislationidentifier-field-for-thông-tư-tier-8-carries-several-distinct-corruption-patterns--found-building-the-offline-legal-document-catalog-tier-8-pass) | Tier-8 `legislationIdentifier` corruption: Cyrillic homoglyphs, stray punctuation, missing code segment, wrong-year citations, genuine collisions | ✅ Resolved for the offline catalog — ⚠️ unaudited against production | ~30+ corrupted-field cases, 4 wrong-year duplicate pairs, 2 genuine collisions | None yet — tier 8 not synced by `crawl/`; found and fixed only in the offline catalog pass |
| [22](#22-legislationpassedby-is-unusable-for-thông-tư-liên-tịch-tier-9--vbplvn-reports-only-one-of-several-joint-issuers--plus-the-same-citation-corruption-shapes-as-21-at-multi-code-scale) | `legislationPassedBy` names only one of several joint issuers on a Thông tư liên tịch; same §21 citation-corruption shapes at multi-code scale | ✅ Resolved for the offline catalog — ⚠️ unaudited against production | All 43 raw records (field unusable by construction), 3 duplicate-page pairs | None yet — tier 9 not synced by `crawl/`; found and fixed only in the offline catalog pass |
| [23](#23-tier-5-backfill-to-2015-found-one-more-wrong-legislationdate-duplicate-page-same-shape-as-2122) | One more wrong-`legislationDate` duplicate page (~7 years off), same shape as §21/§22; confirmed Nghị quyết của Chính phủ absent from vbpl.vn's sitemap for 2009–2024 | ✅ Resolved for the offline catalog — ⚠️ unaudited against production | 1 confirmed | None yet — tier 5's 2015–2019 range not synced by `crawl/`; found and fixed only in the offline catalog pass |
| [24](#24-tier-5-backfill-to-2010-found-a-bogus-placeholder-legislationdate-no-duplicate-page-to-fall-back-on-this-time--plus-a-transient-vbplvn-502-outage-mid-fetch) | A bogus placeholder `legislationDate` with no duplicate page to fall back on; plus a transient vbpl.vn 502 outage mid-fetch (recovered, not a block) | ✅ Resolved for the offline catalog — ⚠️ unaudited against production | 1 confirmed | None yet — tier 5's 2010–2014 range not synced by `crawl/`; found and fixed only in the offline catalog pass |
| [25](#25-tier-8-backfill-to-2015-found-the-same-corruption-shapes-as-21-at-a-new-scale-plus-3-citation-digit-drop-mislabels-initially-mistaken-for-genuine-collisions) | Same §21 corruption shapes at 2015–2019 scale, a new BNV placeholder-date pattern, a today's-date artifact, and 3 citation-digit-drop mislabels initially mistaken for genuine collisions | ✅ Resolved for the offline catalog — ⚠️ unaudited against production | 7 unmapped-code cases, 7 wrong/placeholder-date cases, 3 digit-drop mislabels | None yet — tier 8's 2015–2019 range not synced by `crawl/`; found and fixed only in the offline catalog pass |
| [26](#26-tier-6-backfill-to-2010-found-vbplvns-waf-blocking-a-realistic-user-agent-3-corruption-artifacts-duplicated-into-the-title-field-itself-plus-5-issuing_body-mis-attributions) | vbpl.vn's WAF blocks a realistic browser-style User-Agent on document pages (plain `Mozilla/5.0` gets through); 3 citation-corruption cases where the artifact was duplicated into the title text itself, not just the citation field; 4 wrong-date cases; 5 `issuing_body` mis-attributions (see §5) | ✅ Resolved for the offline catalog — ⚠️ unaudited against production | 7 duplicate-page exclusions, 4 wrong-date fixes, 10 citation-format normalizations (5 issuing_body fixes tracked under §5) | None yet — tier 6's 2010–2019 range not synced by `crawl/`; found and fixed only in the offline catalog pass |

### Crawler client & backfill tooling bugs — Playwright automation, request/exception handling, ad-hoc scripts

Bugs in `VbplClientService` (browser automation, search, tab/attribute extraction) or one-off backfill scripts — outside the structural parser, not a source-data problem.

| # | Issue | Status | Docs | DB impact |
| --- | --- | --- | --- | --- |
| [10](#10-validitystatus-advanced-dropdown-500s-instead-of-400ing) | `crawl/search`'s `validityStatus` filter 500s instead of 400ing/succeeding | ⚠️ Unresolved | N/A (search-only) | None — blocks this one filter, worked around client-side |

### Persistence & infrastructure — repository/schema/migration/concurrency, and undiagnosed ops

Bugs in `DocumentRepository`/`DocumentNodeRepository`, the schema/migrations, or the dev environment itself — not text parsing, not vbpl.vn's data.

| # | Issue | Status | Docs | DB impact |
| --- | --- | --- | --- | --- |
| [11](#11-server-crashed-and-self-recovered-repeatedly-during-the-tier-5-pass) | Dev server died mid-batch and self-recovered (new PID) 6 times over ~2,000 docs — cause undiagnosed | ⚠️ Unresolved | 0 (every occurrence recovered cleanly on retry) | None directly; wasted retries, ~30–60s pause each time |
| [12](#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes) | Duplicate `document_node` paths — all three original parsing causes (12a/12b/12c) are resolved (moved to the archive); this entry tracks only the still-open database-race footnote | ⚠️ Unresolved footnote | 3 confirmed | Resolved individually each time by a single non-overlapping re-sync |

### Network / environment reachability — which hosts vbpl.vn's own WAF actually lets through

Not a code bug at all — the crawl pipeline behaves correctly given what the network handed it. Tracked here anyway because it silently changes what a `crawl/citation` cascade run actually exercises, and it's easy to misdiagnose as a code regression if you don't already know a given host is blocked.

| # | Issue | Status | Docs | DB impact |
| --- | --- | --- | --- | --- |
| [27](#27-vbplvn-blocks-outbound-requests-from-some-container-dev-environments-real-playwright-included-while-congbaovanban-stay-reachable) | vbpl.vn's WAF returns 403 to every request from some environments (confirmed on a sandboxed dev container) — not user-agent-based, and not a Playwright-specific quirk | ⚠️ Unresolved / environment-dependent, not fixable from this codebase | 0 rows corrupted — every citation still resolves correctly via the existing congbao→vanban cascade fallback | None — `DocumentSyncCascadeService` already treats a source *throwing* as a fall-through, not a hard failure, so this degrades gracefully by design |

---

## Source data quality issues — vbpl.vn's own served/scraped data is wrong, inconsistent, garbled, or mislabeled

Every section below has a root cause on vbpl.vn's side, not ours — confirmed either by cross-checking against an ordinary browser (ruling out a scraper artifact) or against independent sources. Fixes here are defensive: normalizing, reclaiming, or excluding bad data, not modeling new valid structure.

### 5. `issuing_body` mis-attributed to the drafting ministry — a vbpl.vn data-quality issue

|                         |                                                                                                                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ⚠️ Partially resolved — fixed for the 2 tiers found (2026-07-31); confirmed materializing in tier 6 too (2026-09-04, offline catalog only — see §26); tiers 4, 5, 7 still unaudited                                            |
| **Found**         | Postgres tier audit (Luật/Bộ luật); recurred in the tier-3 (Pháp lệnh) 100-document pass                                                                                 |
| **Docs affected** | 5 confirmed — 3 tier 2, 2 tier 3                                                                                                                                             |
| **DB impact**     | `document.issuing_body` legally impossible for the 5 confirmed rows; the same corruption could be silently sitting in already-indexed tier 4–7 documents today, undetected |

**Root cause — a vbpl.vn data-quality issue, not a scrape bug.** vbpl.vn's own "Cơ quan ban hành" field sometimes reports the drafting/reviewing ministry instead of the body legally empowered to issue the document. Điều 4 of Luật 64/2025/QH15 restricts several tiers to exactly one issuing body regardless of drafter, so the wrong value is structurally detectable by document type — confirmed wrong on tier 2 (`Luật`/`Bộ luật`/`Nghị quyết` → must be Quốc hội) and tier 3 (`Pháp lệnh`/`Nghị quyết` → must be UBTVQH).

**Fix:** `correctQuocHoiIssuingBody` (`vbpl.parser.ts`), called from `parseAttributes`. `Luật`/`Bộ luật`/`Pháp lệnh` are corrected unconditionally (only one legal issuer exists for those types); ambiguous `Nghị quyết` is corrected only when its citation carries the issuing body's own numbering pattern. `computeContentVersion` now hashes `issuingBody` too, so the correction can't be silently swallowed by an otherwise-unchanged re-sync.

**Not yet audited — same single-mandated-issuer shape, may already be silently wrong in the DB:** tier 4 (Lệnh/Quyết định → Chủ tịch nước), tier 5 (Nghị định/Nghị quyết → Chính phủ), tier 7 (Nghị quyết → HĐTP TANDTC). Tiers 8–9 (Thông tư) legitimately vary per issuer, so this guard pattern doesn't directly transfer there.

**Tier 6 confirmed** by the offline-catalog tier-6 backfill to 2010 (§26): 5 of 597 raw records carried `legislationPassedBy.name: "Chính phủ"` instead of the legally correct "Thủ tướng Chính phủ" — corrected unconditionally for the offline catalog (same single-issuer rule as `Luật`/`Bộ luật`/`Pháp lệnh` above), but this only fixes `docs/legal-document-catalog.json`; tier 6 rows already synced to Postgres (if any) haven't been checked.

**Example:** `149/2025/QH15` — corrected "Bộ Tài chính" → "Quốc hội". `11/2016/UBTVQH13` — corrected "Quốc hội" → "Uỷ ban Thường vụ Quốc hội".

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
- **A source-data typo, corrected as text rather than taught to the parser** *(the one source-data-quality item in this section)*: one document closed §12c-style quotes with `''` (two apostrophes) instead of a real closing quote — per explicit direction, corrected via `fullText.replace(/''/g, '"')` alongside the existing NFC-normalization step, not a new quote-glyph case in the parser's matching logic.

**Verification:** 46/46 parser tests pass (progressively added across all passes), 529/529 full suite. Corpus-wide gate held at 0 throughout every re-sync; backstop-suffixed document count: 242 → 180 → 170 → 163 → 146 → 125 across the 6 passes.

**What's genuinely still open, confirmed live 2026-08-11 — two distinct remaining mechanisms, both source data quality, not parser gaps:**

- **Real content duplicated with no recoverable signal at all** — the same ordinal reused a 2nd time for genuinely different content, with no annotation, heading, quote marker, or even a blank line distinguishing the two occurrences. Permanent backstop-only; not expected to ever be fixable by a line-based parser. Confirmed clauses: `117/2020/NĐ-CP` (Chương III, Điều 107, Khoản 3, Điểm b — two consecutive `"b)"` items with the amendment annotation misplaced after both, annotating the following `"c)"` instead); `168/2024/NĐ-CP` (Chương II, Mục 2, Điều 16, Khoản 2, Điểm đ — skips `"d)"`, reuses `"đ)"`; Mục 5, Điều 40, Khoản 3, Điểm c and Điểm đ — a garbled `a) b) c) đ) đ) c)` sequence); `02/2026/NĐ-CP` (Chương II, Điều 9, Khoản 1, Điểm d — reuses `"d)"` for two consecutive items instead of `"d)"` then `"đ)"`); `133/2016/NĐ-CP` (Điều 4, Khoản 2, Điểm a — a "g)" item reused as a second "a)" instead, isolated, not part of the đ/d family below); `63/2015/NĐ-CP` and `11/2026/NQ-CP` (a duplicate `"b)"`/`"a)"` respectively with genuinely different content and no marker at all); `02/2011/QH13` (Điều 31, Khoản 2, Điểm i — a duplicate `"i)"`, the last item in its list, so there's no following letter to confirm a gap); `23/2012/QH13` (a duplicate `"b)"` with `"đ)"` present and correctly placed elsewhere in the same list, so not part of the §18 pair either).
- **A more specific, different cause found the same day: vbpl.vn's own digitized text is missing an Điều/Khoản heading entirely.** `02/2026/NĐ-CP`'s stored `fullText` jumps directly from "Điều 13" to "Điều 15" — Điều 14's real content is present but unlabeled, silently absorbed into Điều 13, and its own Khoản 1/2 collide with Điều 13's real Khoản 1/2 (Chương II, Điều 13, Khoản 1 and Khoản 2). Confirmed against the scanned original document, which does have Điều 14 — this is a vbpl.vn data-quality gap in their own "Nội dung" text, not a DOM-extraction bug, so there's no live-page re-scrape fix available. Architecturally different from every fix above: recovering it would mean synthesizing a node for a heading absent from the source rather than suppressing/reclassifying present content — not attempted, flagged for a scoping decision. **3 more confirmed instances, 2026-08-11** (investigating the ~40-document unclassified backlog below): `181/2026/NĐ-CP` (Điều 30, Khoản 2 heading survives only as a fragment — the leading digit and most of "kiểm soát viên" are gone, left as ". Đối với người đại diện phần vốn nhà nước, kiểm soát vi"); `105/2026/NĐ-CP` (Điều 13, Khoản 4 heading similarly truncated — "quyên và quy trình xem xét tạm dừng đóng kinh phí côn", missing "Thẩm " and its own digit); `16/2011/UBTVQH12` (Điều 18, Khoản 2 heading is missing outright — no fragment survives at all, content jumps straight from Khoản 1 to Khoản 3). All 4 (including `02/2026/NĐ-CP`) share the same architecture: not attempted, same reasoning as above.
- **The ~40-document unclassified backlog from the original 364-document audit ([§12](#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes)) and the §16-adjacent unclassified population — investigated 2026-08-11.** Broke down into 2 new fixable causes (see [§18](law-index-resolved-documents.md#18-vbplvns-digitized-text-sometimes-garbles-the-dđ-ordinal-pair-specifically), [§19](law-index-resolved-documents.md#19-some-older-documents-use-a-hyphen-instead-of-a-period-as-the-khoản-separator)) plus 3 more confirmed instances of the two already-open buckets directly above. Of the 40, 32 are now fully clean; the remaining 8 are accounted for in those two bullets, not a new mystery.

---

### 20. A single vbpl.vn page serves wrong `legislationType`/`legislationIdentifier`/`legislationPassedBy` for an unrelated document

|                         |                                                                                                                                                                                                                                                         |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ⚠️ Unresolved — found outside the ingestion pipeline                                                                                                                                                                                                 |
| **Found**         | 2026-08-18, building the offline `docs/legal-document-catalog.json` tier-5 pass (Nghị định + Nghị quyết của Chính phủ, 2020–2026) — a paced raw-HTML fetch against vbpl.vn detail pages, not the actual `crawl/`/`CrawlService` endpoint |
| **Docs affected** | 1 confirmed                                                                                                                                                                                                                                             |
| **DB impact**     | None yet — this page has not been synced through `POST /crawl/url`; excluded from the catalog pass that found it                                                                                                                                      |

**Root cause.** `https://vbpl.vn/van-ban/chi-tiet/nghi-dinh-so-63-2024-nd-cp-...--177109` (vbpl.vn internal id `177109`) — slug, JSON-LD `name`, `legislationType` ("Nghị định"), and `legislationIdentifier` ("63/2024/NĐ-CP") all consistently claim this page is Nghị định 63/2024/NĐ-CP ("Quy định công tác kiểm tra, kiểm soát và xử lý vi phạm pháp luật trong lĩnh vực giao thông đường sắt của Cảnh sát giao thông"), `legislationPassedBy` "Chính phủ". Independent sources (baochinhphu.vn, congbao.chinhphu.vn, thuvienphapluat.vn) confirm that title/date is actually **Thông tư số 63/2024/TT-BCA** (Bộ Công an), not a Nghị định at all — the real "63/2024/NĐ-CP" is a separate, unrelated document (a liên thông điện tử thủ tục hành chính decree, vbpl.vn id `170853`, confirmed correct). This isn't a citation collision between two real documents sharing a number (the resolved-archive §4 pattern) — id `177109`'s own structured data is internally self-consistent but wrong end-to-end for every field checked, meaning whatever produced this specific vbpl.vn page mislabeled it as a different document's citation/type rather than a scrape/parse-layer error on our side.

**Fix.** None applied to `crawl/` — this page hasn't been ingested. Excluded the one bad record from the tier-5 catalog pass (kept the correct `170853` entry for the real 63/2024/NĐ-CP). If `crawl/url` is ever pointed at this specific URL, `DocumentRepository.upsertDocument` would write a `document` row with a legally wrong citation/type/issuing_body under vbpl.vn's own (bad) source data — no citation-collision guard would catch it, since nothing else in the corpus currently claims id `177109`'s slug.

**Verification:** cross-checked via WebSearch (baochinhphu.vn, congbao.chinhphu.vn, thuvienphapluat.vn all agree on the real Thông tư 63/2024/TT-BCA citation/date/issuer); not yet checked against the live production corpus since this document was never synced.

---

### 21. vbpl.vn's `legislationIdentifier` field for Thông tư (tier 8) carries several distinct corruption patterns — found building the offline legal-document-catalog tier-8 pass

|                         |                                                                                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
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
- **Genuine citation collisions — two distinct real documents legitimately share one citation number**, both independently confirmed via each ministry's own official site, most likely from the 2025 ministry-merger transition (BGTVT absorbed into BXD; UBDT → BDTTG; BKHCN absorbed BTTTT's functions; BTNMT+BNNPTNT → BNNMT): `01/2025/TT-BXD` — BXD's own cost-management-circular amendment (id `174686`) vs. its absorbed-from-BGTVT aviation-personnel-circular amendment (id `176739`); `01/2025/TT-BKHCN` — a household-electrical-equipment technical regulation (id `182673`) vs. a radio-frequency-device appendix amendment (id `177030`). Both resolved via the existing `"<citation> (vbpl-<id>)"` disambiguation convention already used for tier-2/tier-5 collisions (resolved-archive §4).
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

**Follow-up spot-check (2026-08-24), all 40 entries (tier 9 is small enough to check exhaustively rather than sample):** 38/40 independently confirmed clean (citation, year, issuing-body-code combination, and topic all matched thuvienphapluat.vn/luatvietnam.vn/congbao.chinhphu.vn/vanban.chinhphu.vn or a relevant ministry site). 2 could not be independently confirmed: `11/2026/TTLT-BCA-TANDTC-VKSNDTC-BQP-BTP` and `02/2026/TTLT-BCA-BQP-BTP-VKSNDTC-TANDTC` — both dated mid-2026 (2026-06-30 and 2026-05-01), too recent for third-party aggregator sites to have mirrored at spot-check time; for the first, bocongan.gov.vn shows an earlier-stage draft-consultation document on the same topic, which is consistent with (not contradictory to) a final joint circular being issued later. Both raw vbpl.vn records are internally well-formed (proper detail-page URL matching the citation, consistent date, `legislationLegalForce: "InForce"`) with no red flags of the kind that identified genuine errors elsewhere in this log (no implausible date, no duplicate-page conflict) — treated the same as tier 8's `04/2026/TT-BDTTG` finding: unconfirmed-but-plausible due to recency, not treated as an error, not removed from the catalog.

---

### 23. Tier-5 backfill to 2015 found one more wrong-`legislationDate` duplicate page, same shape as §21/§22

|                         |                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved for the offline catalog — ⚠️ unaudited against production (tier 5's 2015–2019 range has not been synced via `crawl/url`) |
| **Found**         | 2026-08-24, extending the offline `docs/legal-document-catalog.json` tier-5 range from 2020–2026 back to 2015–2019 (Nghị định của Chính phủ; the same sweep also confirmed no Nghị quyết của Chính phủ exist on vbpl.vn's Trung ương sitemap for any year 2009–2024 at all — not a bug, see below) |
| **Docs affected** | 1 confirmed (`166/2018/NĐ-CP`)                                                                                                          |
| **DB impact**     | None yet — this range has not been synced by `crawl/`; found only in the offline catalog pass                                          |

**Root cause.** vbpl.vn id `178815` — a duplicate scrape of `166/2018/NĐ-CP` (di tích lịch sử - văn hóa/danh lam thắng cảnh planning-approval procedures) — reports `legislationDate: "2025-06-30"`, ~7 years off from the citation's own embedded year. The sibling record (id `132859`) reports the correct `2018-12-25`, confirmed via WebSearch (thuvienphapluat.vn, congbao.chinhphu.vn, tulieuvankien.dangcongsan.vn all agree on 2018-12-25, effective 2019-02-15) — same pattern as §21's wrong-year duplicate pairs and §22's `04/2025/TTLT-BCA-VKSNDTC-TANDTC` pair, just with a full year+ discrepancy instead of a same-year date-typo.

**Fix:** excluded id `178815` before mapping (same `EXCLUDE_IDS`-by-doc-id pattern as §21), keeping the correct-dated sibling.

**Aside, not a bug — a real content gap confirmed while scoping this extension:** grepping vbpl.vn's Trung ương sitemap directly for `nghi-quyet-*-nq-cp` slugs by year found **zero** for any year 2009–2024 (Nghị quyết của Chính phủ only appears for 1997–2008 and 2025–2026 on the sitemap) — so extending tier 5 further back than 2015 will keep adding Nghị định only, no Nghị quyết, until the range reaches back past 2008.

**Verification:** 720 raw records fetched for 2015–2019 (0 fetch failures), 719 after the exclusion above, 698 after dedup (21 more harmless duplicate-page pairs, all same-date/same-citation, collapsed via ordinary first-seen dedup). Citation-embedded year cross-checked against `issuing_year` for all 698 — 0 mismatches after the fix. 0 collisions against the rest of the catalog.

---

### 24. Tier-5 backfill to 2010 found a bogus placeholder `legislationDate` (no duplicate page to fall back on this time) — plus a transient vbpl.vn 502 outage mid-fetch

|                         |                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**        | ✅ Resolved for the offline catalog — ⚠️ unaudited against production (tier 5's 2010–2014 range has not been synced via `crawl/url`) |
| **Found**         | 2026-08-25, extending the offline `docs/legal-document-catalog.json` tier-5 range from 2015–2019 back to 2010–2014                    |
| **Docs affected** | 1 confirmed (`92/2012/NĐ-CP`)                                                                                                           |
| **DB impact**     | None yet — this range has not been synced by `crawl/`; found only in the offline catalog pass                                          |

**Root cause.** Unlike every prior wrong-date case in this log (§21, §22, §23), which all had a second, correctly-dated duplicate scrape of the same document to fall back on, `92/2012/NĐ-CP` (vbpl.vn id `27914` — quy định chi tiết và biện pháp thi hành Pháp lệnh tín ngưỡng, tôn giáo) has only ONE scraped record, and its `legislationDate` is `"2001-01-01T00:00:00"` — a suspiciously round placeholder date, not a plausible real scrape artifact (no digit-transposition or off-by-one-day pattern like the others). Confirmed via WebSearch (chinhphu.vn, luatvietnam.vn, congbao.chinhphu.vn all agree) the real enactment date is 2012-11-08, matching the citation's own embedded year.

**Fix:** a `YEAR_FIX_BY_ID` override (keyed by vbpl.vn internal id, same convention as §21's `CITATION_FIX_BY_ID`) corrects `issuing_year` to 2012 for this one record.

**Aside — a transient vbpl.vn outage, not a data-quality issue:** the initial paced fetch hit 5 consecutive failures and safety-aborted at index 115/689 — investigated and found to be a real `502 Bad Gateway` from vbpl.vn itself (confirmed via a direct manual re-fetch), not a block: a retry loop showed 5 more `502`s roughly 20 seconds apart before the site returned `200` again on the 6th attempt (~2 minutes total). Resumed the paced fetch from the failure point once confirmed recovered; all 689 fetched cleanly afterward. Consistent with this project's existing "real outage propagates, doesn't silently look like zero results" pattern (see §10's/`FallbackSearchService`'s note on `BadGatewayException`), just encountered here in the ad-hoc catalog-building script rather than `VbplClientService` itself.

**Verification:** 689 raw records fetched for 2010–2014 (0 failures after the outage-caused retry), 671 after dedup. Citation-embedded year cross-checked against `issuing_year` for all 671 — 0 mismatches after the fix. 0 collisions against the rest of the catalog.

---

### 25. Tier-8 backfill to 2015 found the same corruption shapes as §21 at a new scale, plus 3 citation-digit-drop mislabels initially mistaken for genuine collisions

|                         |                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved for the offline catalog — ⚠️ unaudited against production (tier 8's 2015–2019 range has not been synced via `crawl/url`) |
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

---

### 26. Tier-6 backfill to 2010 found vbpl.vn's WAF blocking a realistic User-Agent, 3 corruption artifacts duplicated into the title field itself, plus 5 `issuing_body` mis-attributions

|                         |                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved for the offline catalog — ⚠️ unaudited against production (tier 6's 2010–2019 range has not been synced via `crawl/url`) |
| **Found**         | 2026-09-04, extending the offline `docs/legal-document-catalog.json` tier-6 range from 2020–2026 back to 2010–2019 — 597 raw candidates (Quyết định của Thủ tướng Chính phủ, identified by sitemap slugs matching `/van-ban/chi-tiet/quyet-dinh-so-<num>-<year>-qd-ttg-`, not a bare `qd-ttg` substring match — that also matches hundreds of *other* documents whose title merely cites a QĐ-TTg, e.g. a Thông tư or a văn bản hợp nhất) |
| **Docs affected** | 7 duplicate-page exclusions, 4 wrong-date fixes, 10 citation-format normalizations; 5 `issuing_body` mis-attributions tracked under §5; 597 → 590 after all fixes and dedup |
| **DB impact**     | None yet — this range has not been synced by `crawl/`; found only in the offline catalog pass |

**A new tooling issue, not a source-data one: vbpl.vn's WAF blocks a realistic browser-style `User-Agent` on document detail pages.** The first fetch attempt (597 requests, a full Chrome-style UA string) got HTTP 403 on every single request — 0 successes. Re-running with a bare `User-Agent: Mozilla/5.0` (no other headers) succeeded on all 597. Confirmed via a paired `curl` test on the same URL: `-A "Mozilla/5.0"` alone → 200, `-A "<full Chrome UA>" -H "Accept: text/html"` → 403. The underlying rule is unconfirmed (fingerprint on the specific "realistic modern browser" UA/header combination, or on the `Accept` header specifically) but the practical fix is simple: keep the raw-HTTP catalog-building fetches on a minimal, deliberately non-browser-like UA. Doesn't affect `VbplClientService` itself (already goes through a real Playwright browser, not a bare `fetch`).

**3 duplicate-page cases where the corruption artifact was duplicated into the scraped title text itself, not just the citation field** — a variant of the §21 stray-punctuation shape not seen before:
- `01/2012/QĐ-TTg` (id `27953`, clean) vs. id `134482`, whose citation read `"01/2012/QĐ- TTg"` (stray space after the hyphen) — and its `title` read "...số 01/2012/QĐ- TTg..." with the same stray space baked into the title text, not just the structured citation field. Same enactment date on both. Excluded id `134482`.
- `30/2019/QĐ-TTg` (id `139086`, clean, title starts "Ban hành Quy chế...") vs. id `139253`, whose citation read `"30/2019/QĐ-TTg."` (trailing period) and whose title both dropped the "Ban hành" lead-in and carried the same trailing period. Same enactment date. Excluded id `139253`.
- `23/2019/QĐ-TTg` (id `136303`, clean) vs. id `181652`, whose citation read `"'23/2019/QĐ-TTg"` (stray leading apostrophe) with the identical apostrophe duplicated into the title. Same enactment date. Excluded id `181652`.

Each case only surfaced *after* citation normalization (trim/collapse whitespace, strip stray leading/trailing punctuation, normalize `QĐ-TTG`→`QĐ-TTg` casing) — before normalization the corrupted and clean citations looked like two different citation strings, not a duplicate-citation group, so a naive raw-string dedup would have kept both.

**Plus one ordinary duplicate-page pair with a wrong date, same shape as §21/§23/§25:** `10/2017/QĐ-TTg` had 4 raw pages — 3 dated `2017-04-03`, 1 (id `121366`) dated `2017-04-04`. WebSearch (travinh.gov.vn, thuvienphapluat.vn, tulieuvankien.dangcongsan.vn) confirmed the real enactment date is 2017-04-03. Excluded id `121366` plus 2 of the 3 correctly-dated copies (kept id `121364`). Also `45/2012/QĐ-TTg` — 2 identical pages, same date; kept id `30366`, excluded `30371`.

**4 wrong-`legislationDate` cases, all confirmed via WebSearch (no duplicate page to fall back on for any of them) — same "wrong/placeholder date" shape as §23–§25:**
- `01/2014/QĐ-TTg` (id `32939`) — scraped `2013`, real date 2014-01-01 (thuvienphapluat.vn, luatvietnam.vn, moj.gov.vn). Fixed via `YEAR_FIX_BY_ID`.
- `09/2015/QĐ-TTg` (id `113113`) — scraped `2001-06-21`, a bogus placeholder date on the same yellow year 2001 bucket noted in earlier passes; real date 2015-03-25 (moha.gov.vn, caselaw.vn). Fixed via `YEAR_FIX_BY_ID`.
- `41/2017/QĐ-TTg` (id `124943`) — scraped `2015`, real date 2017-09-15 (evn.com.vn, lawnet.vn). Fixed via `YEAR_FIX_BY_ID`.
- `50/2017/QĐ-TTg` (id `136456`) — scraped `2016`, real date 2017-12-31 (thuvienphapluat.vn, caa.gov.vn). Fixed via `YEAR_FIX_BY_ID`.

**10 citation-format normalizations, all cosmetic (no ambiguity, no WebSearch needed):** 6 cases of all-caps `QĐ-TTG` suffix normalized to `QĐ-TTg`; 1 stray space before the slash (`"01 /2017/QĐ-TTg"`); 1 stray space inside the suffix (`"01/2012/QĐ- TTg"`, one of the two copies in the duplicate-page case above); 1 trailing period; 1 leading apostrophe (the other two duplicate-page cases above). No Cyrillic-homoglyph corruption found anywhere in this batch (unlike §21/§22's tier-8/9 findings) — plausible given tier 6's citation suffix is fixed to a single code (`TTg`), unlike tier 8/9's many ministry codes.

**5 `issuing_body` mis-attributions** — tracked under §5 rather than duplicated here in full, since it's the same single-mandated-issuer shape, not a new one; see §5's tier-6 update.

**Verification:** 597 raw records fetched (0 fetch failures after the UA fix), 590 after all fixes, exclusions, and dedup. Citation-embedded year cross-checked against `issuing_year` for all 590 — 0 mismatches. 0 collisions against the rest of the catalog (11,019 pre-existing records).

---

## Crawler client & backfill tooling bugs — Playwright automation, request/exception handling, ad-hoc scripts

Bugs in `VbplClientService` (browser automation, search, tab/attribute extraction) or one-off backfill scripts — outside the structural parser, not a source-data problem.

### 10. `validityStatus` advanced-dropdown 500s instead of 400ing

|                         |                                                                                                                                        |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ⚠️ Unresolved                                                                                                                        |
| **Found**         | Tier-5 (Nghị định + Nghị quyết Chính phủ) candidate discovery, trying to narrow the search to `còn hiệu lực` documents only |
| **Docs affected** | N/A — a `crawl/search` request bug, not a persistence bug; no `document` row is ever at risk                                       |
| **DB impact**     | None                                                                                                                                   |

**Root cause:** `GET /laws/index/crawl/search?...&validityStatus=Còn hiệu lực` reliably returns a bare `{"statusCode":500,"message":"Internal server error"}`. In `VbplClientService.selectAdvancedDropdown` (`vbpl-client.service.ts:460-477`), the dropdown-opening click sits **outside** the function's own `try/catch` — only the subsequent option-click is guarded, converting a not-found *option* into a clean `BadRequestException`. If the click that opens the dropdown itself throws (e.g. a Playwright timeout/interception on the advanced panel not being fully settled), that raw error propagates uncaught all the way to Nest's default exception filter, which returns a generic 500 for any non-`HttpException` — the same class of bug as the resolved-archive §8's `enactedDate` guard.

**Fix — not applied, worked around instead.** For the tier-5 pass, `validityStatus` was avoided entirely: fetched the full unfiltered `documentTypes` result set and filtered client-side on each item's `validityStatus` field using its corrupted-but-deterministic mojibake form (`'CÃ²n hiá»‡u lá»±c'` — see the resolved-archive §4's mojibake note; the corruption is a consistent 1:1 transform, so exact-matching the corrupted string is reliable). A real fix would wrap `selectAdvancedDropdown`'s opening click the same way §8 wraps its `NOT NULL` guard — a try/catch around the whole function body, not just the second half — but this hasn't been done since the client-side workaround was sufficient for this pass.

---

## Persistence & infrastructure — repository/schema/migration/concurrency, and undiagnosed ops

Bugs in `DocumentRepository`/`DocumentNodeRepository`, the schema/migrations, or the dev environment itself — not text parsing, not vbpl.vn's data.

### 11. Server crashed and self-recovered repeatedly during the tier-5 pass

|                         |                                                                                                                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**        | ⚠️ Unresolved / undiagnosed                                                                                                                                                                                                                    |
| **Found**         | Tier-5 backfill, batches of ~50 documents run back-to-back over roughly 2,000 documents                                                                                                                                                          |
| **Docs affected** | 0 — every occurrence was caught by the batch script (all 50 items in the affected chunk failed with `TypeError: fetch failed`) and fully recovered by retrying the same chunk once the server responded again; no partial writes, no data loss |
| **DB impact**     | None directly — cost was operational (each occurrence paused the batch chain for roughly 30–60 seconds until the server came back)                                                                                                             |

**Symptom:** 6 times across the ~2,000-document tier-5 pass, an entire in-flight batch of 50 `POST /laws/index/crawl/url` calls failed instantly and uniformly with `TypeError: fetch failed` (a client-side connection error, not an HTTP error response) — `curl http://localhost:3000/api` confirmed the port was unreachable (`000`) at the same moment. Within roughly 30 seconds to a couple of minutes, the server was reachable again on its own, under a **new PID** (confirmed via `netstat`), without any restart command issued by this session. Roughly one occurrence per ~300–400 documents processed, though not perfectly regular.

**Investigated and ruled out:** checked for the exact failure mode already documented in the resolved-archive's §6 (orphaned Playwright/Chromium processes from a missing `enableShutdownHooks()`, causing memory exhaustion) — found none: every `chrome.exe` process running at the time belonged to the machine's own interactive Chrome browser, not a headless Playwright-launched instance, and no non-Chrome-app Chromium process was found at all. `main.ts` already calls `enableShutdownHooks()` (§6's fix). Free memory was not critically low at the times checked.

**Not diagnosed:** the actual crash cause is unknown. Nothing in this session started or supervised the dev server process directly enough to capture its stdout/stderr at the moment of failure, and the process kept self-recovering before a new capture could be attached. Whatever is restarting it (Nest's own `--watch` file-watcher doesn't restart on an uncaught crash by default, so something else — an external supervisor, a scheduled task, or manual intervention — is more likely) was never identified either.

**Mitigation applied:** none beyond retrying. The batch script already treats a fully-failed chunk as safe to blindly re-run (it only removes rows from its pending-CSV queue after a *successful* `changed`/`skippedReason` response), so no special handling was needed — just checking `curl .../api` before retrying.

**Follow-up, not attempted:** capture `stdout`/`stderr` to a persistent, rotating log file for the dev server (not deleted between passes) so the next occurrence can actually be diagnosed instead of just retried.

**Recurrence, 2026-08-05 (Phase 0 re-scrape, §12).** Happened again during a 20-document `PUT /crawl/batch?force=true` smoke test — new PID confirmed, 6/20 documents had completed before the request died silently. Investigated the same way and got the same answer: 32 `chrome.exe` processes running, but 0 headless — every one is the interactive browser, not an orphaned Playwright instance. Free memory was tight (3.3GB/27.9GB) but not exhausted. Notably this occurrence landed much sooner than the ~300–400-document interval observed during the original tier-5 pass — within the first 6 of a 20-document batch — which doesn't fit a purely load-triggered explanation either. Still unresolved; recovery (retry the un-processed remainder against the new PID) worked cleanly, no data loss.

---

### 12. Duplicate `document_node` paths — Phase 0 of the OpenSearch projector plan, three distinct causes

|                         |                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ⚠️ Unresolved footnote — all three original parsing causes (12a/12b/12c) were fixed 2026-08-08 and that content now lives in the resolved archive; this entry exists only to track the still-open database-race issue below |
| **Found**         | 2026-08-05, auditing `document_node` for `(document_id, path)` uniqueness ahead of the OpenSearch projector — [`../plan/opensearch-projector-plan.md`](../plan/opensearch-projector-plan.md) Phase 0                                                                                                                                                         |
| **Docs affected** | 3 confirmed (the database-race issue; the original 636-of-3,338 parsing-cause count is now archived, see the resolved doc)                                                                                                                                                      |
| **DB impact**     | Resolved individually each time by a single non-overlapping re-sync                                                                                                                                                      |

**The three original parsing causes (12a — repeated-header annexes, 12b — table-data-as-Khoản misreads, 12c — quoted-replacement-text renumbering) are resolved, and their full narrative — plus the `dedupeOrdinal` backstop mechanism they all built on — now lives in [`law-index-resolved-documents.md`](law-index-resolved-documents.md), not here.** That audit's spinoff sections are archived there too: a repository-layer `đ`-stripping bug ([§13](law-index-resolved-documents.md#13-sanitizeordinalforltree-silently-stripped-the-vietnamese-letter-đ--a-repository-layer-bug-not-a-parser-one)), a missing-FK-index performance bug ([§14](law-index-resolved-documents.md#14-missing-indexes-on-document_nodedocument_reference-fk-columns-made-every-syncnodes-delete-an-ocorpus-size-operation)), vbpl.vn's own amendment-annotation DOM duplication ([§15](law-index-resolved-documents.md#15-vbplvns-điều-khoản-được-sửa-đổi-bổ-sung-amendment-annotation-rendering-duplicates-and-reorders-khoản-content--a-5th-distinct-cause-of-the-12-symptom-found-via-the-opensearch-projector)), and an NFD/NFC Unicode mismatch ([§16](law-index-resolved-documents.md#16-some-documents-scraped-text-is-unicode-nfd-instead-of-nfc-silently-breaking-every-diacritic-pattern-match)). 12c's own further extension ([§7](law-index-resolved-documents.md#7-quoted-multi-khoản-replacement-text-mis-nested), quoted multi-Khoản replacement text) is archived there as well. The one spinoff that stayed here is the parser-fixable "nested-list-restart" bucket, [§17](#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket) — it still carries its own open residual.

**Still open — a database-layer race, not a parser bug:** `syncNodes()` does a plain `delete` followed by a recursive `insert` with no transaction wrapping the two and no lock against a second concurrent call for the same `documentId`. Confirmed live 3 times during the original Phase 0 backfill (`104/2026/NĐ-CP`, `31/2008/NQ-CP`, `29/NQ-CP` — each resolved individually by a single non-overlapping re-sync). No server-side fix applied — avoid overlapping `force=true` retries for the same document until this is closed with a lock or `ON CONFLICT`-safe upsert.

---

### 28. Stage C silently dropped every unresolved reference after the first from the same node and type

|                         |                                                                                                                                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ⚠️ Partially resolved — code fixed 2026-12-11; rows already lost are only recovered once Stage C is re-run on existing documents (not done yet)                                                         |
| **Found**         | 2026-12-11, reading `insertLlmReference`'s dedup key while building Stage D1 ([`../plan/stage-d-implementation-plan.md`](../plan/stage-d-implementation-plan.md)); reproduced with a SQLite probe              |
| **Docs affected** | Unknown — the lost rows were never written, so they can't be counted from the database. Potentially any `index_scope = 'full'` document whose "Căn cứ" preamble or a single Điều names 2+ documents not yet in the corpus |
| **DB impact**     | `document_reference` under-counts dangling references, so the 3,017-row dangling baseline from the 2026-09-22 integration evaluation is low, and Stage D can never heal rows that don't exist        |

**Symptom:** a `can_cu` node reading "Căn cứ Luật A …; Căn cứ Luật B …", with neither A nor B scraped yet, produced one `has_basis` row (for A), not two. Same for any Điều that cites, amends or repeals several not-yet-scraped documents with one reference type.

**Root cause:** `DocumentRepository.insertLlmReference` dedups on source document + source node + `target_document_id` + `target_node_id` + reference type + change type. While a target is unresolved, both target columns are null, so the key no longer said *which* target the row was about: the second unresolved reference from the same node and type matched the first and was skipped as a "duplicate". `target_citation` — written precisely so Stage D can heal these rows — wasn't part of the key. Resolved references were unaffected (their `target_document_id` differs).

**Fix:** `buildLlmReferenceDedupWhere` (now shared by Stage C's insert and Stage D1's heal) identifies the target by `target_document_id` once resolved and by `target_citation` while unresolved. The citation is deliberately not part of the key once resolved (one target reached once by citation and once by title is one reference). Regression tests: `document.repository.integration.spec.ts` → `insertLlmReference` → "keeps dangling references to DIFFERENT target citations from the same node apart", plus two tests pinning the resolved-target and title-only behavior.

**Known remainder (not fixable without a schema change):** title-only unresolved references (no `target_document_id`, no `target_citation`) still collapse per node and type. No stable target identity is stored for them; `raw_citation_text` can't serve, because it varies between LLM runs and Stage C re-runs on unchanged documents (where `syncNodes` keeps the tree and still reports `synced`) depend on this key to stay idempotent.

**Recovery, not yet run:** re-run Stage C on existing `index_scope = 'full'` documents with `POST /sync/refs/extract-llm` (one LLM pass per document). Under the new key, existing rows dedup against themselves and only the missing ones get inserted. **Don't use `POST /sync/nodes/rebuild` for this:** it mints new node UUIDs, and `target_node_id`'s `ON DELETE SET NULL` would turn every inbound node-level reference from *other* documents dangling. Residual risk: if the LLM spells a citation differently on the re-run, that reference gets a second dangling row.

**Measured 2026-12-11, and larger than expected:** re-running Stage C on chunk 1's 10 `full` documents (test stack, one pass already done with the same dedup key) added **91 rows to 179 (+51%)**.
- 32 new rows repeat an existing row's `raw_citation_text` from the same document with a different key:
  - 21: `reference_type` flipped between runs (`cites`/`implements`/`guides`/`has_basis` swaps)
  - 7: target resolved differently
  - 4: different source node
  - These are semantic duplicates: one reference, classified two ways.
- The other 59 were never extracted in the first pass.

An additive re-run therefore mostly accumulates run-to-run LLM variance on top of recovering lost rows. Prefer delete-then-re-extract, the approach Stage D2 already plans, when a clean single pass matters. Run the recovery **before** taking the Stage D1 baseline, so that baseline counts the full backlog. Candidate documents:

```sql
SELECT id, citation_id FROM document WHERE index_scope = 'full' ORDER BY citation_id;
```

### 29. Stage C rejected salvageable LLM responses and let malformed candidates reach the INSERT

|                         |                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved 2026-12-11 (code); no backfill needed beyond §28's Stage C re-run                                                                                                     |
| **Found**         | 2026-12-11, chunk 1 (citations 0–19) of the 200-citation reload on the `test-legal-agent` stack (`../monitoring/stage-abc-eval-candidates-200.json`)                          |
| **Docs affected** | Chunk 1: 10 `full` documents → 16 parse-error retries, 1 Điều unit lost after all 3 attempts, 1 candidate lost at INSERT                                                             |
| **DB impact**     | Missing `document_reference` rows only (nothing wrong written); extra LLM calls per retry                                                                                           |

**Symptom:** two kinds of `BifrostReferenceExtractorService` warnings: `Unexpected token '`', "```json …` (9 of 16) and `Unexpected non-whitespace character after JSON at position N (line M column 1)` (7 of 16). Separately, one `Failed to persist a reference candidate … Failed query: insert into "document_reference"`; the Postgres log has the real cause, `null value in column "reference_type" … violates not-null constraint`.

**Root cause:** `parseLlmResponse` stripped a code fence only when it wrapped the *entire* response. A fence followed by a remark, an unclosed fence, a stray closing fence, or a second array on the following lines therefore failed `JSON.parse` even though a complete array was in there. The response was retried with a format reminder, and a unit was lost if all 3 attempts did that. The parser also validated nothing per candidate (by design, per the old doc comment), so a candidate with no `referenceType` was handed to `insertLlmReference` and failed the NOT NULL constraint.

**Fix:** `reference-extraction.parser.ts`:
- The plain parse is still tried first.
- If it fails, every balanced top-level JSON array is pulled out of the surrounding text (string-aware) and concatenated. `LlmResponseParseError` is thrown only when none can be recovered.
- Each item is then validated. Dropped, and logged by the extractor without a retry: a non-object, an unknown or missing `referenceType` (including `defines_term`), a blank `rawText`, or an unknown `changeType`. Wrongly-typed optional fields become `null`, including `confidence`, which is now `number | null`; the column was already nullable.

Regression tests: `reference-extraction.parser.spec.ts` (salvage cases and per-candidate validation) and `bifrost-reference-extractor.service.spec.ts` → "drops a malformed candidate without retrying".

**Follow-up 2026-12-12 — numeric locator ordinals.** On the 10-citation congbao re-run with the local `qwen4-35b-a3b-compact` model, 3 candidates failed at INSERT with `ordinal.replace is not a function`. The model wrote `{"khoan": 2}` instead of `{"khoan": "2"}`, and the parser cast `sourceLocator`/`targetNodeLocator` through unchecked, so the number reached `sanitizeOrdinalForLtree`. Each locator ordinal is now coerced: a non-negative integer becomes its string, a non-blank string is trimmed, anything else is `null`. A `sourceLocator` without a `khoan`, or a `targetNodeLocator` with no ordinal at all, becomes `null`. Regression tests: `reference-extraction.parser.spec.ts` → "coerces numeric locator ordinals…", "drops locators that carry no usable ordinal".

### 30. congbao.chinhphu.vn discovery resolves nothing: listing parser broken by a site redesign, and a too-narrow search window

|                         |                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ⚠️ Partially resolved — code fixed 2026-12-12; the 200-citation sample has not been re-run through the pipeline with it yet                                                        |
| **Found**         | 2026-12-12, writing [`../report/2026-12-12-stage-abcd-reload-evaluation.md`](../report/2026-12-12-stage-abcd-reload-evaluation.md) §6: all 181 synced documents came from vanban.chinhphu.vn |
| **Docs affected** | Every citation since the site redesign (date unknown): 200/200 of the 2026-12-11 reload fell through congbao                                                                          |
| **DB impact**     | Nothing wrong written. Every document goes through vanban.chinhphu.vn + Stage B OCR instead of congbao's deterministic text, so more `metadata_only` (seal rejections, `.doc`/`.rtf`) and more "not found" for UBTVQH instruments |

**Symptom:** `stage-a-events.jsonl` has `congbao.chinhphu.vn did not find "…" — falling through to the next source` for every citation, while `https://congbao.chinhphu.vn/` answers HTTP 200 from both the host and the server container.

**Root cause, two independent defects:**
1. `parseCongbaoListingPage` (`crawl/congbao-listing.parser.ts`) takes each item from a `[data-url]` element and expects that element's own text to contain `Ký hiệu:` and `Ban hành:`. The current listing HTML wraps each item in `div.item--vb` (with `data-id`). `data-url` now sits only on the item's share/copy-link buttons, whose text is "Chia sẻ văn bản" / "Copy link chi tiết", so every page parses to 0 items. `CongbaoDiscoveryService.resolveWithinCategory` then returns `null` after page 1. Verified on `nghi-dinh-l1`: 277 pages, 10 items each, 0 parsed.
2. Even with items parsed, `resolveWithinCategory`'s binary search stops at the first probed page whose first item has the target **year**, then scans only `LINEAR_SCAN_WINDOW = 2` pages either side. At 10 items per page a year of Nghị định spans ~40 pages. With a patched parser in a probe, 6/6 sampled NĐ-CP/QĐ-TTg citations still missed, including 429/2026/NĐ-CP on page 1; only a Luật (small category) was found. `../proposal/congbao-source-evaluation.md` designed the search on the full issue date, which the implementation doesn't have.

**Fix (2026-12-12):**
- `congbao-listing.parser.ts` reads `.item--vb` containers, keeping the old `[data-url]` layout as a fallback.
- `CongbaoDiscoveryService` binary-searches on the target's (year, number) among listing items with the same citation suffix, falling back to issue-date years. A page with no comparable item probes up to 4 neighbours. Pages are cached per lookup.
- Three more congbao spellings found while live-testing the fix are now matched:
  - numbers without a leading zero (`4/2023/NĐ-CP` for `04/2023/NĐ-CP`);
  - Pháp lệnh without `PL-` (`15/2011/UBTVQH12`);
  - regulatory NQ UBTVQH listed year-less (`653/NQ-UBTVQH14` for `653/2019/UBTVQH14`), keyed by issue year.
- Bare `{n}/{year}/UBTVQH{term}` citations now try `phap-lenh-l14`, then `nghi-quyet-l6`, instead of being unrecognized.
- Regression tests: `congbao-listing.parser.spec.ts` (current layout, from a live item), `congbao-discovery.service.spec.ts` (page-1 target in a 40-page year, mixed-issuer category, congbao spellings, NQ-UBTVQH), `congbao-citation-type.util.spec.ts`. Verified that 4 of the new discovery tests fail on the old code.

**Live check, 39 citations from the 200 sample**, run against congbao.chinhphu.vn with the compiled service:
- 19/20 previously-synced citations resolve.
- 12/19 previously not-found citations now resolve.
- Cost: 9.7 GETs per lookup on average, 19 at most.

The 8 still unresolved look genuinely absent from congbao:
- 2001/2010 citations, which predate congbao's archive (it starts around late 2010);
- 16/2021/QĐ-TTg: neighbours 15 and 17 are listed, 16 isn't;
- 75/2019/QH14: neither its Luật nor its Nghị quyết neighbourhood lists it;
- 04/2023/UBTVQH and 120/2026/UBTVQH15.

**Two more defects behind discovery, found by running `CongbaoClientService` against live detail pages once discovery worked again (both fixed 2026-12-12):**
- **Wrong document's text (data-integrity bug).** The detail page now JS-loads a list of other documents (`.item-newspaper`), each with its own `a[data-file]` download links: 42 links on a typical page against the document's own 2. `extractCongbaoPageData` took every `a[data-file]` on the page, so `downloadAndExtractText` downloaded ANOTHER document's file. Both 172/2025/NĐ-CP and 19/2011/NĐ-CP came back with the full text of 120/2026/VBHN-NĐ-NHNN under the correct title and attributes. Had the sample been re-run before this fix, wrong text would have been written under correct citations. Fix: links are taken from `.box-section--main .box-option-right` (the document's own option bar). Without that bar, every `a[data-file]` outside `.item-newspaper`/`.item--vb` is used. Verified live: 172/2025, 19/2011, 125/2025/QH15 and 429/2026 each extract their own text. No unit test: it runs inside `page.evaluate`, which the spec doesn't exercise.
- **Running header leaking from 2010–2011 PDFs.** `CONGBAO_PDF_RUNNING_HEADER` only knew `…/Ngày 30-6-2014`. The 2011 archive writes `CÔNG BÁO/Số 171 + 172 ngày 05-4-2011` (space, lower-case), and 27 such lines leaked into 19/2011/NĐ-CP's text. The regex now accepts both. Regression tests in `congbao-client.service.spec.ts` → `stripRunningHeader`. Verified live: 0 header lines left in 19/2011/NĐ-CP and 79/2010/QĐ-TTg; 2013/2016/2025 PDFs were already clean.

**Still to do:** re-run the 200-citation sample to measure congbao's contribution end to end.

**Also note when probing by hand from Git Bash:** pass citations through a file, not argv. "NĐ" in argv is mangled (see CLAUDE.md) and makes every NĐ-CP citation look not-found, which nearly masked defect 2 during diagnosis.

### 31. Hard-wrapped PDF text turns inline "Điều N …" cross-references into headings and truncates the node tree

|                         |                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved 2026-12-12 (code); affected test-stack documents rebuilt with `POST /sync/nodes/rebuild`                                                                                 |
| **Found**         | 2026-12-12, the 10-citation congbao re-run after §30's fix: 70/2015/NĐ-CP came back with 3 `dieu` nodes for a 28-Điều text                                                             |
| **Docs affected** | Test stack: 5 congbao PDF documents (70/2015/NĐ-CP, 172/2025/NĐ-CP, 19/2011/NĐ-CP, 46/2012/NĐ-CP, 01/2022/UBTVQH15) and 1 OCR'd vanban document (10/2018/NĐ-CP)                   |
| **DB impact**     | Wrong `document_node` trees: every Điều after the first false heading was folded into a generic `phu_luc` node, so Stage C units and node-level reference targets were missing |

**Symptom:** far fewer `dieu` nodes than the text has "Điều N." headings, plus a trailing `phu_luc` node holding the rest of the document:

| Document | Điều in text | `dieu` nodes before | after |
| - | - | - | - |
| 70/2015/NĐ-CP | 28 | 3 | 28 |
| 172/2025/NĐ-CP | 30 | 16 | 30 |
| 19/2011/NĐ-CP | 52 | 29 | 52 |
| 01/2022/UBTVQH15 | 48 | 33 | 48 |
| 46/2012/NĐ-CP | 4 | 2 | 4 |
| 10/2018/NĐ-CP | 96 | 79 | 96 |

**Root cause:** congbao's PDF text keeps the printed page's hard line breaks. An inline cross-reference that wraps therefore starts a line: `…quy định tại khoản 3` / `Điều 3 Nghị định này hoặc…`. `DIEU_KHOAN_PATTERN`'s separator is optional (older amendment laws write `Điều 1 <heading>`, see the comment on the pattern), so the second line matched as a Điều heading. Its ordinal was already seen, so `wouldRestartDocumentWide` treated it as a document restart and opened a generic annex that swallowed every following Điều. The same wrap on `…nêu tại mục 13, 14 và 19 của` / `Phụ lục 3 Nghị định này…` opened spurious annexes through `PHU_LUC_PATTERN`. Variants seen: `Điều 29, …` and `Điều 13; …` right after the number. OCR'd text rarely wraps this way, which is why it surfaced only once congbao started resolving documents (10/2018/NĐ-CP is the one OCR case in the corpus).

**Fix:** `document-node.parser.ts` → `joinWrappedReferences`, run on the line list before parsing. A line starting `Điều`/`Chương`/`Mục`/`Phụ lục` + ordinal that has **no** `.`/`:` separator (followed by text, `,` or `;`) is joined onto the previous line when that line ends mid-phrase on `tại`, `theo`, `của`, `các`, or a `khoản/điểm <ordinal list>` locator. A real heading keeps its separator, or follows a finished sentence/heading line, so it is left alone. Parsing all 94 `full` documents on the test stack with the old and new parser changed exactly these 6 trees, all to the correct Điều count.

Regression tests: `document-node.parser.spec.ts` → "hard-wrapped PDF cross-references (§31)": the 70/2015 shape end to end, five rejoin cases from real documents, and four must-not-join cases.

**Follow-up 2026-12-12 — the wraps themselves are now undone for congbao PDFs.** `joinWrappedReferences` only rejoins the wraps that break the tree. `text-normalization/legal-text-normalizer.ts` now also has a `congbao-pdf` profile, applied in `CongbaoClientService` before the text is stored. It strips the running header (moved there from the client) and runs `reflowHardWrappedLines`, a conservative reflow:
- Body only: from the first "Căn cứ"/structural heading to the first Phụ lục.
- A line is never joined after a sentence/clause end, before a unit start (Điều…, Khoản, Điểm, bullet, quote, "Căn cứ", signature block, page number, rule line), across an all-caps line, or when either line contains a tab.
- A heading only absorbs a lower-case continuation.

Validated on 26 live congbao PDF texts (8,023 joins):
- Every `dieu` count is unchanged.
- The only `khoan` changes are 3 spurious Khoản that disappear: "2021 - 2025", "100.000.000 đồng", and "2025. Trường hợp…" at the start of a wrapped line.
- Average line length goes from ~60 to ~130 characters.
- A sample of upper-case-start joins was 43/45 correct; the two misses are a formula table inside the body and a source line missing its period.
- The tab rule exists because a joined tabbed (justified) line made `looksLikeTableFragment` swallow a whole Khoản (172/2025/NĐ-CP Điều 29 khoản 2, 653/2019/UBTVQH14 Điều 3 khoản 3).
- Every step is idempotent on both the 31-document congbao sample and the 94-document test corpus.

The extracted text is stored as `raw_source.originalText` (and congbao's `content_version` hashes it, not the normalized text). A later rule change is therefore rolled out with `POST /sync/text/renormalize` instead of a re-scrape: `dryRun: true` lists the affected documents, and a write replaces `fullText`, rebuilds the tree and re-runs Stage C.

**Not fixed by this:** 211/2025/QH15's congbao PDF text has its own lines out of order (`Điều 1` / content / `Điều 2` / list / `Điều 2. Tổ chức…`), so it still parses to 2 Điều plus an annex. That is a text-extraction problem specific to that PDF's layout, not a parser one.

### 32. Three congbao-path failures found by the 50-citation measurement: NUL in PDF text, auto-numbered DOCX headings, an unclosed quote in the source

|                         |                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved 2026-12-12 (code); affected test-stack documents re-synced or rebuilt                                                                                                     |
| **Found**         | 2026-12-12, the 50-citation congbao measurement run (test stack, citations spread over the 200-citation sample)                                                                       |
| **Docs affected** | 139/2018/NĐ-CP (a), 42/2026/NĐ-CP (b), 14/2022/NĐ-CP and 14/2026/NĐ-CP (c)                                                                                                            |
| **DB impact**     | (a) fell through to vanban and ended `metadata_only`; (b) skipped with nothing stored; (c) wrong `document_node` trees, Điều missing                                               |

**(a) NUL character in congbao PDF text.** 139/2018/NĐ-CP's PDF text layer has a `\u0000` inside a table ("Công đoạn 5\n\u0000"). Postgres rejects it in `jsonb` (`unsupported Unicode escape sequence … \u0000 cannot be converted to text`), so the congbao insert failed. The cascade logged it as a source error and fell through to vanban.chinhphu.vn, where Stage B rejected a page for a seal over content.
**Fix:** `congbao-client.service.ts` → `stripNul`, applied to both PDF and DOCX text before anything is stored (the stored `originalText` included).

**(b) DOCX with auto-numbered Điều headings.** 42/2026/NĐ-CP's DOCX numbers its Điều with Word auto-numbering. `mammoth.extractRawText` drops list numbering, so every heading came out as its title only (" Sửa đổi, bổ sung Điều 9"), the text parsed to 0 Điều, and Gate 3 rejected the document. A Gate 3 reject is final for the cascade, so it never tried vanban. A plain "has `Điều 1.`" check is not enough: the same document's annexes hold template decisions with their own `Điều 1.`–`Điều 4.`.
**Fix:** `docxTextHasDieuHeadings` (a trial parse with Gate 3's own `countDieuNodes > 0`). When the DOCX fails it and a PDF exists, the client logs a warning and extracts the PDF instead. All 6 DOCX documents already on the test stack still pass the check.

**(c) Quoted amendment that never closes.** 14/2022/NĐ-CP amends another decree's Điều 120 with a quoted block that has no closing `”` in the published PDF itself (the block ends "…Điều 80 Nghị định này." and the next item starts). §12c's quote suppression then swallowed the rest of the document: Điều 2–6 of the citing decree ended up as text inside Điều 1 (1 `dieu` node instead of 6). The parser comment on §12c had anticipated this ("revisit if a real corpus example surfaces it").
**Fix:** `document-node.parser.ts` → `isNextOuterDieuHeading`. While a quote is open, a line ends it only if all of these hold:
- it is a heading for exactly the citing document's last Điều + 1, with no letter suffix and with heading text;
- it has no quote mark of its own;
- the line before it ends a sentence.

Parsing the 114 `full` test-stack documents plus 34 live congbao texts with the old and new parser changed exactly 2 documents, both to the correct count: 14/2022/NĐ-CP (1 → 6 Điều) and 14/2026/NĐ-CP (128 → 139 Điều; its Điều 103–113 had been swallowed the same way).

Regression tests: `congbao-client.service.spec.ts` (DOCX → PDF fallback; NUL stripped) and `document-node.parser.spec.ts` → "unclosed quote recovery (§32)" (the 14/2022 shape, quoted target text that is not the next outer Điều, a line that opens its own quote).

---

### 33. A dead QueueEvents connection leaves every Stage B handoff waiting for the full timeout

|                         |                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved 2026-12-14                                                                                                                                                                |
| **Found**         | 2026-12-14, chunk 1 of the 200-citation congbao re-run (test stack)                                                                                                                   |
| **Docs affected** | 69/2018/QH14 (the first citation in the run that needed Stage B)                                                                                                                      |
| **DB impact**     | None stored; the crawl job sat at 6/20 for ~1.5 h until the server was recreated                                                                                                     |

**Symptom.** The batch job stopped advancing at 6/20. The citation it was on, 69/2018/QH14, had fallen through to vanban.chinhphu.vn and gone to Stage B. document-processor finished it in 25 s (`job_terminal status: ok` at 01:47:50Z), and the handoff job `bull:document-processor-handoff:190` was `completed` with the full text as its return value, yet the crawl side never saw it.

**Root cause.** `DocumentProcessorHandoffQueueService.extractText` waited only through `job.waitUntilFinished(queueEvents, timeoutMs)`. `QueueEvents` reads the queue's event stream over one long-lived blocking Redis connection, created once at server start. In `CLIENT LIST` the server had no `XREAD` connection left at all: the container had been up 41 h, and its worker connections showed an age dating from a reconnect at ~01:03Z, but the `QueueEvents` reader never came back. With no reader, every handoff wait runs to `DOCUMENT_PROCESSOR_TIMEOUT_MS` (3 h on the test stack), and per the Stage B note in CLAUDE.md that path drops the document to `metadata_only`. Every later Stage B document would have hung the same way.

**Fix.** `extractText` now races the `QueueEvents` wait against `pollUntilFinished`, which re-reads the job every `statePollMs` (30 s): `completed` resolves with `job.returnvalue` and logs a warning that the event was missed; `failed` (BullMQ's state only after the last attempt) rejects with `failedReason`. The poll timer is cleared as soon as either side settles.

**Recovery used.** Stopped the server, removed the hung crawl job (job 12) from `bull:law-index-crawl` so BullMQ would not re-run its first 6 citations through Stage C a second time, recreated the server with the fix, and resubmitted citations 6–19.

Regression tests: `document-processor-handoff-queue.service.spec.ts` → "takes the result from the job state when the QueueEvents completion never arrives" and "keeps polling while the job is still active, and rejects once it is failed".

**Still open: why the connection dies.** After the fix was deployed (03:40Z), the fallback still fired about 8 times over the rest of the 200-citation run (first at 04:44Z, job 203 for 67/2010/NĐ-CP), each time with the `XREAD` client gone from `CLIENT LIST` and no other connection reset. Every one was caught within 30 s, so no document was lost. Redis has `timeout 0` and `noeviction`, so it is not Redis closing idle clients; the cause is not diagnosed yet.

---

### 34. "PHẦN VĂN BẢN …" and prose like "phần mềm …" read as a Phần heading: ASCII `\b` after a roman numeral

|                         |                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved 2026-12-14 (code); test-stack documents rebuilt or re-synced the same day                                                                                                 |
| **Found**         | 2026-12-14, the 200-citation congbao re-run (test stack): 7 citations rejected at Gate 3 with "cấu trúc lạ: 0 Điều"                                                                  |
| **Docs affected** | Rejected (nothing stored): 34/2016, 79/2014, 47/2011, 05/2016, 57/2014, 19/2016/QĐ-TTg, and 105/2023/QH15 (a different cause, see below). Wrong trees: 38 stored congbao documents |
| **DB impact**     | 7 documents lost; 38 documents with a wrong `document_node` tree, in 3 of them most Điều missing (73/2019/NĐ-CP 3 of 64, 152/2026/NĐ-CP 30 of 116, 58/2012/NĐ-CP 46 of 94)         |

**Root cause.** `PHAN_CHUONG_PATTERN` (and `PHU_LUC_PATTERN`) ended the ordinal with `\b`. JS's `\b` is ASCII-only, so it sees a word boundary between a roman-numeral letter and a following Vietnamese letter, and with the `i` flag lowercase letters count as roman numerals too. Two shapes in congbao's PDF text hit it:
- congbao's section banner at the top of older PDFs, `PHẦN VĂN BẢN QUY PHẠM PHÁP LUẬT`, became "Phần V" with heading "ĂN BẢN …", so the whole document sat under a fake `phan5` node. For a Quyết định của Thủ tướng it also lost every Điều, because the letterhead "THỦ TƯỚNG CHÍNH PHỦ" then came after structural content and was read as the closing signature (the same mechanism as the 16/2013/QĐ-TTg letterhead case), and Gate 3 rejected it.
- a printed line-wrap that leaves "phần" at the start of a line: "phần vùng …" (Phần V), "phần còn thiếu …" (Phần C = 100), "phần lãi …" (Phần L = 50), "phần dự toán …" (Phần D = 500), "phần mềm …" (Phần M = 1000), and the same with "phụ lục các …" (Phụ lục C). The fake Phần reparented everything after it, and where a real Chương/Điều ordinal then looked like a restart, the rest of the document folded into one generic annex.

`CAN_CU_PATTERN` had already documented the same `\b` pitfall.

**Fix.** `document-node.parser.ts`: the ordinal in `PHAN_CHUONG_PATTERN`, `MUC_PATTERN`, `TIEU_MUC_PATTERN` and `PHU_LUC_PATTERN` now ends at `(?![\p{L}\p{N}])`. Parsing the 169 `full` test-stack documents with the old and the new parser changed 38 documents, all congbao PDFs, and in every one the first differing node was checked to be a fake Phần/Phụ lục (24 from the banner, 14 from line-start prose) (the 3 large ones recover their missing Điều). The 6 rejected QĐ-TTg texts now parse to 3–6 Điều each.

**105/2023/QH15 is a different case.** Its congbao PDF has almost no text layer (38 characters: just the signer's name, so effectively a scan), and the other attachment is a `.doc`. Gate 3 rejected it, and a Gate 3 reject used to be final for the cascade. **Fix:** `DocumentSyncCascadeService` now still tries vanban.chinhphu.vn after congbao's text is rejected at Gate 3 (`SyncCongbaoDocumentResult.rejectedAtGate3`), since vanban's copy goes through Stage B OCR. If vanban misses too, congbao's reject is returned as before. Gate 3 rejects from vbpl.vn and vanban are still final.

**Related, not fixed:** in 19/2016/QĐ-TTg the attached Quy chế is dropped even after the fix: congbao's PDF puts the annex's letterhead and Quốc hiệu on one line ("THỦ TƯỚNG CHÍNH PHỦ \tCỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM"), so `ANNEX_RESTART_PATTERN` (whole-line) never re-opens after the signature. 4 of the 166 stored congbao documents carry such a merged line.

**Applied to the test stack** (Stage C on `SDS-AI/softdream`, same as the rest of the 200-citation run): `POST /sync/nodes/rebuild` on all 38 documents (38/38 `synced`, 1,247 references re-extracted), and the 7 citations re-synced: the 6 QĐ-TTg now come from congbao as `full` (3–6 Điều each); 105/2023/QH15 fell through to vanban as intended, where Stage B rejected page 20 for a seal over content, so it is stored `metadata_only`. No `phan` node with a single-letter fake ordinal (V/C/L/M/D) is left. The D1 heal afterwards healed 0.

Regression tests: `document-node.parser.spec.ts` → "headings end at a Unicode word boundary (§34)"; `document-sync-cascade.service.spec.ts` → "still tries vanban.chinhphu.vn when congbao's text is rejected at Gate 3" and "returns congbao's Gate 3 reject, not not_found, when vanban.chinhphu.vn misses too"; `congbao-crawl.service.spec.ts` (Gate 3 test asserts `rejectedAtGate3`).

### 35. One citation, several spellings: exact-match lookups miss "4/2023" vs "04/2023" and `PL-` vs bare `UBTVQH`

|                         |                                                                                                                                         |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved 2026-12-15 (code, deployed to the test stack)                                                                               |
| **Found**         | 2026-12-14, the 200-citation congbao re-run: requested `04/2023/NĐ-CP` was stored as `4/2023/NĐ-CP`, and `15/2011/PL-UBTVQH12` as `15/2011/UBTVQH12` |
| **Docs affected** | Test stack: 2 stored citations differ from the requested spelling (`4/2023/NĐ-CP`, `15/2011/UBTVQH12`); any future reference written the other way |
| **DB impact**     | None measured yet: 0 of the 1,374 document-level dangling references used another spelling of a stored citation                       |

**Not a congbao bug.** congbao stores the number the document itself prints: its text reads "Số: 4/2023/NĐ-CP" and "Pháp lệnh số: 15/2011/UBTVQH12". The other spellings come from vanban.chinhphu.vn (which wrote the candidate list), from citing documents, and from the LLM. vanban itself is inconsistent: its manifest has 42 single-digit numbers (including `4/2023/NĐ-CP`) against ~3,000 zero-padded ones, and writes Pháp lệnh with `PL-` up to the 12th term (2009) and without it from the 13th (2012). So rewriting stored citations to one "canonical" form would replace an authentic spelling with a guess.

**What broke.** Every lookup by citation was an exact string match: Stage C's target resolution and the D1 heal (`findDocumentIdByCitation`), the targeted D1 scan (`findDanglingByTargetCitation`), Gate 0 (`checkCitationGate`), and the congbao/vanban "already indexed under this citation" guards. A reference to `04/2023/NĐ-CP` could never resolve to the stored `4/2023/NĐ-CP`, `PATCH /reference-healing/document-level {"citation":"04/2023/NĐ-CP"}` returned 404, and a second source could store the same document again under its own spelling.

**Fix.** New pure `persistence/citation-equivalence.ts`: `citationVariants` lists a citation's equivalent spellings: the number with and without a leading zero (single digits only), `TTg`/`TTG`, and `PL-` added or dropped before a year-bearing `UBTVQH{term}`. The lookups above now match any variant, preferring the exact one (`pickEquivalentCitationRow`). Year-bearing Nghị quyết of UBTVQH share the bare `N/YYYY/UBTVQH{term}` shape, so a `PL-` variant only matches a stored row whose `document_type` is Pháp lệnh. Stored citations are unchanged. The year-less `833/NQ-UBTVQH14` ↔ `833/2019/UBTVQH14` spelling (congbao listings) is not covered, since the year can't be derived from the year-less form.

**Not changed:** vbpl.vn's own collision guard in `DocumentRepository.upsertDocument` is still exact-match, because its collision path renames the citation with a vbpl internal id, and that leg can't be exercised from the evaluation environment (WAF). The old `SyncService` heal (`PATCH /sync/refs/*`) is also still exact-match; prefer `reference-healing/`.

**Applied to the test stack:** image rebuilt and server recreated. `PATCH /reference-healing/document-level` with `04/2023/NĐ-CP` and `15/2011/PL-UBTVQH12` now returns 200 (both were 404); `653/2019/PL-UBTVQH14` (a Nghị quyết) still 404s as intended. The full D1 heal healed 0, matching the measurement above: no document in this corpus cites these two the other way yet.

Regression tests: `citation-equivalence.spec.ts`; `document.repository.integration.spec.ts` → `findDocumentIdByCitation` (another spelling, exact preferred, `PL-` only onto a Pháp lệnh) and `findDanglingByTargetCitation`; `congbao-document.repository.spec.ts` → "skips when another source holds the citation under another spelling (§35)".

### 36. Wrapped cross-reference lists in congbao PDF text read as Điều/Chương/Phụ lục headings; the rest of the document folds into an annex

|                         |                                                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Fixed in code 2026-12-15, applied to the test stack 2026-12-17                                          |
| **Found**         | 2026-12-15, comparing Điều counts of the 84 documents `full` in both the 12/12 reload and the 2026-12-14 congbao re-run (`docs/report/2026-12-15-congbao-200-rerun-comparison.md` §5) |
| **Docs affected** | 30 of the 172 congbao `full` documents on the test stack get a different tree under the fix (first estimate: 13, counting the Điều shape only)       |
| **DB impact**     | Wrong `document_node` trees: the Điều after the break sit as text inside one `phu_luc` node (e.g. 102/2020/NĐ-CP 7 Điều stored of 30, 42/2026/NĐ-CP 16 of 53, 221/2026/NĐ-CP 45 of 86). Stage C ran on those trees |

**Root cause.** congbao's PDF text keeps the printed line breaks, so a cross-reference wrapped inside an enumerated list starts a line: "Điều 27, Điều 28 hoặc Điều 29 của Luật này thì …", "Điều 14; Điều 15; …", "Chương IV theo thẩm quyền …", "Chương III Nghị định này …", "Phụ lục I ban hành kèm theo Nghị định này.". The heading patterns accept these. Three things then go wrong:
- a Điều or Chương number that was already seen counts as a numbering restart, and everything after it folds into a generic annex;
- a Điều number that wasn't seen yet becomes a fake Điều;
- a Phụ lục line opens an annex in the middle of the body, and every later Điều becomes text inside it. This was the larger share, and the first estimate (13 documents) missed it: the fake annex has a heading, so it doesn't look like a restart.

§31's rejoin (`WRAPPED_REFERENCE_LINE`) only fires after a line ending in "tại/theo/của/các/khoản N/điểm x", not after "Điều 26,", "Điều 13;", "Mục 4" or "Mẫu số 01". The congbao-pdf reflow never joins a line that starts like a heading. OCR'd vanban text doesn't wrap these lists, so the same documents parsed correctly on 12/12 (51/2014/QH13: 133 Điều).

**Fix.** One rule now decides "heading or wrapped reference" for both the normalizer and the parser: `isInlineUnitReference` (with `endsMidSentence`) in `text-normalization/legal-text-normalizer.ts`. A line starting like a Điều/Chương/Phần/Mục/Tiểu mục/Phụ lục heading is a reference when:
- the keyword is in lower case ("phụ lục của báo cáo …"), or the number is followed by `,` `;` `)` `]`;
- a lower-case word follows the number. A heading's title starts upper-case. For Phụ lục the previous line must also stop mid-sentence, since "Phụ lục ban hành kèm theo …" can be a real title;
- a capitalised word follows the number with no "."/":", the rest isn't all caps, and the previous line stops mid-sentence ("…Điều 14," / "…tại Mục 4" / "…Phần A" / "…có thuộc"). A previous line ending in . : ! ? or ")", an all-caps line, a bare "Mục 2", a tabbed table row, or a word starting upper-case (a signer's name, "Trần Hồng Hà", right before a real Phụ lục) doesn't count.

`joinWrappedReferences` rejoins such a line when the previous line stops mid-sentence, and the parser (`matchUnit`) refuses to open a heading on it in every case. Lettered Phụ lục ordinals ("IIa", "IIIB", "III-A") are read as part of the number, so their "." still counts as a separator.

**Post-parse check.** `detectStructureAnomalies` (in `document-node.parser.ts`) flags a tree that still looks bent. It catches two shapes:
- a generic annex opened by a number restart at anything but 1. A genuine attached document numbers from Điều 1 / Chương I;
- a Phụ lục holding the body's next Điều, without a "Điều 1." of its own.

`syncNodes` returns the findings (`anomalies`). The crawl services log them to `log/stage-a-events.jsonl` as `stage: 'gate3', outcome: 'flagged'`, and `POST /sync/nodes/rebuild` returns them as `structureAnomalies`. Nothing is rejected on them.

**Measured** (test stack, the 175 stored full texts, old parser vs new):
- Trees changed: 30.
- Documents flagged by `detectStructureAnomalies`: 26 → 2.
- Documents whose Điều run exactly 1…N: 163 → 173.
- Against the 12/12 OCR counts, 79 of 83 documents match, up from 75.
- The normalizer stays idempotent on all 175 documents.

Every heading node the new parser drops was checked by hand. All of them are references: "Điều 72 Luật PPP:", "Điều 6 được sửa đổi …", "Phụ lục I ban hành kèm theo Nghị định này;", "Phụ lục VII; Phụ lục IX …", and so on. A real "Phụ lục I" right after a signer's name (221/2026/NĐ-CP) is kept.

Changed documents: 51/2014/QH13, 54/2017/NĐ-CP, 18/2015/NĐ-CP, 03/2022/NĐ-CP, 01/2012/NĐ-CP, 258/2025/NĐ-CP, 103/2017/NĐ-CP, 38/2024/NĐ-CP, 39/2018/NĐ-CP, 28/2021/NĐ-CP, 62/2025/NĐ-CP, 42/2026/NĐ-CP, 109/2021/NĐ-CP, 91/2018/NĐ-CP, 102/2020/NĐ-CP, 15/2018/NĐ-CP, 92/2021/NĐ-CP, 123/2011/NĐ-CP, 147/2018/NĐ-CP, 221/2026/NĐ-CP, 23/2015/NĐ-CP, 50/2024/NĐ-CP, 147/2025/NĐ-CP, 89/2013/NĐ-CP, 99/2020/NĐ-CP, 85/2020/NĐ-CP, 58/2015/QĐ-TTg, 11/2012/QĐ-TTg, 43/2012/QĐ-TTg, 34/2016/QĐ-TTg.

**Still open after the fix:**
- **51/2014/QH13 stays at 41 Điều**, because its stored text ends there. That is §37, not this bug.
- **38/2024/NĐ-CP now has 62 Điều against 55 from 12/12's OCR.** The new run is a continuous 1…62 and the text cites "Điều 52 Nghị định này", so the OCR count is the likely short one. Not checked against the printed document.
- **Still flagged (other shapes):** 42/2026/NĐ-CP has quoted amendment Điều ("Điều 34a/34b/34c", "Điều 50 …") read as headings, an older quote-handling gap. 211/2025/QH15's own text prints "Điều 2" twice.
- **Unhandled shapes:**
  - 56/2024/QH15 has "…tại … Điều 52 và / Điều 68." The wrapped part carries its own ".", so it still reads as a stray Điều 68.
  - 01/2012/UBTVQH13 (the consolidation-format template) has placeholder "Điều 157" lines. The first estimate counted it, but it is a different shape and its tree is unchanged.

Regression tests: `legal-text-normalizer.spec.ts`, which uses real line pairs from the corpus for "isInlineUnitReference — wrapped references in enumerated lists (§36)", "endsMidSentence (§36)" and "joinWrappedReferences — enumerated lists (§36)". `document-node.parser.spec.ts`, under "parseDocumentBody — wrapped references in enumerated lists (§36)" (Điều list, Chương, Phụ lục) and "detectStructureAnomalies (§36)".

**Applied** 2026-12-17 with §38 and §39, see the end of §39. Re-running congbao normalization with `POST /sync/text/renormalize` was not needed: the fix sits in the parse-time path.

### 37. A congbao document printed across several Công báo issues is stored truncated: only the first issue's PDF is read

|                         |                                                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | 🔴 Open (found 2026-12-15, not investigated)                                                                                                          |
| **Found**         | 2026-12-15, while checking why 51/2014/QH13 stayed at 41 of 133 Điều after the §36 fix                                                               |
| **Docs affected** | 6 congbao `full` documents on the test stack                                                                                                          |
| **DB impact**     | `fullText`, node tree and references cover only the first part of the document                                                                        |

**Symptom.** The stored text ends with "(Xem tiếp Công báo số 685 + 686)": a long document is printed across consecutive Công báo issues, and `CongbaoClientService` reads one attachment (the DOCX, else the first PDF), so everything after the first issue is missing. Affected:

| Document | Last stored Điều | Continuation |
| --- | --- | --- |
| 51/2014/QH13 | 41 (of 133; 12/12 OCR) | Công báo số 685 + 686 |
| 54/2017/NĐ-CP | 78 (after the §36 fix) | 371 + 372 |
| 29/2021/NĐ-CP | 74 | 513 + 514 |
| 242/2025/NĐ-CP | 99 | 1389 + 1390 |
| 50/2024/NĐ-CP | 7 (after the §36 fix) | 673 + 674 |
| 11/2020/NĐ-CP | 11 | 165 + 166 |

**Not yet known:**
- Whether congbao's document page lists the continuation issues' PDFs (several attachments) or the continuation is a separate page.
- Whether some documents have a DOCX that carries the whole text.

Next step: look at one live document page (51/2014/QH13) before choosing a fix. The marker itself is an easy detector: a text ending in "(Xem tiếp Công báo số …)" should at least be logged, not stored as complete.

### 38. A wrapped amount at a line start ("100.000.000 đồng …") read as Khoản 100

|                         |                                                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Fixed in code and applied to the test stack 2026-12-17                                          |
| **Found**         | 2026-12-15, by the LLM text-preprocessing sandbox (`sandbox/llm-text-preprocess/REPORT.md`)                                                          |
| **Docs affected** | 5 of the 175 full-text documents on the test stack, all congbao PDF: 03/2022/NĐ-CP (18 fake Khoản), 99/2020/NĐ-CP (14), 38/2024/NĐ-CP (4), 42/2026/NĐ-CP (1), 62/2025/NĐ-CP (1) |
| **DB impact**     | 38 fake `khoan` nodes. The Điểm after each one hang under it instead of under the real Khoản, and the amount loses its first digits ("000.000 đồng …") |

**Root cause.** congbao's PDF text keeps printed line breaks. When one falls before an amount, the line starts "100.000.000 đồng đối với …", "1.000.000.000 m3, trừ …" or "1.000 kg đến dưới …". `KHOAN_PATTERN` allows no space after the period, so it reads Khoản "100" with the text "000.000 đồng …". §12b's check only rejects a remainder made of digits and punctuation alone, and here a unit follows. The reflow doesn't rejoin these lines when the previous one ends in ";" or contains a tab.

**Fix.** `WRAPPED_AMOUNT_LINE` in `looksLikeTableFragment` (`document-node.parser.ts`): a line that starts with thousands groups (`^\d{1,3}(\.\d{3})+`, no further digit) never opens a Khoản, whatever unit follows. The line becomes text on the open node. "1. 100.000 đồng …" and "2.Thời hạn …" still open normally.

### 39. A real Khoản with a tab in its line taken for a flattened table row

|                         |                                                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Fixed in code and applied to the test stack 2026-12-17                                                                                    |
| **Found**         | 2026-12-15, by the same sandbox                                                                                                                       |
| **Docs affected** | 6 of the 175: 01/2022/UBTVQH15 (4 Khoản), 119/2013/NĐ-CP, 18/2015/NĐ-CP, 258/2025/NĐ-CP, 29/2021/NĐ-CP, 302/2025/NĐ-CP (1 each)                    |
| **DB impact**     | 9 missing `khoan` nodes. Their text sits on the Điều or on the previous Khoản, and their Điểm hang under the wrong Khoản or are missing              |

**Root cause.** §12b treats any tab as a table row, which holds for vbpl.vn's text. congbao's PDF text layer also writes tabs in prose: after the marker ("1. \tQuy hoạch bảo vệ môi trường …") and between the words of a justified line ("4. Hội \tđồng \tthẩm \tđịnh …").

**Fix.** `isTabbedKhoanProse` lets a tabbed line open a Khoản only when all of these hold:
- it has a plain "N. " marker, not a decimal code ("3.2 \tPhí sát hạch …");
- N directly follows the last Khoản of the open Điều;
- the text starts with a capital;
- any tabs after the marker look like justification: at least two, most of them before a lower-case word. Columns ("Máy in \t01 chiếc \t7") don't pass.

Dropping the tab check altogether was not an option: 260 of the 270 tabbed Khoản-shaped lines on the test stack are in annexes, mostly table rows. A justified Khoản with only one tab between its words, or with mostly numbers after its tabs, is still read as text.

**Measured for §38 and §39 together** (the 175 stored full texts, old parser vs new): 11 trees change; `khoan` 15,194 → 15,165 (−38 fake, +9 real); Điều, Chương, Mục and Phụ lục counts are unchanged. Every Khoản added or removed was read by hand.

Regression tests: `document-node.parser.spec.ts`, "parseDocumentBody — amounts and tabs at a Khoản-shaped line start (§38, §39)".

**Applied to the test stack 2026-12-17** (§36, §38 and §39 in one pass): `POST /sync/nodes/rebuild` on the 34 documents whose nodes change (§36's 30, plus 01/2022/UBTVQH15, 119/2013/NĐ-CP, 29/2021/NĐ-CP and 302/2025/NĐ-CP). Stage C ran on `SDS-AI/softdream`, the model behind the rest of the corpus; the server's configured model is the local qwen, so it was overridden for this run only.

| | Before | After |
| --- | --- | --- |
| Rebuilt documents: Điều / Khoản / Điểm | 897 / 3,331 / 3,597 | 1,292 / 4,718 / 5,447 |
| Rebuilt documents: Phụ lục | 119 | 89 |
| Rebuilt documents: references | 879 | 1,295 |
| Corpus: nodes | 30,740 | 34,401 |
| Corpus: references (resolved / dangling with a citation / title-only) | 4,027 (823 / 1,374 / 1,830) | 4,443 (935 / 1,478 / 2,030) |

- 34/34 `synced`; every stored tree now matches the current parser's, and no other document changed. 173 of 175 documents number their Điều exactly 1…N. 42/2026/NĐ-CP and 211/2025/QH15 are still flagged, for the reasons given in §36.
- The D1 heal afterwards found nothing to link (1,478 scanned).
- 6 references from other documents into these 34 lost their `target_node_id` (`ON DELETE SET NULL`) and keep their document link. They wait for Stage D2.
- 3 more documents (01/2012/UBTVQH13, 14/2022/NĐ-CP, 79/2023/NĐ-CP) get the same nodes with slightly different line joins in the text, and were left alone.
- The "resolved" count overstates the links: 876 of the 935 were made by title and most of those are wrong (§40).

### 40. A reference named only by title linked to the nearest-looking stored document, even when the real one isn't in the corpus

|                         |                                                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Fixed in code 2026-12-21; the test stack is being reset and re-crawled with the fix                                                            |
| **Found**         | 2026-12-17, while measuring Stage D's backlog                                                                                                         |
| **Docs affected** | Stage C output across the corpus: 48 source documents link into 23/2019/NĐ-CP alone                                                                  |
| **DB impact**     | Of the test stack's 935 references with a `target_document_id`, 59 were linked by citation and 876 by title. A sample of the title links was almost entirely wrong. At least 316 were self-references ("Điều 23 Nghị định này") linked to another document. 35 of the 38 node-level links came through the same path |

**Root cause.** When Stage C's LLM gives a `targetTitle` but no `targetCitation`, `resolveCandidateTarget` calls `DocumentRepository.findDocumentIdByTitle`. That method ILIKE-filtered on the title's first words, ranked up to 100 unordered hits with Fuse.js at threshold 0.4, and returned the best one. The method always picked the closest stored title. It never checked that the type, the name or the year matched, and it had no guard for a self-reference. In a corpus missing most cited documents, the closest title was almost always a different document:

| Raw citation text (excerpt) | Linked to |
| --- | --- |
| "… Luật Đầu tư công …" | 49/2005/QH11 Luật Các công cụ chuyển nhượng |
| "… Luật Đầu tư, Luật PPP, Luật giá, Luật Đê điều …" (177 rows) | 44/2005/QH11 Luật Du lịch |
| "Điều X Nghị định này" (many source documents) | 23/2019/NĐ-CP về hoạt động triển lãm |
| "Luật Giao dịch điện tử" (the 2005 law) | 20/2023/QH15, the 2023 law |

A wrong link is worse than a dangling one. Retrieval and the agent follow it as fact, and Stage D never looks at it again.

**Fix.** `title-match.ts` (pure) replaces the fuzzy match:
- `parseReferenceTitle` splits a title into document type, name and an optional year ("Luật Tổ chức Chính phủ ngày 19 tháng 6 năm 2015" → `luat`, "to chuc chinh phu", 2015). It reports a self-reference ("… này", "… nêu trên") separately. A title with no known type is unmatchable.
- `storedTitleName` reduces a stored title to the same form, dropping congbao's "Luật số 20/2023/QH15 luật …" prefix.
- `pickTitleMatch` links only when exactly one candidate has the same type (Luật and Bộ luật count as one), the same name and, when the title gives a year, the same `enacted_date` year. Several editions with no year to choose between are ambiguous and stay null. A name that only contains the stored name doesn't match either, so "Luật Quốc tịch Việt Nam" no longer reaches the law amending it.
- `ReferenceExtractionService.persistCandidate` no longer stores a candidate whose only target is a self-reference. The prompt already asks for references to other documents only.

Regression tests: `title-match.spec.ts`; `document.repository.integration.spec.ts`, "findDocumentIdByTitle"; `reference-extraction.service.spec.ts`, "drops a self-reference".

**Not applied in place.** The existing rows don't keep the LLM's `targetTitle`, so they can't be re-resolved. The test stack is being reset and re-crawled instead (2026-12-21).

---

## Network / environment reachability — which hosts vbpl.vn's own WAF actually lets through

### 27. vbpl.vn blocks outbound requests from some container/dev environments — real Playwright included — while congbao/vanban stay reachable

|                         |                                                                                                                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**        | ⚠️ Unresolved / environment-dependent — not something this codebase can fix                                                                                                                                                                                                                    |
| **Found**         | Running the tier-1/tier-2 catalog evaluation batch (`docker-compose.test.yml` stack) from a sandboxed dev container                                                                                                                                                          |
| **Docs affected** | 0 corrupted — every citation in the evaluation batch still resolved correctly via the cascade's fallback sources                                                                                                                                                      |
| **DB impact**     | None                                                                                                                                                   |

**Root cause:** vbpl.vn's own WAF returns a bare `403 Forbidden` (a Chinese-CDN-style block page, not vbpl.vn's own error page) for **every** request from this environment's outbound IP — confirmed at every layer, ruling out a user-agent or bot-fingerprint check:
- Plain `curl` to `https://vbpl.vn/` and `https://vbpl.vn/sitemap.xml` — 403, with and without a realistic browser `User-Agent` header.
- A real headless Chromium launched via Playwright (the exact mechanism `VbplClientService` uses in production) navigating to `https://vbpl.vn/van-ban/trung-uong` — also 403, confirmed both from a bare `mcr.microsoft.com/playwright` container and from the actual built `server` image.
- `congbao.chinhphu.vn` and `vanban.chinhphu.vn` — both return a clean `200` from the same environment, same network path, same outbound IP. The block is specific to vbpl.vn's own WAF/CDN, not a general outbound restriction on this environment.

This is an IP-reputation/geographic block on vbpl.vn's side, not a code defect — and per this project's own stance on website access controls, this is not something to work around (no proxying, no IP rotation, no fingerprint evasion attempted or recommended).

**Why this didn't corrupt the evaluation:** `DocumentSyncCascadeService.syncByCitation` already treats a source that *throws* (a real outage) as a fall-through to the next source, not a terminal failure — see this file's own architecture notes and `document-sync-cascade.service.ts`'s doc comment. Every citation in the tier-1/tier-2 evaluation batch that vbpl.vn 403'd on cascaded cleanly to congbao.chinhphu.vn, then vanban.chinhphu.vn, exactly as designed. The practical effect for that run: 81/81 citations hit a real vbpl.vn error on every attempt (never a clean "not found"), so the *entire* evaluation batch was effectively exercising the congbao/vanban fallback path and `document-processor`'s OCR handoff (vanban's attachments unconditionally require it) rather than vbpl.vn's own server-rendered text — worth knowing when interpreting that evaluation's results, since it says nothing about vbpl.vn-sourced document quality specifically.

**Practical implication for anyone running a scrape/backfill pass:** before assuming vbpl.vn-sourced sync failures are a code regression, confirm the environment can actually reach vbpl.vn at all (`curl -o /dev/null -w '%{http_code}' https://vbpl.vn/`) — a 403 here means every single citation will silently fall through to congbao/vanban for that entire run, not that something broke. **Caveat added 2026-09-05 (see update below): a clean curl 200 is *not* sufficient evidence the real Playwright-based crawler will succeed** — verify with an actual headless-Chromium navigation, not just curl, before ruling out an environment-side block.

**Update, 2026-09-05 — re-tested from the `test-legal-agent` stack (`docker-compose.test.yml`, same compose file as the original finding above, run from `D:\Tadnt_dev_space\legal-agent`), and the block is narrower than originally characterized: it's not a blanket IP block, it's headless-browser fingerprinting specifically.**

Tested directly inside the running `test-legal-agent-server` container (the same image `VbplClientService` runs in production):

- `curl -A "Mozilla/5.0" https://vbpl.vn/` → **200**. `curl -A "legal-agent-law-index/1.0" https://vbpl.vn/` (the actual production `REQUEST_USER_AGENT` string, `crawl/constants.ts`) → also **200**. Only a realistic full Chrome-style UA string (`Mozilla/5.0 (Windows NT 10.0...) Chrome/128...` + an `Accept: text/html...` header) → **403**, matching §26's already-documented UA-sensitivity, not §27's original blanket block.
- A real headless Chromium launched via Playwright, reproducing `VbplClientService.getPage`'s exact call shape (`chromium.launch({ headless: this.config.headless })` → `context = await browser.newContext({ userAgent: REQUEST_USER_AGENT })`, i.e. the *same* production UA string that just succeeded via curl) → **403 on every vbpl.vn URL tried** (`/`, `/van-ban/trung-uong`, `/sitemap.xml`), while `congbao.chinhphu.vn` and `vanban.chinhphu.vn` both returned **200** through that identical browser/context.
- The 403 response carries an `x-px` header (`x-px: ht VM-SGN-017MM73SGN`) and a `server: PWS/8.3.1.0.8` header, and its body is a PerimeterX-branded "Embed Iframe" challenge page — a bot-mitigation product's block page, not vbpl.vn's own error page or a generic CDN block page.

**Refined root cause:** since curl (same container, same egress IP, same UA string) is let through while a real headless Chromium carrying that identical UA string is blocked, this specific block is **PerimeterX's headless-browser fingerprinting** (it inspects browser-internal signals — CDP artifacts, `navigator.webdriver`, missing headless-Chrome tells — not just request headers), independent of IP reputation. This is very likely a second, separate layer stacked on top of the original §27 finding (an IP/geo block that also caught curl in that other sandboxed container) rather than a replacement for it — the two mechanisms aren't mutually exclusive, and this session's egress IP may simply not be on whatever IP-reputation list caught the original environment. Still unconfirmed which layer(s) any given deployment environment will hit; both are vbpl.vn-side controls, neither is fixable from this codebase, and per this project's stance neither is something to work around (no stealth-mode Playwright patches, no fingerprint spoofing attempted or recommended here).

**Why this still didn't corrupt anything:** same as the original finding — `DocumentSyncCascadeService.syncByCitation` (or, upstream of that, `VbplClientService` simply throwing on a non-2xx navigation) falls through to congbao/vanban exactly as designed; both fallback hosts confirmed reachable via the identical real-browser context used above.

---

## Not yet automated

Every record above was found by ad-hoc SQL spot-checks (comparing `document.rawSource.fullText` length against total `document_node.text_content` length, then manually inspecting outliers) run by hand after each reindex pass — nothing in `server/src/law-index/` detects or records these automatically. For this log to stay current as new documents get synced, that detection needs to become a real step (a coverage-ratio check the sync flow runs and logs, or a periodic query against the corpus) rather than a habit of remembering to check.
