# Report: Pipeline overview — Stage A (crawl), Stage B (document-processor), Stage C (reference extraction)

**Report time: 2026-09-19, 10:15 UTC.**

> **Vietnamese version:** [2026-09-19-stage-abc-pipeline-overview.vi.md](2026-09-19-stage-abc-pipeline-overview.vi.md). This English version is authoritative — prefer it on any discrepancy.

A short cross-stage summary of where evaluation stands today, drawing on the detailed reports already in this directory rather than repeating their content. Its main point: evaluation so far has been almost entirely **per-stage** (or Stage A+B bundled) — as of this writing, exactly **one document** has ever gone through Stage A→B→C in a single real pass.

---

## 1. Quick overview

| Stage | What it does | Evaluation status | Headline numbers | Standalone or full-chain? |
| --- | --- | --- | --- | --- |
| **A — crawl** | Discover + scrape a citation from vbpl.vn → congbao.chinhphu.vn → vanban.chinhphu.vn, persist `document`/`document_node` | Evaluated twice, bundled with Stage B (discovery success measured, OCR success measured separately within the same run) | 76/81 (94%) and 322/344 (94%) citations successfully discovered+scraped across the two samples | Bundled with B in both runs |
| **B — document-processor** | OCR/VLM-extract full text from scanned PDF/DOC/RTF attachments | Tool selection evaluated in sandbox (pre-implementation); live success rate measured in both Stage A+B runs above; one non-determinism defect found this week | 38/81 (47%) then 200/344 (58%) of *discovered* documents reached full OCR'd text; 2 real pipeline bugs found+fixed (PDFium concurrency corruption, seal-classification false positives) | Bundled with A above; sandbox tool trials were isolated |
| **C — reference extraction** | LLM-extract `document_reference` rows (has_basis, cites, amends, …) from a document's node tree | Evaluated once, full-corpus backfill (this week) | 239/239 documents processed, 4,629 references, 100% Gate-3/pipeline success rate | Standalone — read `document.raw_source.fullText` already in Postgres, no fresh Stage A/B call for 238 of 239 documents |
| **Full A→B→C in one pass** | The complete real pipeline, one document | **Exactly 1 document** (`47/2014/QH13`), done incidentally while fixing a Stage C anomaly | 281s end to end; clean result | Full chain, but n=1 |

---

## 2. Stage A — crawl

Evaluated as the discovery/scrape leg of the two `document-processor-evaluation` reports (tier-1/tier-2, then tier-5/tier-6), not in isolation — each run scraped citations from a stratified sample, then handed whatever it found into Stage B. Discovery success (a citation resolved to a real document row, regardless of full-text outcome) was consistently high: **76/81 (94%)** in the first sample, **322/344 (94%)** in the second, both against the 3-source cascade (vbpl.vn → congbao.chinhphu.vn → vanban.chinhphu.vn).

**Known, environment-specific limitation:** vbpl.vn (the primary source) is unreachable from this evaluation environment — confirmed via both plain HTTP and real Playwright, a WAF block on this environment's outbound IP, not a code defect. Every citation in both samples therefore actually resolved through congbao.chinhphu.vn/vanban.chinhphu.vn only; the cascade's vbpl.vn leg is exercised in code but has never been evaluated end-to-end from this environment.

**One real Stage-A-adjacent bug found and fixed** (2026-08-05, separate from the two evaluation runs above): a document-node parser bug caused duplicate `document_node` paths on documents with repeated Phụ lục headers. Fixed with a regression test; a full-corpus backfill of the ~636 affected documents was started but stopped partway (70/636, 11%) at the user's request — **not yet resumed**, per [`2026-08-05-phase0-duplicate-node-paths.md`](2026-08-05-phase0-duplicate-node-paths.md).

---

## 3. Stage B — document-processor (OCR/VLM)

**Pre-implementation tool selection** (two sandbox reports, 2026-08-14, before `document-processor` existed as a real service): compared `pdf-inspector`/`markitdown`/`MinerU`/`docling`+`EasyOCR`/`docling`+local-VLM as OCR candidates. Key finding driving the eventual VLM-based design: Vietnamese-diacritic OCR accuracy degrades sharply with table density (Pearson r = -0.641 for the EasyOCR path), and several off-the-shelf tools (MinerU, docling+RapidOCR) turned out architecturally unable to support Vietnamese OCR at all. See [`2026-08-14-extract-tool-resilience-summary.md`](2026-08-14-extract-tool-resilience-summary.md) and [`2026-08-14-text-extract-evaluation-summary.md`](2026-08-14-text-extract-evaluation-summary.md).

