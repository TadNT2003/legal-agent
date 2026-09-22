# Stage A→B→C integration evaluation — candidate list (prepared 2026-09-21)

Prepared per recommendation #1 of [`docs/report/2026-09-19-stage-abc-pipeline-overview.md`](../report/2026-09-19-stage-abc-pipeline-overview.md): every evaluation to date has exercised at most Stage A+B together or Stage C alone (replaying already-stored text) — never a batch of genuinely new citations through the real `POST /crawl/citation` path, which is the only way to exercise the automatic Stage-C-chaining-after-Stage-B behavior under real conditions. This is the input list for that evaluation; **the evaluation itself has not been run yet.**

## Selection method

- **Source:** `docs/legal-document-catalog.json` (11,609 entries), filtered to tiers **2** (Luật/Nghị quyết Quốc hội), **3** (Pháp lệnh, UBTVQH), **5** (Nghị định), **6** (Quyết định của Thủ tướng Chính phủ).
- **Exclusion:** any citation already present in `test-legal-agent-postgres`'s `document` table (`document.citation_id`, 399 rows as of 2026-09-21 — all from the Stage C backfill in [`2026-09-19-stage-c-backfill-evaluation.md`](../report/2026-09-19-stage-c-backfill-evaluation.md), all sourced from vanban.chinhphu.vn). Every one of the 200 selected citations is therefore genuinely new to this stack — Stage A must discover and scrape it, Stage B must OCR it from scratch, before Stage C ever sees it.
- **Allocation:** 200 slots split proportionally across the 4 tiers' remaining (not-yet-in-DB) pool sizes, largest-remainder rounding:

  | Tier | Remaining pool | Allocated |
  | --- | --- | --- |
  | 2 (Luật/Nghị quyết QH) | 692 | 35 |
  | 3 (Pháp lệnh) | 191 | 9 |
  | 5 (Nghị định) | 2,370 | 119 |
  | 6 (Quyết định TTg) | 740 | 37 |
  | **Total** | 3,993 | **200** |

- **Sampling:** deterministic seeded shuffle per tier (seed `stage-abc-eval-2026-09-21-tier<N>`, mulberry32 PRNG), not stratified by year within tier — this is a smaller integration/smoke test of the pipeline's mechanics, not a statistical accuracy sample the way the tier-5/tier-6 evaluation was. Reproducible: re-running [`sandbox/stage-abc-eval/build-abc-eval-candidates.js`](../../sandbox/stage-abc-eval/build-abc-eval-candidates.js) with the same catalog + an existing-citations snapshot (`SELECT citation_id FROM document`) regenerates the identical 200.
- **Verified:** 200/200 unique citations, 0 overlap with the 399 already-indexed documents.

## Files

- [`stage-abc-eval-candidates-200.csv`](stage-abc-eval-candidates-200.csv) — human-readable, columns `citation,issuing_year,issuing_body,tier`
- [`stage-abc-eval-candidates-200.json`](stage-abc-eval-candidates-200.json) — machine-ready, exact `CascadeSyncDocumentDto[]` shape (`citation`, `issuingYear` as 4-digit string, `issuingBody`) for direct submission to `POST /crawl/citation/batch`

## Next step (not yet done)

Submit via `POST /crawl/citation/batch` (max 100 citations/call — 200 needs at least 2 calls) in chunks, per this project's established discipline (small stability check first, then larger chunks, verifying each before continuing — see `CLAUDE.md`'s "Running a law-index scrape/backfill pass" and the pacing this repo's own evaluations have used). Unlike the Stage C-only backfill, **every one of these 200 will make real network calls** (vbpl.vn → congbao.chinhphu.vn → vanban.chinhphu.vn discovery, then a real `document-processor` OCR pass for whatever full text is found) — expect Stage A/B failure modes already documented in the two `document-processor-evaluation` reports (WAF-blocked vbpl.vn from this environment, DOC/RTF permanently out of scope, seal-classification rejects) to reduce the number that actually reach Stage C, not just measure Stage C itself.
