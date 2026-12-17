# `document_node` parser: edge case reference

**Status: living reference, not an incident log.** This catalogs the real-world document shapes `document-node.parser.ts` has to handle, organized by *kind of edge case* rather than by discovery date. For the chronological incident history (when each was found, how many documents were affected, backfill counts over time), see [`law-index-flagged-documents.md`](law-index-flagged-documents.md) — most entries below cross-reference the `§` section there. Entries 13–15 were found through the VLM/Stage-B document-processing evaluation (`sandbox/extract-tool-resilience/`), not a law-index backfill pass, and are not yet in that file's numbering.

**Status legend:**

| Symbol | Meaning |
| --- | --- |
| ✅ Handled | The parser has explicit logic for this shape. |
| ⚠️ Known gap | Confirmed real on at least one live document; not yet handled — content is lost or mis-structured silently, with no exception raised. |

**The backstop underneath everything:** `dedupeOrdinal` (`document-node.parser.ts`, ~line 302) suffixes any sibling whose `ordinal` collides with one already open at that level — guarantees `(document_id, path, node_type)` uniqueness corpus-wide regardless of cause. It never fixes tree *shape* or un-merges content onto the wrong node; it only guarantees two different things don't collide at the same database path. Every case below either gets a real, shape-level fix or falls through to this backstop as the last line of defense.

---

## At a glance

