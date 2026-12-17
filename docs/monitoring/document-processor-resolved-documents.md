# document-processor: resolved documents log

**Companion archive to [`document-processor-flagged-documents.md`](document-processor-flagged-documents.md)** — same split convention as `law-index-flagged-documents.md`/`law-index-resolved-documents.md`: a section moves here once it's fully resolved (its own Status line reads `✅ Resolved`, with no unresolved residual/footnote still being actively tracked). Section numbers are permanent IDs assigned once in the flagged-documents log and never reused or renumbered — a number's home file can change over time but the number itself doesn't. Companion CSV: [`document-processor-resolved-documents.csv`](document-processor-resolved-documents.csv).

---

## At a glance

| # | Issue | Docs | Impact |
| --- | --- | --- | --- |
| [1](#1-seal-self-report-misclassifies-a-seal-that-only-overlaps-the-signer-title-block-as-content) | VLM seal self-report says `CONTENT` for a seal that visually (and by the model's own successful transcription) only overlaps the signer's title block and signature | 1 confirmed | Fixed by prompt Revision 1 |
| [2](#2-seal-self-report-says-content-for-a-faint-seal-that-never-actually-touches-any-letter) | VLM seal self-report says `CONTENT` for a faint/partial seal impression positioned near a heading, whose ink never actually crosses any letterform | 2 confirmed | Fixed by prompt Revision 2 |
| [3](#3-seal-self-report-correctly-flags-content-for-a-seal-genuinely-overlapping-a-phụ-lụcs-content-area) | VLM seal self-report says `CONTENT` for a seal on a Phụ lục title page — flagged as a candidate false positive, confirmed correct on closer inspection | 1 confirmed correct (not a misfire) | No fix needed |

---

## 1. Seal self-report misclassifies a seal that only overlaps the signer-title block as `CONTENT`

**Status: ✅ Resolved — prompt Revision 1** (`document-processor/app/pipeline/prompt.py`'s `SEAL_MARKER_ADDENDUM`). Found during the tier-1/tier-2 catalog evaluation batch.

**Example:** `14/2017/QH14` (Luật quản lý, sử dụng vũ khí, vật liệu nổ và công cụ hỗ trợ), page 55 of 55 (the final "SAO Y BẢN CHÍNH" certified-copy page).

**What happened:** the page's official seal (VĂN PHÒNG CHỦ TỊCH NƯỚC) visually overlapped only two lines — "KT. CHỦ NHIỆM VĂN PHÒNG CHỦ TỊCH NƯỚC" / "PHÓ CHỦ NHIỆM THƯỜNG TRỰC" (the signer's title) and the "Giang Sơn" signature stroke — confirmed by rendering the page at 5x scale and visually inspecting the seal region directly. Điều 75 and Điều 76 (the page's actual substantive content) sat entirely above the seal, untouched. This was exactly the prompt's own definition of `SIGNATURE_ONLY` ("a seal overlaps only a signature / signer's name / signer's title — the routine, expected case in a document's final signer block"). The model nonetheless self-reported `[[SEAL:CONTENT]]`, which rejected the entire document per the all-or-nothing seal-reject policy.

**Not a transcription failure.** The page's own transcribed text (pulled from `document-processor`'s Redis checkpoint, independent of the final job-level reject) was complete and accurate — Điều 75, Điều 76, the full "Chương VIII ĐIỀU KHOẢN THI HÀNH" heading, and every certification/signer line including the exact text the seal overlapped, all present with nothing garbled or missing. The model read straight through the seal without any apparent difficulty; only its own classification of what the seal covered was wrong.

**Confirmed deterministic, not transient:** re-ran the exact same page (same render, same prompt, `temperature=0.0`) three independent times outside the normal pipeline. All three attempts returned the identical `[[SEAL:CONTENT]]` marker verbatim — ruling out retrying as a fix.

**Root cause:** a genuine VLM accuracy limitation in the self-report signal itself, not a code bug. The original wording's "a bare signature/title" phrasing for `SIGNATURE_ONLY` likely read as "a single short line only" to the model, so a multi-line title plus surrounding certification text (office name, "SAO Y BẢN CHÍNH", date/place line) tipped it into `CONTENT`.

**Fix:** extended `SIGNATURE_ONLY` to explicitly cover the whole final signer/certification block regardless of line count (name, multi-line title, signature stroke, and surrounding certification text), and narrowed `CONTENT` to specifically Điều/Khoản/Điểm text or a table cell. Added a tie-breaker toward `SIGNATURE_ONLY` on genuine uncertainty between the two.

**Verified:** re-ran the same page against the revised prompt three times — all three correctly returned `[[SEAL:SIGNATURE_ONLY]]`. Re-ran through the full pipeline via a real `crawl/citation` sync with `force: true`: `14/2017/QH14` resolved `index_scope: 'full'` in Postgres, with the same transcribed text as before.

**Known follow-ups, deliberately not blocking this resolution:** no secondary, independent seal-detection signal alongside the VLM's self-report (explicitly deferred in the implementation plan); no manual override/re-review path for whole-document seal rejects. This fix's own narrower `CONTENT` definition is also what led directly to discovering [§2](#2-seal-self-report-says-content-for-a-faint-seal-that-never-actually-touches-any-letter) below.

## 2. Seal self-report says `CONTENT` for a faint seal that never actually touches any letter

**Status: ✅ Resolved — prompt Revision 2** (`document-processor/app/pipeline/prompt.py`'s `SEAL_MARKER_ADDENDUM`). Found re-running the Revision-1-fixed prompt against a wider 46-document sample and manually inspecting every `CONTENT` reject it produced (8 total).

**Examples:** `176/2025/QH15` page 1 of 2 (a 2-page Nghị quyết) and `01/2026/QH16` page 15 of 16 (Luật Tiếp cận thông tin) — both self-reported `[[SEAL:CONTENT]]` for a faint, partial seal impression positioned near a heading ("QUYẾT NGHỊ:" on the first, "Chương IV / ĐIỀU KHOẢN THI HÀNH" on the second).

**What happened:** rendering each page at 5–8x scale and cropping tightly around the seal region showed the seal's own ink sitting entirely in the whitespace next to the heading — never actually crossing a single letterform in either case. Both headings read perfectly clearly, with visible gaps between the ink strokes of the mark and the text. Mechanistically different from §1: that one was a *solid* seal correctly touching text but misjudging which category the touched text belonged to; this one is a *faint/partial* mark not touching any text at all, misjudged as overlap purely on proximity to a heading.

**Not a transcription failure either.** Both pages' stored transcriptions (Redis checkpoint) were complete and correct, confirming nothing was actually obscured.

**Cross-check — the other 6 of 8 `CONTENT` rejects from the same sample were genuine, not more false positives:** `112/2024/QH15` p4 (seal obscures the promulgation date), `74/2022/QH15` p11 (seal obscures the annex number), `73/2018/QH14` p8 (seal sits directly on table-cell figures), `193/2025/QH15` p9, `80/2025/QH15` p19, `90/2025/QH15` p59 (all three: seal ink visibly cuts through body-text words mid-paragraph). All 6 confirmed by the same visual-inspection method — real ink crossing real letters, not just proximity. `CONTENT` itself wasn't over-firing in general, only for faint/partial marks specifically.

**Root cause:** the prompt's `CONTENT` condition didn't explicitly require confirming the seal's *own ink* crosses a letterform before concluding overlap — the model was evidently using "a seal-shaped mark is present somewhere near this text" as a proxy for "this text is obscured," which fails specifically for faint/partial impressions.

**Fix:** added an explicit first decision gate, before the `SIGNATURE_ONLY`/`CONTENT` distinction: does any seal's ink actually cross over and obscure a specific letter? Proximity — a mark that merely sits near, next to, or underneath a heading or line of text without its ink touching any letter — is explicitly called out as not counting as overlap, with a tie-break toward `NONE` when genuinely unsure whether ink touches a letter at all (distinct from the existing tie-break toward `SIGNATURE_ONLY`, which only applies once overlap itself is already confirmed).

**Verified:** re-ran all 9 known cases (both false positives from this section, the §1 false positive, and all 6 genuine `CONTENT` cases) against the revised prompt in one pass — 9/9 correct, zero regressions.

**DB impact:** neither `176/2025/QH15` nor `01/2026/QH16` had been re-synced through the full pipeline as of this fix (verified via a standalone script only) — both still sat as `index_scope: 'metadata_only'` in the test stack's Postgres pending a `force: true` re-sync.

## 3. Seal self-report correctly flags `CONTENT` for a seal genuinely overlapping a Phụ lục's content area

**Status: ✅ Info — no action needed.** Raised as a candidate (not yet confirmed either way) in [`docs/report/2026-09-10-document-processor-evaluation.md` §7](../report/2026-09-10-document-processor-evaluation.md#7-seal-classification-edge-case-investigated-342014qđ-ttg-p7-confirmed-correct-not-a-false-positive) during the tier-5/tier-6 catalog evaluation; this entry records the follow-up that closed it.

**Example:** `34/2014/QĐ-TTg` (Quyết định số 34/2014/QĐ-TTg Quy định Tiêu chuẩn xã, phường, thị trấn phù hợp với trẻ em), page 7 of 10 — the Phụ lục's own title page.

**What happened:** the page's "giáp lai" boundary stamp (a national-emblem seal deliberately stamped across the boundary between a Quyết định and its Phụ lục, certifying continuity and preventing page substitution) sits at the top of the page, near the Phụ lục's title heading (`"TIÊU CHÍ ĐÁNH GIÁ..."`) and the table immediately below it. A first look at a normal-resolution full-page render suggested the seal touched only the title heading — not any Điều/Khoản/Điểm text or table cell — which would have made `[[SEAL:CONTENT]]` a misclassification under the prompt's own narrowed `CONTENT` definition (see [§1](#1-seal-self-report-misclassifies-a-seal-that-only-overlaps-the-signer-title-block-as-content)/[§2](#2-seal-self-report-says-content-for-a-faint-seal-that-never-actually-touches-any-letter) above). This fell short of the letter-level confidence bar §1/§2 were held to (a 5–8x zoomed crop), so it was logged as an open candidate rather than a confirmed misfire.

**Resolution: confirmed correct, not a false positive.** Direct inspection of the source PDF (`34-2014.signed.pdf`, page 7 of 10, at 100% zoom) shows the seal's ink genuinely extending into the Phụ lục's own content area, not stopping at the title heading — the initial normal-resolution read understated the overlap. `[[SEAL:CONTENT]]` was correct as reported.

**No fix applied.** Unlike §1/§2, this was never a real misclassification, so `document-processor/app/pipeline/prompt.py` is unchanged. It also does not support adding a "touches a heading, not body text" carve-out alongside `SIGNATURE_ONLY` — the one case that prompted considering it turned out to be genuine content overlap.

**Scope not covered by this entry:** this closes only this one specific page. The tier-5/tier-6 sample's overall seal-over-content rate (85/344, 25%, vs. 8/81/10% for tier-1/2) is still not fully audited — see the evaluation report's §7/§8 for the still-open follow-up.