**Live pipeline evaluation** (bundled into the two Stage A runs above, since a document only reaches Stage B after Stage A finds it): of *discovered* documents, **38/81 (47%)** then **200/344 (58%)** reached `index_scope: 'full'` (real OCR'd text + a `document_node` tree). Two real bugs found and fixed along the way:
- **PDFium concurrent-render corruption** — `pypdfium2` is not safe under concurrent access; caused 45/76 (59%) crashes in the first evaluation round, fixed, then re-verified at 0 errors across 1,772 page renders.
- **Seal-classification false positives** (3 confirmed cases) — the VLM's seal self-report (`[[SEAL:...]]`) misread a signature block or a stamp merely *near* a heading as `CONTENT`; fixed and verified.

**New this week, found during the Stage C backfill** (not part of either evaluation run above): the VLM's OCR output is **not deterministic** across repeated runs of the identical PDF. One document (`47/2014/QH13`) had its letterhead block repeated 291× in one run (burying real content), then came back clean (2× repeats) on a plain re-sync with no code change. See §6 of [`2026-09-19-stage-c-backfill-evaluation.md`](2026-09-19-stage-c-backfill-evaluation.md) and session memory `project_document_processor_vlm_nondeterminism`. **Not yet investigated at corpus scale** — this was caught only because it happened to push a `can_cu` node out of detection range; a subtler version of the same defect could be silently degrading other documents' text quality without any visible symptom.

---

## 4. Stage C — reference extraction

Evaluated once, this week, as a full-corpus backfill rather than a sampled evaluation — every one of the 239 `index_scope: 'full'` documents that existed in the `test-legal-agent` stack (all predating Stage C's own implementation) was processed via `POST /sync/nodes/rebuild`. Full detail in [`2026-09-19-stage-c-backfill-evaluation.md`](2026-09-19-stage-c-backfill-evaluation.md); headline results:

- **239/239 documents processed, 0 real failures** (11 apparent client-side timeouts, all independently verified as successful server-side).
- **4,629 `document_reference` rows** extracted, 100% via the LLM path (0 leftover rows from the deleted deterministic extractor).
- **52.2% resolved / 47.8% dangling** — expected given the corpus is a 399-document slice; `amends`/`repeals` carry the highest dangling rates (88–91%), since they typically target older documents this corpus doesn't yet contain.
- **~3.7% of extractions at confidence ≤0.3** — a small tail worth spot-checking, not evidence of a systemic quality problem.

Unlike Stage A/B, this evaluation did **not** touch the network or re-run OCR for 238 of the 239 documents — it read `fullText` already sitting in Postgres. The one exception (`47/2014/QH13`, re-synced through the real Stage A→B→C path to fix the Stage B anomaly above) is therefore the only document, so far, where all three stages have actually been exercised together in one real run.

---

## 5. The coverage gap: stage-by-stage evaluation, not end-to-end

Every evaluation to date has validated at most two stages together (A+B), or one stage alone (B in sandbox, C in this week's backfill) — never the complete chain as production traffic will actually run it (a genuinely new citation, discovered fresh, OCR'd fresh, then reference-extracted). The one full A→B→C run that exists (`47/2014/QH13`) happened as a side effect of debugging a Stage B defect, not as a deliberate integration test, and its sample size is 1.

This matters because each stage's evaluation implicitly assumed its input from the prior stage was representative — Stage C's backfill worked entirely from already-OCR'd `fullText`, and would not have caught a defect in how a *fresh* Stage B result flows into Stage C's node-walker (e.g., timing/ordering issues in the automatic Stage-C-after-Stage-B chaining inside `chinhphu-crawl.service.ts`/`crawl.service.ts` that a backfill-from-storage can't exercise).

---

## 6. Recommendations

1. **Run a real, sampled A→B→C integration evaluation** — a batch of genuinely new citations (not already in Postgres) taken through the full `POST /crawl/citation` path, to validate the automatic Stage-C-chaining-after-Stage-B behavior under real conditions, not just the storage-replay path this week's backfill exercised.
2. **Investigate the Stage B non-determinism defect (§3) at corpus scale**, not just the one document that happened to surface it — a scan for anomalous repeated-line patterns in `raw_source.fullText` across the existing 399-document corpus would show whether this is rare or systemic.
3. **Resume or explicitly deprioritize the Stage A duplicate-node-path backfill** (70/636, §2) — it has been paused since 2026-08-05 with no decision recorded either way.
4. **Re-run the vbpl.vn leg of Stage A from an environment where it isn't WAF-blocked**, at least once — every evaluation to date has only exercised the congbao/vanban fallback paths, never the primary source's own scrape+OCR behavior.

---

## Related files

- [`2026-09-05-document-processor-evaluation.md`](2026-09-05-document-processor-evaluation.md) / [.vi.md](2026-09-05-document-processor-evaluation.vi.md) — Stage A+B, tier-1/tier-2 sample
- [`2026-09-10-document-processor-evaluation.md`](2026-09-10-document-processor-evaluation.md) / [.vi.md](2026-09-10-document-processor-evaluation.vi.md) — Stage A+B, tier-5/tier-6 sample
- [`2026-08-14-extract-tool-resilience-summary.md`](2026-08-14-extract-tool-resilience-summary.md), [`2026-08-14-text-extract-evaluation-summary.md`](2026-08-14-text-extract-evaluation-summary.md) — Stage B, pre-implementation tool selection (sandbox)
- [`2026-08-05-phase0-duplicate-node-paths.md`](2026-08-05-phase0-duplicate-node-paths.md) — Stage A-adjacent parser bug + partial backfill
- [`2026-09-19-stage-c-backfill-evaluation.md`](2026-09-19-stage-c-backfill-evaluation.md) — Stage C, full-corpus backfill + the Stage B non-determinism finding
