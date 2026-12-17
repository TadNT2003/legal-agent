# Report: `extract-tool-resilience` sandbox — summary across four extraction tools

**Report timestamp: 2026-08-14, 16:29 (UTC+7) / 09:29 UTC.**

> **Vietnamese version:** [2026-08-14-extract-tool-resilience-summary.vi.md](2026-08-14-extract-tool-resilience-summary.vi.md). This English version is canonical — prefer it where the two diverge. Section (§) numbering is 1:1 across both.

This is a decision-oriented summary of `sandbox/extract-tool-resilience/` — four tool-specific reports that re-tested the extraction-pipeline recommendations from the earlier `sandbox/text-extract-evaluation/REPORT.md` at real scale, since that first evaluation's samples were small and opportunistic (a handful of documents per tool, one document for `.docx`). Full technical detail, methodology, and evidence for every claim below already live in each tool's own report (linked in §6) — this document exists so the overall picture doesn't require reading all four in full.

---

## 1. At a glance

| Tool | Role tested | Reliability | Key finding | Verdict |
| --- | --- | --- | --- | --- |
| pdf-inspector | Router / non-OCR extractor | 100/100 docs, 0 crashes | 31% of clean digital documents render a garbled fake table over ordinary prose | ✅ Keep as default router — but treat its table output as unverified |
| markitdown | `.docx` extractor | 60/60 docs, 0 crashes | Text/diacritics accurate throughout, but 97% of this project's actual `.docx` supply has its entire body trapped in one table cell (source-authoring artifact) | ✅ Character-accurate — needs a dedicated preprocessing step before structure parsing |
| docling + EasyOCR(vi) | OCR fallback (scanned PDFs) | 909/909 pages, 2 auto-recovered infra crashes | Diacritic correctness collapses as table density rises (Pearson r = -0.641); 34% of table-heavy sample severely degraded, 1 total failure | ✅ Still the reliable default for scanned content — gate table-dense pages for extra scrutiny |
| docling + local VLM | Candidate OCR-fallback alternative (exploratory) | 47/50 docs completed | Plain-text transcription + the existing production parser recovers structure cleanly (0 exceptions) — but surfaced a real parser gap that silently drops an entire resolution's body | 🟡 Promising, not production-ready — three open risks unclosed |

---

## 2. Why this sandbox exists

The prior evaluation picked a default tool per format/condition (pdf-inspector for clean digital text, markitdown for `.docx`, docling + EasyOCR(vi) for scanned pages) but flagged several of those calls as under-tested — table handling checked on only 4 documents, `.docx` checked on only 1, OCR correctness never checked against genuinely table-dense content. This sandbox re-ran each recommendation against a much larger, more deliberately stratified sample (100 docs, 60 docs, 909 pages, 909 pages respectively) to see which conclusions held and which didn't. It also opened one new question the prior evaluation never asked: whether a self-hosted VLM could replace or supplement the EasyOCR fallback.

---

## 3. Per-tool summary

**pdf-inspector — reliable router, unreliable tables.** 100/100 documents processed with zero crashes, and all 20 pre-classified scanned documents correctly routed to "needs OCR" with no fabricated output — the prior evaluation's core recommendation holds. But the table false-positive risk that looked like a narrow edge case at n=4 turned out to hit roughly **1 in 3** clean digital documents at n=71 (after removing 9 duplicate files found along the way): ordinary running prose gets rendered as a garbled pipe-table, sometimes splitting words mid-syllable. The existing `is_complex_layout` mitigation still catches most cases (21/22) but has a confirmed counter-example, so it isn't a complete gate on its own.

**markitdown — accurate but structurally trapped.** All 60 genuine `.docx` documents on vanban.chinhphu.vn converted cleanly with correct diacritics throughout (no OCR step, no character-recognition risk). But 58 of 60 (97%) — nearly all of them a 1975-era transcription batch — have their entire body, every `Điều`/`Khoản` clause, collapsed into a single markdown table cell as one continuous line. This is a source-document authoring convention, not a markitdown bug (2 modern documents in the sample show no such problem), but it means raw markitdown output is unusable by the project's line-based structure parser for almost all of this corpus's actual `.docx` supply without a dedicated unwrapping step first.

**docling + EasyOCR(vi) — reliable but table density degrades correctness.** All 909 pages across 50 table-heavy scanned documents eventually completed with zero per-page OCR errors (two whole-process-pool crashes occurred but were fully recovered via checkpointing, losing no data). The real finding: table density strongly predicts Vietnamese diacritic failure (Pearson r = -0.641) — 34% of the sample fell below 40-60% of healthy diacritic density, 16% near-total failure, and one 163-page document lost every diacritic in the entire file. Table *structure* is captured correctly regardless of density; table *content* — cell values, row labels — degrades and sometimes goes blank as column count/density rises. This is the same configuration the prior evaluation recommended; it still completes reliably, but its correctness guarantee doesn't extend to dense tabular content the way the earlier, prose-weighted sample implied.

