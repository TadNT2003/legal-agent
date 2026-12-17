# Report: `text-extract-evaluation` sandbox — summary across four extraction tools

**Report timestamp: 2026-08-14, 16:48 (UTC+7) / 09:48 UTC.**

> **Vietnamese version:** [2026-08-14-text-extract-evaluation-summary.vi.md](2026-08-14-text-extract-evaluation-summary.vi.md). This English version is canonical — prefer it where the two diverge. Section (§) numbering is 1:1 across both.

This is a decision-oriented summary of `sandbox/text-extract-evaluation/` — the original evaluation of four candidate PDF/DOCX/RTF/DOC → Markdown converters (docling, markitdown, pdf-inspector, MinerU) for the proposed chinhphu.vn+OCR fallback pipeline, run across 56 real `laws/` documents. This was the **first** of the two extraction-tool sandboxes: its recommendations were later re-tested at much larger scale in `sandbox/extract-tool-resilience/` (see §5 and [2026-08-14-extract-tool-resilience-summary.md](2026-08-14-extract-tool-resilience-summary.md)). Full technical detail, methodology, and evidence for every claim below already lives in `sandbox/text-extract-evaluation/REPORT.md` (linked in §6) — this document exists so the overall picture doesn't require reading that report in full.

---

## 1. At a glance

