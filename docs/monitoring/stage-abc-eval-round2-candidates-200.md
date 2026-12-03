# Stage A→B→C integration evaluation — round 2 candidate list (prepared 2026-09-22)

Prepared as a follow-up to [`2026-09-22-stage-abc-integration-evaluation.md`](../report/2026-09-22-stage-abc-integration-evaluation.md), to expand the evaluated corpus beyond round 1's 584 documents before treating A→B→C as validated at meaningful scale (per that report's own §8 recommendation #5 on evaluation scale being small relative to the real corpus). **This is preparation only — not yet run.**

## Selection method

Identical methodology to round 1 ([`stage-abc-eval-candidates-200.md`](stage-abc-eval-candidates-200.md)), re-run against the now-larger exclusion set:

- **Source:** `docs/legal-document-catalog.json`, tiers 2 (Luật/Nghị quyết Quốc hội), 3 (Pháp lệnh), 5 (Nghị định), 6 (Quyết định của Thủ tướng Chính phủ).
- **Exclusion:** all 584 citations now in `test-legal-agent-postgres` as of 2026-09-22 (399 from before round 1, +185 synced by round 1 itself).
- **Allocation:** 200 slots split proportionally across each tier's remaining pool, largest-remainder rounding:

  | Tier | Remaining pool | Allocated |
  | --- | --- | --- |
  | 2 (Luật/Nghị quyết QH) | 658 | 35 |
  | 3 (Pháp lệnh) | 186 | 10 |
  | 5 (Nghị định) | 2,254 | 118 |
  | 6 (Quyết định TTg) | 709 | 37 |
  | **Total** | 3,807 | **200** |

- **Sampling:** deterministic seeded shuffle per tier, seed `stage-abc-eval-round2-2026-09-22-tier<N>` (deliberately different from round 1's `stage-abc-eval-2026-09-21-tier<N>` — round 1's own citations are already excluded via the DB snapshot regardless, but a distinct seed avoids the two rounds' *unresolved* fringe looking suspiciously identical). Script: [`sandbox/stage-abc-eval/build-abc-eval-candidates-round2.js`](../../sandbox/stage-abc-eval/build-abc-eval-candidates-round2.js).
- **Verified:** 200/200 unique citations, 0 overlap with the 584 already-indexed documents.

## Files

- [`stage-abc-eval-round2-candidates-200.csv`](stage-abc-eval-round2-candidates-200.csv) — human-readable, columns `citation,issuing_year,issuing_body,tier`
- [`stage-abc-eval-round2-candidates-200.json`](stage-abc-eval-round2-candidates-200.json) — machine-ready `CascadeSyncDocumentDto[]` shape, ready for `POST /crawl/citation/batch`

## Before running

Per [`2026-09-22-stage-abc-integration-evaluation.md`](../report/2026-09-22-stage-abc-integration-evaluation.md) §4/§8, any ad-hoc chunking script built for this run must do all `curl` I/O through files (`--data-binary @file`, `-o file`), never a shell variable expanded into command-line arguments — that Git-Bash/Windows artifact corrupted a full batch's worth of Vietnamese-diacritic citations in round 1 before being caught and fixed. Reuse round 1's corrected script (`sync-batch-chunk.sh`, written to scratchpad, not committed to the repo) as the template rather than re-deriving it.

vbpl.vn will fail 100% of the time from inside the `test-legal-agent` Docker stack regardless of what this round finds — confirmed as a Docker-container-specific limitation (works fine from the host machine directly), accepted as permanent for this environment. Every synced document in this round will come from the congbao.chinhphu.vn/vanban.chinhphu.vn fallback legs only, same as round 1.
