# law-index: resolved documents archive

**Companion file to [`law-index-flagged-documents.md`](law-index-flagged-documents.md).** That file tracks only currently outstanding issues; once an issue is fully resolved (its own Status line reads `✅ Resolved`, with no dedicated unresolved residual/footnote tracked elsewhere in that file), its whole section — narrative and CSV rows both — moves here. Section numbers are permanent IDs assigned once and never reused or renumbered, so they stay stable across both files; a link like `#12-...` only resolves within whichever file that section currently lives in.

**[`law-index-resolved-documents.csv`](law-index-resolved-documents.csv)** holds the CSV rows for every section below, same column layout as the flagged-documents CSV (see that file for the column reference).

---

## At a glance

### Parser bugs — document-node/vbpl structural parsing (`document-node.parser.ts`, `vbpl.parser.ts`)

| # | Issue | Status | Docs | DB impact |
| --- | --- | --- | --- | --- |
| [1](#1-annex-content-dropped-by-footer-strip-logic) | Annex text after the signature block silently dropped | ✅ Resolved | 2 | `document_node` was missing annex content |
| [2](#2-điều-header-without-a-period--zero-nodes) | Điều header without a period → parser produced no structure | ✅ Resolved | 17 | `document_node` tree was entirely empty |
| [7](#7-quoted-multi-khoản-replacement-text-mis-nested) | Quoted replacement text spanning multiple Khoản mis-nested as top-level siblings | ✅ Resolved — scope decision noted | 1 shape; corpus-wide scope folded into §12c | Collisions gone; full nested reconstruction deliberately not built |
| [19](#19-some-older-documents-use-a-hyphen-instead-of-a-period-as-the-khoản-separator) | Some older (pre-1990s) documents use a hyphen instead of a period as the Khoản separator ("2-" not "2.") | ✅ Resolved | 1 confirmed (73-CP); broadened corpus-wide | Included in the 125 → 87 drop tracked in [§18](#18-vbplvns-digitized-text-sometimes-garbles-the-dđ-ordinal-pair-specifically)'s own history |
| [28](#28-signature_title_pattern-collided-with-a-quyết-định-của-thủ-tướng-chính-phủs-own-letterhead-line-1--effectively-every-tier-6-document-affected) | `SIGNATURE_TITLE_PATTERN`'s "THỦ TƯỚNG" alternative matched a Quyết định của TTg's own letterhead (line 1), swallowing the entire real body into one opaque `phu_luc` node | ✅ Resolved | 16 confirmed in a 344-document tier-5/6 evaluation sample; effectively corpus-wide for tier 6 (805 documents) | Every affected document rejected outright at Gate 3 ("0 Điều node found") — real Chương/Điều/Khoản content never persisted at all, not just mis-shaped |

### Source data quality issues — vbpl.vn's own served/scraped data is wrong, inconsistent, garbled, or mislabeled

| # | Issue | Status | Docs | DB impact |
| --- | --- | --- | --- | --- |
| [15](#15-vbplvns-điều-khoản-được-sửa-đổi-bổ-sung-amendment-annotation-rendering-duplicates-and-reorders-khoản-content--a-5th-distinct-cause-of-the-12-symptom-found-via-the-opensearch-projector) | vbpl.vn's amendment-annotation rendering duplicates Khoản content in the scrape itself | ✅ Resolved | 221 | Backstop-suffix footprint dropped; scraped text no longer duplicated |
| [16](#16-some-documents-scraped-text-is-unicode-nfd-instead-of-nfc-silently-breaking-every-diacritic-pattern-match) | Some documents' scraped text is Unicode NFD instead of NFC, silently breaking diacritic pattern matches | ✅ Resolved | 171 (5.1% of corpus) | `document_node` tree now structurally correct; backstop count dropped 273→242 |
| [18](#18-vbplvns-digitized-text-sometimes-garbles-the-dđ-ordinal-pair-specifically) | vbpl.vn's digitized text garbles the "d)"/"đ)" ordinal pair specifically (drops one, duplicates the other) | ✅ Resolved | 23+ documents investigated, corpus-wide fix | Backstop-suffixed document count: 125 → 87 |

### Crawler client & backfill tooling bugs — Playwright automation, request/exception handling, ad-hoc scripts

| # | Issue | Status | Docs | DB impact |
| --- | --- | --- | --- | --- |
| [3](#3-attributes-tab-content-leaked-into-fulltext) | Attributes table scraped as document body on docs with no digitized text | ✅ Resolved | 8 (+653 backfilled) | `fullText` was corrupted; `original_document_urls` now populated corpus-wide |
| [6](#6-tier-3-100-document-pass--three-pipeline-bugs) | Tier-3 100-doc pass surfaced 4 pipeline bugs (search `pageSize`, page-cache recovery, orphaned browser processes, a broken internal-id regex) | ✅ Resolved | 2 direct + corpus-wide reliability | `document_node` missing on 2 docs; ~7% of corpus silently missing `original_document_urls` |
| [9](#9-cross-search-citation-dedup-silently-undercounted-the-tier-3-backfill) | A backfill script deduped search results by corrupted `citation`, silently dropping real documents | ✅ Resolved | 56 | No wrong data written, just missing rows |

### Persistence & infrastructure — repository/schema/migration/concurrency, and undiagnosed ops

| # | Issue | Status | Docs | DB impact |
| --- | --- | --- | --- | --- |
| [4](#4-citation-collision-documents-silently-overwritten-or-permanently-blocked) | Shared/reused vbpl.vn citations overwrote or permanently blocked documents | ✅ Resolved — 70 won't-fix noted | 74 | `document` row silently overwritten, or never created |
| [8](#8-văn-bản-hợp-nhất-has-no-ngày-ban-hành--upsert-threw-instead-of-falling-back) | `upsertDocument` threw on any "Văn bản hợp nhất" document — no "Ngày ban hành" field | ✅ Resolved | 1 | Blocked ingestion for this document type entirely |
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
| **Status**        | ✅ Resolved — scope decision noted. Collisions fixed via §12c (2026-08-08); full nested reconstruction was a deliberate non-goal, not a live gap |
| **Found**         | 2026-07-31, investigating [§2](#2-điều-header-without-a-period--zero-nodes)                                                                                                                                                                          |
| **Docs affected** | 1 originally confirmed (`61/2014/QH13`); corpus-wide scope (597 documents) found and fixed via §12c                                                                                                                                                |
| **DB impact**     | None remaining — quoted content is now suppressed to flat text on the citing node instead of spawning colliding top-level siblings                                                                                                                   |

**Root cause:** when an amending Điều quotes a foreign document's replacement text that itself spans multiple numbered Khoản, only the parser's leading-quote-mark signal distinguished "quoted" from "real structure" — every subsequent quoted line had no such marker, so each quoted Khoản/Điểm got inserted as a real top-level sibling of the amending Điều instead of nested inside the quote.

**Resolution:** §12c's suppression fix (quote-open/close tracking in `document-node.parser.ts`) eliminates the collision — quoted content is folded into flat text on the citing node rather than generating its own nodes. Building a correct nested sub-tree (a real `document_node` per quoted sub-clause) was deliberately not attempted: the quoted target document, once separately scraped, already carries that content as first-class nodes under its own tree, so per-clause reconstruction here was judged low-value for the cost/risk — see §12's "suppress, don't reconstruct" decision, tracked in [`law-index-flagged-documents.md`](law-index-flagged-documents.md#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes).

**Example:** `61/2014/QH13`, Điều 1 (a quoted replacement "Điều 8" containing Khoản 1–9) — clean, no collisions.

---

### 19. Some older documents use a hyphen instead of a period as the Khoản separator

|                         |                                                                                                                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved                                                                                                                                                                                                                                                            |
| **Found**         | 2026-08-11, investigating the ~40-document unclassified backlog flagged in [§17](law-index-flagged-documents.md#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket) |
| **Docs affected** | 1 confirmed (`73-CP`, a pre-1990s document — 3 of its 6 collisions, `a`/`a_2`/`a_3`/`b`/`b_2`/`b_3`)                                                                                                                                                    |
| **DB impact**     | `73-CP` fully clean (was 6 collisions, now 0); included in §18's corpus-wide 125 → 87 drop                                                                                                                                                                         |

**Root cause.** `KHOAN_PATTERN` required a literal period (`\.`) as the ordinal separator. `73-CP` (an old Nghị định predating the modern citation/formatting convention) numbers its Khoản with a hyphen instead: `"1. Bộ Ngoại giao... / 2- Những người nước ngoài... / 3- Những đối tượng..."`. `"2-"` and `"3-"` silently failed to match, so Khoản 2 and Khoản 3's entire content — including their own `"a)"`/`"b)"` Điểm lists — got absorbed as trailing text onto the still-open Khoản 1, colliding with Khoản 1's real `"a)"`/`"b)"` the same way any other unrecognized-heading case does.

**Fix.** `KHOAN_PATTERN` broadened from `/^(\d+)([a-zđ]?)\s*\.\s*(.*)$/u` to `/^(\d+)([a-zđ]?)\s*(?:\.\s*|-\s+)(.*)$/u` — same `[.-]` precedent already used for `GROUP_MARKER_PATTERN` ([§17](law-index-flagged-documents.md#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket)'s outer-grouping fix). The hyphen alternative requires at least one trailing whitespace (unlike the period, which allows zero) specifically to avoid misreading an inline number range like `"3-4 người"` — never observed with a following space in real prose — as a fake Khoản header; confirmed via a dedicated negative test.

**Verification:** 2 new parser tests (the hyphen shape + the number-range negative case), included in §18's 49/49 parser / 552/552 full-suite verification run and the same corpus-wide re-sync pass.

---

### 28. `SIGNATURE_TITLE_PATTERN` collided with a Quyết định của Thủ tướng Chính phủ's own letterhead (line 1) — effectively every tier-6 document affected

|                         |                                                                                                                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved |
| **Found**         | 2026-09-08, running the tier-5/tier-6 pipeline evaluation against a 344-document stratified sample (262 Nghị định + 82 Quyết định của TTg, ~10% each of `docs/legal-document-catalog.json`) through the isolated `test-legal-agent` stack — see [`../report/2026-09-08-document-processor-evaluation.md`](../report/2026-09-08-document-processor-evaluation.md) |
| **Docs affected** | 16 of 16 tier-6 Gate-3 "cấu trúc lạ" rejects in the sample (100% of that failure bucket); root cause is structural (the citation's own letterhead), not content-specific, so this is effectively corpus-wide for tier 6 (805 documents) whenever sourced via congbao/vanban's OCR'd-PDF path rather than vbpl.vn's own scrape |
| **DB impact**     | Every affected document was rejected outright at Gate 3 and never persisted at all (no `document` row, not just a missing `document_node` tree) — worse than a mis-shaped tree, since nothing was recoverable from Postgres without a re-sync |

**Root cause.** `SIGNATURE_TITLE_PATTERN` (added for [§6](document-node-parser-edge-cases.md#6-signature-block-with-no-tmktthay-mặt-prefix), a genuine closing-signature shape) matches a standalone all-caps line reading exactly `"THỦ TƯỚNG"` or `"THỦ TƯỚNG CHÍNH PHỦ"` — intended to catch the *closing* "(signed) Thủ tướng" line above the signer's name. Every Quyết định của Thủ tướng Chính phủ's own **letterhead** (line 1 of the document, before any real content) reads exactly `"THỦ TƯỚNG CHÍNH PHỦ"` — an exact match, with no positional check to distinguish "top of document" from "true closing signature." Confirmed live on `16/2013/QĐ-TTg` (Quyết định về việc mua, bán vàng miếng): line 1 flipped `inFooter` true before a single Chương/Điều was ever parsed; the immediately-following Quốc hiệu line (`"CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM"`) then matched `ANNEX_RESTART_PATTERN`'s first alternative (a re-open trigger designed for content genuinely attached *after* a real signature block) and reopened everything — the entire real body, all 3 Chương and 9 Điều included — as one opaque `phu_luc` node's raw text. Gate 3 then rejected the whole document as `"cấu trúc lạ: 0 Điều node found"`, even though the OCR'd text (verified separately via a direct `document-processor` `/extract` call, independent of this parser) was completely clean and correctly transcribed every `"Điều N."` heading. Luật/Nghị quyết (letterhead `"QUỐC HỘI"`) and Nghị định (letterhead `"CHÍNH PHỦ"` alone, no `"THỦ TƯỚNG"` prefix) never collide with this pattern — which is exactly why the prior tier-1/tier-2 evaluation (81 documents, [`../report/2026-09-05-document-processor-evaluation.md`](../report/2026-09-05-document-processor-evaluation.md)) never surfaced it, and why it hit 16/16 (100%) of this sample's tier-6 documents specifically while 0 tier-5 Nghị định were affected.

**Fix.** `FOOTER_START_PATTERN`/`SIGNATURE_TITLE_PATTERN` detection (`document-node.parser.ts`, the main parse loop) is now gated on `stack.length > 0 || roots.length > 0` — i.e., at least one real structural node (Chương/Phần/Mục/Tiểu mục/Điều/Khoản/Điểm) must already be open somewhere before a line is even considered as a possible footer/signature. A genuine closing signature can only legitimately follow real substantive content, so this cleanly separates "top of document" from "true closing signature" without having to enumerate every possible letterhead phrase (avoids a narrower, phrase-specific fix that would leave the same class of bug open for any future letterhead/signature-title collision). A document with no structural content at all is unaffected either way — such lines were already silently dropped (no open node to attach to), the same behavior before and after this fix.

**Example:** `16/2013/QĐ-TTg` — before the fix, `parseDocumentBody` produced 1 root node (`phu_luc`, ordinal `"1"`, the entire ~5,300-character body as flat text); after, 3 root `chuong` nodes with correctly nested `dieu`/`khoan` children, matching the source PDF exactly (Chương I–III, Điều 1–9).

**Verification:** 1 new parser test (the exact letterhead-then-signature shape, using this real document's structure) — 71/71 `document-node.parser.spec.ts` tests and 761/761 full server suite pass. End-to-end re-verified live against the running `test-legal-agent` stack after rebuilding and restarting the `server` container: all 16 of the sample's affected citations re-synced with `force: true` — 16/16 now reach `index_scope: 'full'` with real `document_node` trees (was 0/16).

---

## Source data quality issues — vbpl.vn's own served/scraped data is wrong, inconsistent, garbled, or mislabeled

Every section below has a root cause on vbpl.vn's side, not ours — confirmed either by cross-checking against an ordinary browser (ruling out a scraper artifact) or against independent sources. Fixes here are defensive: normalizing, reclaiming, or excluding bad data, not modeling new valid structure.

### 15. vbpl.vn's "Điều khoản được sửa đổi, bổ sung" amendment-annotation rendering duplicates and reorders Khoản content — a 5th distinct cause of the §12 symptom, found via the OpenSearch projector

|                         |                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**        | ✅ Resolved — 2026-08-07 (shadow-DOM duplicate cards) + 2026-08-08 (dual-badge same-label bug) + 2026-08-11 (final residual re-scraped) |
| **Found**         | Syncing Postgres → OpenSearch; the projector surfaced a Điều with a duplicated Khoản label, traced back to the raw scrape            |
| **Docs affected** | 221 total (216 original + 5 more found via the 2nd bug)                                                                                  |
| **DB impact**     | None beyond the existing `dedupeOrdinal` backstop while unfixed; the scraped text itself no longer duplicates post-fix                  |

**Root cause 1 — shadow-DOM duplicate cards.** vbpl.vn renders each amended-Khoản annotation as a card; some cards are duplicated into a "shadow" copy meant to stay hidden (`display: none` + a `parent-id` marker) but a competing CSS rule made it visible anyway — confirmed live, and confirmed not a scraper artifact (an ordinary browser shows the same duplicate). **Fix:** strip every `[parent-id]` element from the tab pane before reading text, so the duplicate is never captured.

**Root cause 2, found 2026-08-08 — dual-badge same-label collision.** Each card renders one badge per non-empty classification attribute (`type`/`new-types`); legitimate when the two resolve to different labels, but on the rare card where both resolve to the *same* label, it's a visible duplicate with no `parent-id` marker at all. **Fix:** dedupe sibling badge buttons within each card by their own rendered text.

**Re-sync:** all 221 documents re-scraped (this bug lives in what gets captured, not in already-stored text) — 0 errors throughout, including a final residual batch of 8 re-scraped 2026-08-11.

**Example:** `38/2005/QH11`, Điều 41 — Khoản 2 appeared twice and Khoản 1 was out of order; both artifacts gone post-fix.

---

### 16. Some documents' scraped text is Unicode NFD instead of NFC, silently breaking every diacritic pattern match

|                         |                                                                                                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved — 2026-08-08, fixed and all 171 affected documents re-synced same day                                                                                             |
| **Found**         | Root-causing `368/2025/NĐ-CP` — a document whose collision showed an entire Điều's content absorbed into the previous one despite a perfectly normal-looking heading      |
| **Docs affected** | 171 of 3,338 (5.1%) confirmed via `normalize(fullText, NFC) <> fullText`; only 38 had a visible collision — the rest had no detectable symptom at all                        |
| **DB impact**     | Corpus-wide backstop-suffixed document count dropped 273 → 242; the other ~133 documents' fix isn't visible via that metric, only via the tree now being structurally correct |

**Root cause — a vbpl.vn source-encoding inconsistency, worked around defensively in the parser.** the parser's structural patterns are written as NFC (precomposed) Unicode literals. Some documents' scraped `fullText` is instead NFD (canonically-decomposed) — visually identical, but a different codepoint sequence, so an NFC-literal regex silently fails to match an NFD heading, with no error. **More severe than every other cause on this page:** it isn't self-limiting to a detectable collision — a document where the absorbed section's own numbering doesn't happen to overlap with what it merged into shows *zero* symptoms while still having a wrong tree, undetectable by this log's usual duplicate-path check. Skewed toward recent enactment years (~12% NFD for 2022–2026 vs. 5.2% corpus-wide), suggesting a CMS/authoring-pipeline change on vbpl.vn's side rather than legacy OCR.

**Fix:** a single `fullText.normalize('NFC')` call at the top of `parseDocumentBody()` — fixes both already-stored documents (re-parseable with no re-scrape) and any future scrape from one choke point. `document.raw_source.fullText` itself is left untouched (audit copy).

**Example:** `368/2025/NĐ-CP` — now has a correct `chuong1.dieu6` node that didn't exist pre-fix.

---

### 18. vbpl.vn's digitized text sometimes garbles the "d)"/"đ)" ordinal pair specifically

|                         |                                                                                                                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved                                                                                                                                                                                                                                                            |
| **Found**         | 2026-08-11, investigating the ~40-document unclassified backlog flagged in [§17](law-index-flagged-documents.md#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket) |
| **Docs affected** | 23+ of the 40 investigated (30 of their 46 total collisions); corpus-wide `diem` ordinal `d`/`đ` collisions dropped from 85+9=94 to 7 (the 7 remaining are unrelated genuine duplicates, not this shape — see §17)                                             |
| **DB impact**     | Backstop-suffixed document count: 125 → 87                                                                                                                                                                                                                            |

**Root cause.** Vietnamese Điểm lists are alphabetically ordered with `đ` immediately following `d` (a, b, c, d, đ, e, ..., per `docs/vn-legal-document-structure.md`). Confirmed live across 23+ documents, vbpl.vn's own digitized "Nội dung" text sometimes garbles this specific pair — always in a way that leaves the OTHER member of the pair completely absent from the same Điểm list, never both correctly present alongside a collision:

- **A second "d)" where "đ)" belongs** (the dominant shape, 26 of 30 collision instances) — confirmed on `113/2025/NĐ-CP` (5 separate occurrences in one document alone): `"...d) Riêng biệt với DC. / d) Kết nối kỹ thuật để đồng bộ dữ liệu với DC. / e) Đủ năng lực..."` — both are literal ASCII `d` (U+0064), byte-inspected, not a diacritic-stripping artifact at the extraction layer (that's [§13](#13-sanitizeordinalforltree-silently-stripped-the-vietnamese-letter-đ--a-repository-layer-bug-not-a-parser-one), already fixed, and at a different layer — the repository, not the source text itself).
- **The mirror shape: a second "đ)" where "d)" belongs** (4 collision instances) — confirmed on `103/2016/NĐ-CP`: `"...c) Riêng biệt... / đ) Phòng xét nghiệm phải kín... / đ) Cửa sổ và cửa ra vào... / e) Hệ thống..."` — `"d)"` never appears at all in the list; also confirmed on `102/2016/NĐ-CP`, `04/2018/NĐ-CP`, `56/2015/NĐ-CP`.

Since the other member of the pair never appears anywhere else in the same Điểm list in either shape, this is deterministic to correct, not a guess — the content is genuinely present, just mislabeled by the source. This is architecturally different from the missing-heading gap in [§17](law-index-flagged-documents.md#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket): no content is missing here, only mislabeled.

**Fix.** `reclaimDDiacriticCollisions()` (`document-node.parser.ts`) runs once over the fully-built tree (needs the complete sibling list to confirm the other letter never appears — a lookahead-only check inline during parsing would misfire on the ~5 corpus-wide cases where a real `đ` legitimately follows a `d`/`d` collision). For each Điểm-bearing sibling group: a `d`/`d_2` collision with no `đ` anywhere in the list relabels the second occurrence to `đ`; a `đ`/`đ_2` collision with no `d` anywhere relabels the FIRST occurrence to `d` and the second back to plain `đ`. Left untouched (falls through to the ordinary `dedupeOrdinal` backstop) whenever the other letter is already present elsewhere in the list — confirmed necessary: naively relabeling on collision alone would misfire on documents where a real `đ`/`d` correctly follows the collision.

**Verification:** 3 new parser tests (2 shapes + 1 negative case confirming the "other letter already present" guard), 49/49 parser tests pass, 552/552 full suite (also includes §19's tests). Re-synced corpus-wide via the same no-rescrape-needed pattern as §13/§16 (raw text unchanged, only parser logic changed) — 125 documents re-processed, 0 failures.

---

## Crawler client & backfill tooling bugs — Playwright automation, request/exception handling, ad-hoc scripts

Everything here lives in `VbplClientService` (browser automation, search, tab/attribute extraction) or in one-off backfill scripts written during a pass — not the structural parser, and not a vbpl.vn data problem.

### 3. Attributes-tab content leaked into `fullText`

|                         |                                                                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved — 2026-07-31; the related `original_document_urls` backfill also completed (2026-08-03, see §6)                                 |
| **Found**         | Luật/Bộ luật backfill; recurred in the tier-3 (Pháp lệnh) 100-doc batch                                                                   |
| **Docs affected** | 8 direct; 653 corpus-wide for the related `original_document_urls` extension                                                                  |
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

## Persistence & infrastructure — repository/schema/migration/concurrency, and undiagnosed ops

Bugs in `DocumentRepository`/`DocumentNodeRepository`, the schema/migrations, or the dev environment itself — not text parsing, not vbpl.vn's data.

### 4. Citation collision: documents silently overwritten or permanently blocked

|                         |                                                                                                                                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | ✅ Resolved — 2026-08-01 (tier 2), 2026-08-03 (tier 1); 70 of 74 confirmed documents are a deliberate won't-fix, noted below                                                                                                                                     |
| **Found**         | Rechecking vbpl.vn Luật/Bộ luật coverage against Postgres; recurred identically on tier 1 (Hiến pháp)                                                                                                                                                        |
| **Docs affected** | 74 — 70 tier 2 (Luật/Bộ luật/Nghị quyết), 4 tier 1 (Hiến pháp)                                                                                                                                                                                            |
| **DB impact**     | A later "Không số" document's sync silently overwrote an earlier one's `document` row (title, dates, `raw_source`, cascaded `document_node` tree); 69 documents were structurally unable to ever be stored |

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
| **Found**         | Tier-1 (Hiến pháp) pass, syncing `52/VBHN-VPQH` (the consolidated current Hiến pháp text) |
| **Docs affected** | 1 confirmed live; generalizable to any "Văn bản hợp nhất" document                         |
| **DB impact**     | None — the throw happened before any write, so the failure was clean, just blocking           |

**Root cause:** a "Văn bản hợp nhất" (consolidated text compiled by an office, not promulgated by a legislative body) has no "Ngày ban hành" row on its attributes tab — only "Ngày ký xác thực" (certification date). `document.enactedDate` is `NOT NULL`, and the repository's guard for a missing date was a plain uncaught `throw`, surfacing as a 500 with no domain-specific message.

**Fix:** `parseAttributes` now falls back to "Ngày ký xác thực" when "Ngày ban hành" is absent — a no-op for every other document type.

**Related, noted but never separately tracked as open work (search-only, not a data-correctness issue):** `documentTypes=["Hiến pháp"]` reliably returns `total: 0` despite 6 real matching documents existing (worked around via direct sitemap URLs); `keyword`-based search returns the same fixed result set regardless of keyword content. Neither has been root-caused, and neither ever got its own tracked entry — noted here only because it surfaced during this section's investigation.

**Example:** `52/VBHN-VPQH` — synced successfully, `enactedDate` populated from "Ngày ký xác thực" (2025-07-21).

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
| **Status**        | ✅ Resolved — 2026-08-07, migration `0007_add_missing_fk_indexes.sql`                                 |
| **Found**         | Running §13's re-sync — a single 1,636-node document's delete step was still running after 3+ minutes |
| **Docs affected** | None directly — performance only                                                                       |
| **DB impact**     | None — additive indexes only                                                                           |

**Root cause:** 5 FK columns (`document_node.document_id`/`parent_id`/`superseded_by_node_id`, `document_reference.source_node_id`/`target_node_id`) had no supporting index. Every `syncNodes()` delete paid for both an unindexed `WHERE` lookup and Postgres's own per-row referential-integrity check — each a full sequential scan of a 507K-row table.

**Fix:** migration `0007` adds plain B-tree indexes on all five columns. Confirmed live: the same 1,636-node document dropped from 3+ minutes to under 9 seconds.

**Aside, noted but never separately tracked as open work:** `drizzle-kit generate` is currently unusable for a clean diff due to pre-existing journal/snapshot drift found while adding this migration (this migration was hand-written and applied via `psql` instead) — worth fixing before the next schema change needs a generated migration, but not tracked as its own item since it surfaced only as a side note here.