| Entry | Role | Vietnamese OCR | Reliability | Verdict |
| --- | --- | --- | --- | --- |
| pdf-inspector | Router / primary for non-OCR content | N/A — never attempts OCR | 0 failures across 52 attempts | ✅ Recommended primary router |
| markitdown | `.docx` extractor | N/A — never attempts OCR | 0 crashes across 56 attempts, but 2 silent-failure modes | ✅ Recommended primary for `.docx` only |
| MinerU | OCR-capable converter | Broken, no fix path (hardcoded language enum, no swappable OCR engine) | 14/14 (100%) complete, 0 crashes | ❌ Not recommended — reliable but architecturally can't fix Vietnamese OCR |
| docling (default, RapidOCR) | OCR-capable converter | Broken (no Vietnamese in RapidOCR's language list) | 5/14 (36%) show content loss, 3/14 (21%) lose >50% silently | ❌ Not recommended alone — fast but silently unreliable |
| docling + EasyOCR(vi), whole-document | OCR fallback attempt | Fixed — correct diacritics | Crashed (`std::bad_alloc`) on the one document tested | ❌ Dead end as tested |
| docling + EasyOCR(vi), page-by-page | OCR fallback | Fixed — correct diacritics, one word-order bug remains open | 295/295 pages complete across 11 documents, 0 crashes | ✅ Recommended OCR fallback |

**Bottom line at the time:** this corpus is 92%+ scanned Vietnamese PDF, so "does this produce correct Vietnamese text and actually finish" was the decisive axis — and only docling + EasyOCR(vi), run page-by-page, cleared both bars. pdf-inspector and markitdown aren't competing for that role; they own the smaller slice of documents that don't need OCR at all.

---

## 2. What this sandbox tested and why

The chinhphu.vn+OCR fallback proposal needed a converter for anything not already covered by the primary vbpl.vn crawl path. Four tools were tested across 56 documents (6 hand-picked for format diversity, 50 sampled specifically for PDF depth). The most consequential discovery wasn't about any one tool — it was about the corpus itself: 92.2% of valid PDF samples came back "fully scanned," with year not predicting it (a 2025-dated law scanned exactly like a 2013 one). Since Vietnamese diacritics are semantically load-bearing (`ma`/`má`/`mà`/`mã`/`mạ` are five different words), a tool that reliably completes but produces wrong diacritics is not actually more useful than one that's unreliable — both were non-starters for this corpus's dominant case.

---

## 3. Per-tool summary

**pdf-inspector — free, reliable, correctly refuses to guess.** Zero failures across 52 attempts, sub-100ms per document, and it correctly detects "needs OCR" and returns nothing rather than fabricating content. One real risk found even at this small scale: its heuristic table detector produced a garbled, misaligned table on plain two-column prose in one document — but the `is_complex_layout` flag it already computes correlated 4-for-4 with the cases that showed garbling, giving a free gating signal.

**markitdown — accurate for `.docx`, broken for everything else it touches.** Zero crashes across all 56 attempts, but two silent-failure modes: scanned PDFs return `status: ok` with 0 characters and no error, and RTF input (both a genuine `.rtf` sample and a mislabeled file) gets dumped as raw, unparsed `{\rtf1\ansi...}` control-code source reported as successfully extracted text. Scoped down to `.docx` only, where it was accurate and fast in every test.

**MinerU — the most reliable OCR engine tested, and a dead end anyway.** 14/14 documents completed with zero crashes, including 65-page files — genuinely the most robust default OCR tool tested. But its Vietnamese support is broken the same way docling's default is (diacritics badly stripped), and confirmed by reading its source, there is no path to fix it: the language selector is a hardcoded 12-value enum with no Vietnamese option and no swappable-OCR-engine extension point, unlike docling's genuinely pluggable `EasyOcrOptions`/`RapidOcrOptions`/`TesseractOcrOptions`.

**docling (default) — fast but silently drops content.** Its bundled RapidOCR backend has no real Vietnamese support (tried `chinese`/`latin`/`en` language options, all badly stripped diacritics). Worse: it crashes (`std::bad_alloc`) on scanned documents beyond ~14-15 pages, and the crash is **silent** — it still reports `status: ok`, still writes a `.md` file, with no indication that whole pages were dropped. One 46-page document lost pages 14-46 entirely (26,371 characters captured vs. 97,394 from the same file via MinerU) with no error marker at all — the single most dangerous failure mode found in this evaluation, because it looks exactly like success.

**docling + EasyOCR(vi), whole-document — fixed the diacritics, made the crash worse.** Swapping EasyOCR in for RapidOCR fixed Vietnamese character accuracy (confirmed correct diacritics on completed pages) but crashed on the one 15-page document tested, producing zero usable output. A dead end as tested.

**docling + EasyOCR(vi), page-by-page — the recommended OCR fallback.** Chunking each document into sequential single-page `.convert()` calls (instead of one whole-document call) fixed the crash entirely: 295/295 pages completed across the full 11-document/295-page subset, including both documents that had specifically crashed under default docling. Diacritics stayed correct. One bug remained open: words displaced to the end of a line when a sentence wraps mid-line at a page boundary — a reading-order bug, not a character-recognition bug, confirmed unchanged at scale.

---

## 4. Cross-cutting findings, regardless of tool choice

- **The corpus is overwhelmingly scanned, not digital-native**, and this is a corpus fact, not a sampling artifact — 47/51 valid PDF classifications (92.2%) were fully scanned.
- **37% of the existing `laws/` corpus (`.doc` + `.rtf`) is untouched by every tool tested.** A LibreOffice-headless pre-conversion step is a prerequisite regardless of which OCR/extraction tool is chosen downstream — not installed or tested in this evaluation.
- **`document-node.parser.ts` is incompatible with every tool's Markdown output, the same way.** It's a line-based plain-text parser expecting a raw line starting literally with `"Điều"`/`"Chương"`; every tool tested prefixes headings with `#`/`##` instead. A preprocessing adapter (strip leading `#+\s*`) is required no matter which tool wins — not a differentiator between them.
- **A corpus data-quality bug**: one file (`43/2005/QH11`) is labeled `.pdf` but is actually raw RTF content — pdf-inspector's sniffer misidentified it as JSON, markitdown correctly identified it as RTF but then hit its own broken RTF handler.
- **A third failure mode beyond clean/scanned**: `74/2022/QH15` is classified "fully scanned" by pdf-inspector, yet has an embedded text layer that's already diacritic-stripped from a prior low-quality OCR pass — present but unusable, invisible to a naive "does it have text?" check, and something a tool that trusts any existing text layer (markitdown) would silently index as-is.

---

## 5. Follow-up: these recommendations were later re-tested at real scale

This evaluation's samples were small and opportunistic by its own admission (table-garbling checked on only 4 documents, `.docx` checked on only 1). `sandbox/extract-tool-resilience/` re-ran each recommendation at much larger scale — see [2026-08-14-extract-tool-resilience-summary.md](2026-08-14-extract-tool-resilience-summary.md) for the full picture. Highlights of what changed:

- **pdf-inspector's routing recommendation held**, but the table false-positive rate this evaluation flagged as a narrow risk (4-for-4 at n=4) turned out to affect roughly **1 in 3** clean digital documents at n=71 — a much bigger cost than this report's small sample suggested.
- **markitdown's `.docx`-only recommendation held on accuracy**, but a new structural problem emerged at scale: 97% of this project's actual `.docx` supply has its entire body trapped in a single table cell (a source-authoring artifact, not a markitdown bug) — not visible in this evaluation's single-document test.
- **The docling + EasyOCR(vi) page-by-page recommendation held**, and gained a serious new finding this evaluation's smaller, less table-dense sample never surfaced: table density strongly predicts Vietnamese diacritic failure (Pearson r = -0.641) on genuinely table-heavy documents.
- **A new candidate not considered here** — a self-hosted VLM pipeline using plain-text transcription plus this project's existing structure parser — was explored afterward as a possible alternative to the EasyOCR fallback.

---

## 6. Recommendations (as originally given)

1. **pdf-inspector as primary router** for anything not needing OCR — classify first, always; trust its markdown output directly when `pages_needing_ocr == 0` and `is_complex_layout == false`; don't trust table output blindly when `is_complex_layout == true`.
2. **markitdown as primary for `.docx` only** — its scanned-PDF and RTF failure modes disqualify it everywhere else.
3. **docling + EasyOCR(`lang='vi'`), page-by-page, as the OCR fallback** for anything that needs it. The open word-order bug has two untried, cheap fixes worth trying before anything custom: swap in `TesseractOcrOptions`, or re-sort text elements by bounding-box position before `export_to_markdown()`.
4. **Install and validate LibreOffice headless conversion** (`soffice --headless --convert-to docx`) for the 37% of the corpus (`.doc`/`.rtf`) no tool handles — as a persistent listener process, not a per-file spawn, and specifically verified against this corpus's legacy TCVN3/VNI-encoded documents before being trusted.
5. **Build the Markdown-heading-stripping adapter** for `document-node.parser.ts` before it can consume output from any of these tools — required regardless of which tool is chosen.

---

## Files

- [../../sandbox/text-extract-evaluation/REPORT.md](../../sandbox/text-extract-evaluation/REPORT.md) — full evaluation report
- [../../sandbox/text-extract-evaluation/REPORT.vi.md](../../sandbox/text-extract-evaluation/REPORT.vi.md) — Vietnamese version
- [2026-08-14-extract-tool-resilience-summary.md](2026-08-14-extract-tool-resilience-summary.md) — the follow-up, larger-scale re-evaluation summary