**docling + local VLM — promising exploratory alternative, not yet closed out.** An exploratory pipeline built on the same 50-document/909-page sample: instead of asking a VLM to produce structure-aware Markdown/HTML per page (which broke down under independent-page tagging inconsistency), it asks the model to transcribe plain text and hands structure recovery entirely to the project's existing, already-calibrated `document-node.parser.ts`. This validated cleanly at scale — 47 of 50 documents completed, all 47 parsed with zero exceptions, recovering 331 Điều / 1,115 Khoản / 554 Điểm / 144 Phụ lục with clean diacritics throughout (a real contrast to EasyOCR's table-driven diacritic collapse). Getting here required fixing a cloud-model content-filter gap, a reasoning-model token-budget quirk, a docling table-export bug, two page-transcription bugs, and one production-parser bug (now fixed). It also surfaced a second, more serious parser gap — a real Nghị quyết whose entire operative body sits outside any `Điều` wrapper is silently dropped, 319 of 565 lines lost with no exception raised — left unfixed and flagged as a decision point. 3 of 50 documents (all budget-settlement documents) fail outright on timeouts, with a 4th showing non-deterministic pass/fail behavior. Citation-number accuracy and table-content correctness were never re-verified at this final configuration or scale.

---

## 4. The recurring theme: table density is a corpus risk, not a tool quirk

The single strongest cross-cutting signal across all four reports is that **dense tabular content is where every tool's reliability or correctness guarantee weakens**, in a different way each time: pdf-inspector's false-positive tables, EasyOCR's diacritic collapse, and the VLM pipeline's request timeouts all correlate with the same underlying corpus characteristic (confirmed independently via the OpenCV gridline-density heuristic, `scripts/detect_table_gridlines.py`, built during the EasyOCR evaluation and reused for VLM failure analysis). This is a property of the source documents — budget/tax/appendix tables — not a defect specific to any one extraction approach, and any production pipeline decision should route or gate table-dense content differently rather than assume one tool's fix generalizes to it.

---

## 5. Other findings along the way

- **Corpus data-quality gap** (found via pdf-inspector sampling): 9 of 100 sampled files are byte-identical duplicates under separate `laws/manifest.json` entries with different auto-generated slugs — the manifest doesn't currently dedupe by content.
- **Two real production-parser bugs found during the VLM evaluation**, independent of the VLM work itself and applicable to any text this parser ever ingests (including real vbpl.vn scrapes): a signature block starting directly with a standalone title line (no `TM./KT./THAY MẶT` prefix) was silently absorbed into the preceding Khoản — **fixed** (`SIGNATURE_TITLE_PATTERN`, regression-tested). A Nghị quyết with its entire body under `"QUYẾT NGHỊ:"` and no `Điều` wrapper loses all of that content silently — **found, not fixed**, flagged as a decision point in §6.

---

## 6. Recommendations / next steps

1. **Treat pdf-inspector table output as unverified by default**, not just when `is_complex_layout` is set — the false-positive rate (~31%) is too high to trust unconditionally, and the flag alone isn't a complete gate.
2. **Build the `.docx` table-cell-unwrapping preprocessor** before treating markitdown's output as parser-ready for this corpus — without it, 97% of the real `.docx` supply produces no usable structure.
3. **Add a table-density gate ahead of EasyOCR** (`detect_table_gridlines.py` is already a validated, cheap pre-OCR signal) and route flagged pages for extra scrutiny rather than trusting diacritic/table-content output at the same confidence level as prose pages.
4. **Decide whether to pursue the local-VLM pipeline further** before any production commitment — it needs citation-number accuracy verified at scale, table-content correctness spot-checked, the non-`Điều`-structured resolution parser gap resolved (or at least surveyed for prevalence in the broader vbpl.vn corpus), and the 3 persistent per-document timeout failures root-caused.
5. **Fix the `syncNodes()`-adjacent parser gap for non-`Điều`-structured resolutions** in `document-node.parser.ts` — this is a real, general-purpose parser limitation (not VLM-specific) that will affect any correctly-scraped document sharing this Nghị quyết shape, including ones ingested through the normal vbpl.vn crawl path.

---

## Files

- [../../sandbox/extract-tool-resilience/PDF_INSPECTOR_REPORT.md](../../sandbox/extract-tool-resilience/PDF_INSPECTOR_REPORT.md) — full pdf-inspector report
- [../../sandbox/extract-tool-resilience/MARKITDOWN_REPORT.md](../../sandbox/extract-tool-resilience/MARKITDOWN_REPORT.md) — full markitdown report
- [../../sandbox/extract-tool-resilience/DOCLING_REPORT.md](../../sandbox/extract-tool-resilience/DOCLING_REPORT.md) — full docling + EasyOCR(vi) report
- [../../sandbox/extract-tool-resilience/DOCLING_VLM_REPORT.md](../../sandbox/extract-tool-resilience/DOCLING_VLM_REPORT.md) — full docling + local VLM report
- Each report above has a Vietnamese sibling (`*.vi.md`) in the same directory.