| # | Edge case | Status | Example |
| --- | --- | --- | --- |
| [1](#1-điều-heading-punctuation-varies) | Điều heading punctuation varies (bare, colon, or period) | ✅ Handled | `04/1998/QH10` |
| [2](#2-khoản-separator-is-a-hyphen-not-a-period-in-some-pre-1990s-documents) | Khoản separator is a hyphen, not a period, in some pre-1990s documents | ✅ Handled | `73-CP` |
| [3](#3-flattened-table-rows-misread-as-khoản) | Flattened table rows misread as Khoản | ✅ Handled | `17/2006/NQ-CP`, `20/2006/NQ-CP` |
| [4](#4-table-header-vocabulary-triggers-blanket-suppression) | Table-header vocabulary triggers blanket suppression | ✅ Handled | `20/2006/NQ-CP` |
| [5](#5-phụ-lục-that-doesnt-call-itself-phụ-lục) | Phụ lục that doesn't call itself "Phụ lục" | ✅ Handled | `46/2026/TT-BXD` |
| [6](#6-signature-block-with-no-tmktthay-mặt-prefix) | Signature block with no `TM./KT./THAY MẶT` prefix | ✅ Handled | `128/2020/QH14` |
| [7](#7-un-modeled-outer-list-grouping-abc-or-iiiiii) | Un-modeled outer list grouping (A./B./C. or I./II./III.) | ⚠️ Known gap | `174-CP`, `487-NQ/QHK4`, `55-CP` |
| [8](#8-quoted-citation-text-carrying-the-target-documents-own-numbering) | Quoted citation text carrying the target document's own numbering | ✅ Handled | (corpus-wide, §7/§12c) |
| [9](#9-amendment-annotation-duplicates-or-reorders-content) | Amendment annotation duplicates or reorders content | ✅ Handled | `47/2024/QH15`, `133/2016/NĐ-CP` |
| [10](#10-dđ-ordinal-pair-corrupted-by-vbplvns-own-digitization) | `d)`/`đ)` ordinal pair corrupted by vbpl.vn's own digitization | ✅ Handled | `113/2025/NĐ-CP` |
| [11](#11-nfdnfc-unicode-variants-of-the-same-diacritic-text) | NFD/NFC Unicode variants of the same diacritic text | ✅ Handled | 171 documents corpus-wide |
| [12](#12-repeated-phụ-lục-header) | Repeated Phụ lục header | ✅ Handled | (Phase 0 audit) |
| [13](#13-cross-reference-sentence-line-wraps-onto-a-line-starting-with-điều-n) | Cross-reference sentence line-wraps onto a line starting with "Điều N" | ✅ Handled | `107/2016/QH13` |
| [14](#14-resolution-body-with-no-điều-wrapper-at-all) | Resolution body with no `Điều` wrapper at all | ⚠️ Known gap | `263/2025/QH15` |
| [15](#15-annex-title-vocabulary-didnt-cover-biểu-thuế) | Annex title vocabulary didn't cover "Biểu thuế" | ✅ Handled | `107/2016/QH13` |
| [16](#16-signature-title-pattern-matched-a-quyết-địnhs-own-letterhead-instead-of-a-closing-signature) | `SIGNATURE_TITLE_PATTERN` matched a Quyết định's own letterhead instead of a closing signature | ✅ Handled | `16/2013/QĐ-TTg` |

---

## 1. Điều heading punctuation varies

| | |
| --- | --- |
| **Status** | ✅ Handled |
| **Pattern** | `DIEU_KHOAN_PATTERN`, `document-node.parser.ts:108` |
| **Example** | `04/1998/QH10` — 0 nodes → 37 nodes once fixed |
| **History** | [`law-index-flagged-documents.md` §2](law-index-flagged-documents.md#2-điều-header-without-a-period--zero-nodes) |

Older "Luật sửa đổi, bổ sung" amendment laws (spot-checked 1997–2014) write a bare `"Điều 1"`, `"Điều 1: <heading>"`, or `"Điều 1 <heading>"` — punctuation after the number is never guaranteed. The separator is optional (`[.:]?`), not required. Trade-off, accepted deliberately: this makes an inline cross-reference that *starts* a line (`"Điều 5 của Luật này quy định..."`) marginally more likely to false-match — see #13 below, where that trade-off's cost showed up for real.

---

## 2. Khoản separator is a hyphen, not a period, in some pre-1990s documents

| | |
| --- | --- |
| **Status** | ✅ Handled |
| **Pattern** | `KHOAN_PATTERN`, `document-node.parser.ts:119` |
| **Example** | `73-CP` — `"2- Những người nước ngoài..."`, `"3- Những đối tượng..."` |
| **History** | [`law-index-flagged-documents.md` §19](law-index-flagged-documents.md#19-some-older-documents-use-a-hyphen-instead-of-a-period-as-the-khoản-separator) |

Both the period and hyphen forms are accepted, but the hyphen alternative requires at least one trailing space — otherwise an inline number range (`"3-4 người"`) would misread as a fake Khoản 3. Unrecognized before this fix, the whole Khoản heading silently failed to match and its content (including its own Điểm list) got absorbed into the still-open previous Khoản.

---

## 3. Flattened table rows misread as Khoản

| | |
| --- | --- |
| **Status** | ✅ Handled |
| **Function** | `looksLikeTableFragment`, `document-node.parser.ts` |
| **Example** | `17/2006/NQ-CP`; `20/2006/NQ-CP` — `"1.1.1\tĐất trồng cây hàng năm\t58.745,60\t..."` |
| **History** | [`law-index-flagged-documents.md` §12b](law-index-flagged-documents.md#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes) |

Embedded data tables (land-use statistics, tax brackets, tariff schedules) get flattened to plain text by the vbpl.vn scrape, and their numeric cells (`"3.451"`, Vietnamese thousands-separator) or decimal codes (`"1.2.2"`) match `KHOAN_PATTERN`'s `<digits>.` shape. Detected two ways: a raw tab character in the line (real Vietnamese prose from this source is never tab-separated), or a `KHOAN_PATTERN` match whose captured remainder is pure digits/punctuation. Either signature suppresses the line into inert body text on the currently-open node rather than opening a fake Khoản.

Refined for congbao's PDF text layer ([§38/§39](law-index-flagged-documents.md#38-a-wrapped-amount-at-a-line-start-100000000-đồng--read-as-khoản-100)): a line starting with thousands groups (`"100.000.000 đồng đối với …"`) is suppressed even with text after the number, and a tabbed line still opens a Khoản when `isTabbedKhoanProse` finds a plain `"N. "` marker that is next in order and tabs that look like justification, not columns.

Confirmed live on `20/2006/NQ-CP`, `Điều 1` and `Điều 2`: a land-use-classification table nested up to 4 levels deep (`2.2.4.10`) gets fully suppressed with zero fake-node collisions — but the entire table (4 separate sub-tables in `Điều 1` alone) collapses into one undifferentiated text blob with no column/row structure recoverable. Same document also has a real scrape-corruption artifact independent of this parser: line 693 reads `"hứ tự"` instead of `"Thứ tự"` (missing the leading `T`), confirming vbpl.vn's own flattening is inconsistent even within one document — one table scrapes as tab-separated single-line rows, the next as one cell per line with no tabs at all.

---

## 4. Table-header vocabulary triggers blanket suppression

| | |
| --- | --- |
| **Status** | ✅ Handled (suppression only — no reconstruction) |
| **Function** | `isTableHeader`, `TABLE_HEADER_PATTERN`/`TABLE_HEADER_ABBREV_PATTERN`, `document-node.parser.ts:210-220` |
| **Example** | `20/2006/NQ-CP` |
| **History** | [`law-index-flagged-documents.md` §12b](law-index-flagged-documents.md#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes) |

A standalone header-row line (`"Thứ tự"`, `"Đơn vị tính"`, `"Số thứ tự"`, `"Loại đất"`, `"Bậc"`, or case-sensitive `"STT"`/`"TT"`) flips an `inTable` flag; every subsequent line — regardless of shape — gets appended as inert text onto whichever node is currently open, until the next container-boundary heading (Chương/Điều/Mục) resets the flag. Vocabulary harvested from real affected documents, not exhaustive — a table using none of these words falls through to the `dedupeOrdinal` backstop instead (uniqueness-safe, not actually suppressed).

This is a total trade-off, not a partial one: on `20/2006/NQ-CP`, `Điều 1` (4,954 chars, 4 separate sub-tables) and `Điều 2` (7,125 chars, ~1,900 raw source lines) both collapse to a single node with **zero** children each — column headers, row nesting, and the fact that `Điều 1` contained 4 distinct tables are all unrecoverable from the stored structure, only from re-parsing the literal words in `text_content`.

---

## 5. Phụ lục that doesn't call itself "Phụ lục"

| | |
| --- | --- |
| **Status** | ✅ Handled |
| **Pattern** | `ANNEX_RESTART_PATTERN`, `document-node.parser.ts:163` |
| **Example** | `46/2026/TT-BXD` — a ~145KB QCVN annex, 0% → 96% captured |
| **History** | [`law-index-flagged-documents.md` §1](law-index-flagged-documents.md#1-annex-content-dropped-by-footer-strip-logic) |

A QCVN technical standard or a "Biểu số"/"Mẫu số" report-form annex attached after the signature block doesn't always say "Phụ lục" — it may restate the Quốc hiệu header, or open with a standalone `"QCVN 01:2026/BXD"`-style code line. Both are recognized as re-open triggers once already in footer-suppression mode. Anchored to match the *whole* line, not a prefix — the same phrase appearing mid-sentence in real annex prose (e.g. a QCVN self-citation) does not re-trigger.

---

## 6. Signature block with no `TM./KT./THAY MẶT` prefix

| | |
| --- | --- |
| **Status** | ✅ Handled |
| **Pattern** | `SIGNATURE_TITLE_PATTERN`, `document-node.parser.ts:194` |
| **Example** | `128/2020/QH14` — `"CHỦ TỊCH QUỐC HỘI"` / `"Nguyễn Thị Kim Ngân"`, no prefix at all |
| **History** | `sandbox/extract-tool-resilience/DOCLING_VLM_REPORT.md`, found via the VLM pipeline evaluation (not a law-index backfill pass) |

The standard footer trigger (`FOOTER_START_PATTERN`: `"Nơi nhận:"` / `"TM./KT. <title>"` / `"THAY MẶT"`) doesn't fire for a Nghị quyết signed directly by a body head with no delegation chain — content goes straight from the last substantive Khoản to a standalone all-caps title line, then the signer's name. Missing this meant footer-suppression never engaged: the signature line *and every table after it* (4 appendix tables, in the confirmed case) silently accumulated as plain text onto the last real Khoản instead of being isolated. Only `"CHỦ TỊCH QUỐC HỘI"` is directly confirmed against real content; sibling titles (Chủ tịch nước, Thủ tướng, Bộ trưởng, Tổng thư ký, etc.) are a documented, honest extrapolation, not independently confirmed.

---

## 7. Un-modeled outer list grouping (A./B./C. or I./II./III.)

| | |
| --- | --- |
| **Status** | ⚠️ Known gap |
| **Pattern detected, not fixed** | `GROUP_MARKER_PATTERN`, `document-node.parser.ts:241` |
| **Example** | `174-CP` (categories A–G, skipping F); `487-NQ/QHK4` (1974) and `55-CP` (1993, still `con_hieu_luc`) — roman-numeral industry categories, each restarting its own `"1./2./3."` list |
| **History** | [`law-index-flagged-documents.md` §17](law-index-flagged-documents.md#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket) |

Some older tax/administrative decrees group Khoản-numbered content under a category heading the parser has no concept of at all — a single uppercase letter or a roman numeral, separator either a period or (confirmed on `487-NQ/QHK4`'s own attached tax schedule) a hyphen. The *first* group's numbered list parses as real structure; every group after it collides with the first and falls through to the `dedupeOrdinal` backstop — suffix-unique in the database, but the category grouping itself is invisible in the tree.

---

## 8. Quoted citation text carrying the target document's own numbering

| | |
| --- | --- |
| **Status** | ✅ Handled (suppression, not nested reconstruction — a deliberate scope decision) |
| **Pattern** | `CITING_VERB_PATTERN`/`isCitingColon`, `document-node.parser.ts:243-258` |
| **History** | [`law-index-flagged-documents.md` §7](law-index-flagged-documents.md#7-quoted-multi-khoản-replacement-text-mis-nested) / [§12c](law-index-flagged-documents.md#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes) |

A citing sentence (`"sửa đổi, bổ sung ... như sau:"`, or — broadened — any citing verb before a colon, even without "như sau") followed by a quoted block on the *next* line carries the **target** document's own Điều/Khoản numbering, independent of and colliding with the citing document's own structure. Both straight (`"`) and curly (`" "`) quote marks are tracked via `updateQuoteDepth` (`document-node.parser.ts:285`). The citing-verb check is a cheap safety margin, not the real gate — the actual trigger is a quote character genuinely on the next line; a false match here costs nothing since it just falls through to normal parsing. Deliberate scope decision: suppressed as inert text on the citing document's own node, not reconstructed as its own nested sub-tree — full nested reconstruction was explicitly ruled out as a non-goal.

---

## 9. Amendment annotation duplicates or reorders content

| | |
| --- | --- |
| **Status** | ✅ Handled |
| **Set** | `AMENDMENT_ANNOTATION_LINES`, `document-node.parser.ts:280` |
| **Example** | `47/2024/QH15` (misplaced amendment content); `133/2016/NĐ-CP` (repealed Điểm a) |
| **History** | [`law-index-flagged-documents.md` §15](law-index-flagged-documents.md#15-vbplvns-điều-khoản-được-sửa-đổi-bổ-sung-amendment-annotation-rendering-duplicates-and-reorders-khoản-content--a-5th-distinct-cause-of-the-12-symptom-found-via-the-opensearch-projector) |

vbpl.vn's own `"Điều khoản được sửa đổi, bổ sung"` / `"Điều khoản được bãi bỏ"` annotations sometimes precede content whose real position belongs to an *earlier* Điều but got linearized into the scrape right after a *later* Điều's real content — a document-ordering artifact in the source, not something this project's extraction introduced. Deliberately narrow fix: only suppresses a Khoản that would actually collide with an existing sibling, and only when immediately preceded by this exact annotation line. A correctly-placed annotated Khoản — the overwhelming majority — is unaffected.

---

## 10. `d)`/`đ)` ordinal pair corrupted by vbpl.vn's own digitization

| | |
| --- | --- |
| **Status** | ✅ Handled |
| **Example** | `113/2025/NĐ-CP` — 5 separate occurrences in one document |
| **History** | [`law-index-flagged-documents.md` §18](law-index-flagged-documents.md#18-vbplvns-digitized-text-sometimes-garbles-the-dđ-ordinal-pair-specifically) |

vbpl.vn's own digitized text specifically garbles this one ordinal pair — a duplicated `d)` where an `đ)` should be, or the reverse. Confirmed across 23+ documents.

---

## 11. NFD/NFC Unicode variants of the same diacritic text

| | |
| --- | --- |
| **Status** | ✅ Handled |
| **Example** | 171 of 3,338 documents corpus-wide (5.1%) |
| **History** | [`law-index-flagged-documents.md` §16](law-index-flagged-documents.md#16-some-documents-scraped-text-is-unicode-nfd-instead-of-nfc-silently-breaking-every-diacritic-pattern-match) |

Some documents' scraped text arrives as Unicode NFD (decomposed — base letter + combining diacritic mark) instead of NFC (precomposed) — visually identical, but every diacritic-sensitive pattern match in the parser silently fails on NFD input since it's a different byte sequence. Confirmed via `normalize(fullText, NFC) <> fullText`; only 38 of the 171 had a *visible* symptom (a collision), the rest had no detectable symptom at all until normalized.

---

## 12. Repeated Phụ lục header

| | |
| --- | --- |
| **Status** | ✅ Handled |
| **History** | [`law-index-flagged-documents.md` §12](law-index-flagged-documents.md#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes) (cause "a" of the original Phase 0 audit) |

A Phụ lục header appearing twice in the scraped text produced two colliding sibling nodes. One of the three original causes found in the Phase 0 duplicate-path audit (636 documents originally scoped); resolved alongside causes b (this file's #3) and c (#8).

---

## 13. Cross-reference sentence line-wraps onto a line starting with "Điều N"

| | |
| --- | --- |
| **Status** | ✅ Handled — fixed at the source, not in the parser |
| **Example** | `107/2016/QH13` (Luật Thuế xuất khẩu, thuế nhập khẩu) |
| **Found** | 2026-08-17, verifying VLM/Stage-B pipeline output (`sandbox/extract-tool-resilience/outputs/VLM/`) against the source PDF |

A completely ordinary sentence — `"...theo quy định tại khoản 1 Điều 5 và khoản 1\nĐiều 6 của Luật này."` — happens to wrap so that `"Điều 6"` lands at the start of its own physical line. `DIEU_KHOAN_PATTERN` anchors only to line-start (`^Điều\s+(\d+)`), not sentence-start, so it reads this as a second, duplicate `Điều 6` heading. This exact risk was predicted and explicitly accepted in the code comment for #1 above ("a false match on a line that happens to *start* with an inline 'Điều N' cross-reference... marginally more likely... Accepted for now") — this is that trade-off materializing on a real, in-corpus document.

**Consequence, confirmed against the source:** the false match cascades. Everything from that point on — the real `Điều 7` ("Thuế đối với hàng hóa nhập khẩu áp dụng hạn ngạch thuế quan"), `Điều 8`, `Điều 9` ("Thời hạn nộp thuế"), `Điều 10` ("Nguyên tắc ban hành biểu thuế, thuế suất"), `Điều 11` ("Thẩm quyền ban hành biểu thuế, thuế suất"), and the genuine 211-row HS-code tariff appendix — all merge into one node ultimately typed `phu_luc`, `heading: null`, 61,452 characters. The tariff table's own numeric content, once inside that blob, is byte-for-byte correct (spot-checked rows 203–211 against the source scan, including `rowspan` cells) — this bug corrupts tree *structure*, not table *content*. But 5 real, substantive Điều of tax law end up mislabeled as appendix material rather than normative articles, which would bias any downstream chunking/retrieval that treats `phu_luc` differently from `dieu`/`khoan`.

**Fix, applied at the VLM prompt, not the parser:** the root cause is the transcription step reproducing the *printed page's* line-wrap as if it were a real line break. `scripts/run_vlm_scale_test.py`'s `PROMPT` was changed from "preserve the page's own natural line breaks... exactly where it breaks on the page" to an explicit instruction to rejoin every printed line-wrap within one logical sentence/paragraph into a single output line, only breaking at a real Điều/Khoản/Điểm or paragraph boundary — naming this exact `"Điều 6 của Luật này"` shape as an example of what must not end up as its own line. Deliberately not patched in the parser itself: `DIEU_KHOAN_PATTERN` still can't distinguish a line-start from a sentence-start, so any other source that reproduces print-layout line-wraps (a different VLM prompt, a different OCR tool) would still hit this. The parser-side risk is documented, not eliminated.

**Re-verified 2026-08-17** by re-transcribing `107/2016/QH13` with the fixed prompt and re-running the real `parseDocumentBody()` against it: all 22 Điều now recovered correctly (previously 6), across all 5 Chương, with correct nested Khoản/Điểm throughout. Fixing this unmasked #15 below — see that entry.

---

## 14. Resolution body with no `Điều` wrapper at all

| | |
| --- | --- |
| **Status** | ⚠️ Known gap |
| **Example** | `263/2025/QH15` — "Về tiếp tục thực hiện các nghị quyết của Quốc hội khóa XIV và khóa XV về giám sát chuyên đề và chất vấn" |
| **Found** | `sandbox/extract-tool-resilience/DOCLING_VLM_REPORT.md`; independently confirmed against the transcript in this conversation |

This Nghị quyết's entire substantive body sits as bare numbered items directly under `"QUYẾT NGHỊ:"` — `"1. Quốc hội ghi nhận, đánh giá cao nỗ lực của Chính phủ..."`, later subdividing into `"2.1. Lĩnh vực tài chính"`, `"2.2. Lĩnh vực ngân hàng"`, etc. — with no `Điều` wrapper anywhere in the document. `KHOAN_PATTERN` is only ever checked while the parser is already inside an open `Điều`/`Khoản`/`Điểm` container (`document-node.parser.ts`, main loop, `stackTopLevel` check around line 904); since this document never opens one, every one of these lines falls through to the final "no container open, nowhere to attach" case and is silently dropped.

**Confirmed exact scope:** transcript lines 25–319 (295 lines) — the entire operative resolution body — never made it into the tree. `PHỤ LỤC` starts at line 320 and *does* parse correctly (Phụ lục-detection doesn't require an open container the way Khoản-detection does), which is why the resulting tree isn't literally empty — it contains exactly one `phu_luc` node and nothing else. No exception is raised; the only symptom is a tree with zero `dieu` nodes for a document type that should have them.

**Not yet fixed.** Unknown how common this shape is corpus-wide — found once in a 50-document sample, not systematically surveyed. Worth deciding whether to extend the parser with a fallback for bare-numbered `"QUYẾT NGHỊ:"` bodies, or at minimum flag documents matching this shape for manual review rather than silently under-indexing them.

---

## 15. Annex title vocabulary didn't cover "Biểu thuế"

| | |
| --- | --- |
| **Status** | ✅ Handled |
| **Pattern** | `ANNEX_RESTART_PATTERN`, `document-node.parser.ts:163` |
| **Example** | `107/2016/QH13` — `"BIỂU THUẾ XUẤT KHẨU"` |
| **Found** | 2026-08-17, immediately after fixing #13 above — masked by it until then |

A second annex-title shape, distinct from #5: this Luật's tariff-schedule appendix is headed `"BIỂU THUẾ XUẤT KHẨU"` / `"BIỂU THUẾ NHẬP KHẨU ƯU ĐÃI"` — neither literal `"Phụ lục"` nor any of `ANNEX_RESTART_PATTERN`'s existing vocabulary (`"Biểu số"`/`"Biểu mẫu"`/`"Mẫu số"`/`"QCVN"`/`"TCVN"`). Before #13 was fixed, this never mattered — the tariff table was already (mis-)captured earlier via the line-wrap bug, so the parser never actually reached the real signature block or the real annex heading. Once #13's fix let the document flow correctly to its true end, the real signature block (`"CHỦ TỊCH QUỐC HỘI"`, no prefix — same shape as #6) correctly engaged footer-suppression for the first time, but `"BIỂU THUẾ XUẤT KHẨU"` didn't match anything that re-opens it — so the entire ~61,000-character tariff table was silently dropped instead. A genuine regression relative to the buggy-but-present old output, caught immediately by re-running the tree comparison rather than assuming the #13 fix was a strict improvement.

**Fix:** added `Biểu\s+thuế\s*.{0,40}` as a new alternative in `ANNEX_RESTART_PATTERN`. Deliberately *not* reusing the same alphanumeric-code suffix shape as the `QCVN`/`TCVN`/`Biểu số` alternatives (`[\dA-ZĐ][\dA-ZĐ.:/-]*`) — these tariff titles are full Vietnamese phrases (`"... ƯU ĐÃI ĐẶC BIỆT"`), not codes, so the generic capped-trailing-text shape already used by `TABLE_HEADER_PATTERN` elsewhere in this file fits better.

**Re-verified 2026-08-17:** re-parsing the same fixed transcript recovered a single `phu_luc` node (40,285 chars) spanning the complete tariff schedule through to the document's true final line, cleanly separated from the now-correctly-recovered `Điều 7`–`Điều 22`. All 53 existing parser tests still pass (`npm test -- document-node.parser`).

---

## 16. `SIGNATURE_TITLE_PATTERN` matched a Quyết định's own letterhead instead of a closing signature

| | |
| --- | --- |
| **Status** | ✅ Handled |
| **Pattern** | `SIGNATURE_TITLE_PATTERN`, `document-node.parser.ts:219` |
| **Example** | `16/2013/QĐ-TTg` — 1 opaque `phu_luc` node (whole document) → 3 `chuong` nodes, `dieu`/`khoan` correctly nested |
| **Found** | 2026-09-08, tier-5/tier-6 pipeline evaluation (100% of that sample's tier-6 "cấu trúc lạ" rejects) — [`law-index-resolved-documents.md` §28](law-index-resolved-documents.md#28-signature_title_pattern-collided-with-a-quyết-định-của-thủ-tướng-chính-phủs-own-letterhead-line-1--effectively-every-tier-6-document-affected) |

Every Quyết định của Thủ tướng Chính phủ's letterhead (line 1 of the document) reads exactly `"THỦ TƯỚNG CHÍNH PHỦ"` — an exact match for `SIGNATURE_TITLE_PATTERN`'s `"THỦ TƯỚNG(\s+CHÍNH\s+PHỦ)?"` alternative, which was written to catch the *closing* "(signed) Thủ tướng" line instead. With no positional check, line 1 alone flipped `inFooter` true before a single Chương/Điều was ever parsed; the very next line (the standard Quốc hiệu header, `"CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM"`) then matched `ANNEX_RESTART_PATTERN`'s first alternative (see #5 above) and reopened the entire real body — Chương/Điều headings included — as one opaque `phu_luc` node. Gate 3 rejected the result outright (`"0 Điều node found"`), even though the underlying OCR text was clean and correctly transcribed every `Điều N.` heading (confirmed via a direct, parser-independent `document-processor` `/extract` call on the same source PDF). Nghị định (letterhead `"CHÍNH PHỦ"` alone) and Luật/Nghị quyết (letterhead `"QUỐC HỘI"`) never collide with this pattern, which is why this was invisible to every prior evaluation pass and hit tier 6 specifically.

**Fix:** `FOOTER_START_PATTERN`/`SIGNATURE_TITLE_PATTERN` detection is now gated on at least one real structural node already being open (`stack.length > 0 || roots.length > 0`) — a genuine closing signature can only legitimately follow real substantive content, so this separates "top of document" from "true closing signature" for any current or future letterhead/signature-title collision, without enumerating specific phrases.

**Verified:** 1 new parser test reproducing the exact letterhead-then-signature shape; 71/71 parser tests and 761/761 full server suite pass. Confirmed end-to-end against the real `test-legal-agent` stack: all 16 of the sample's affected citations re-synced with `force: true` after rebuilding the `server` image — 16/16 now reach `index_scope: 'full'` (was 0/16).
