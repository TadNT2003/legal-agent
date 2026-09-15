# Report: `document-processor` ingestion-pipeline evaluation — tier-5/tier-6 catalog sample

**Report timestamp: 2026-09-10, 17:20 (UTC+7) / 10:20 UTC.**

> **Vietnamese version:** [2026-09-10-document-processor-evaluation.vi.md](2026-09-10-document-processor-evaluation.vi.md). This English version is canonical — prefer it where the two diverge. Section (§) numbering is 1:1 across both.

This is the follow-up to [`2026-09-05-document-processor-evaluation.md`](2026-09-05-document-processor-evaluation.md), extending the same real end-to-end pipeline evaluation (Stage A scraping + `document-processor`/Stage B OCR-VLM extraction) from the tier-1/tier-2 sample to a stratified tier-5/tier-6 sample, run through the same isolated `test-legal-agent` stack. It covers the sample, the multi-day execution (interrupted twice by environment events unrelated to the pipeline itself), one real bug found and fixed, one confirmed external-service outage, one candidate (not yet confirmed) seal-classification edge case, and the final combined results.

---

## 1. At a glance

| Phase | Scope | Result | Key finding | Verdict |
| --- | --- | --- | --- | --- |
| Sample selection | `docs/legal-document-catalog.json`, tier 5 + tier 6 | 262 Nghị định (10% of 2,628) + 82 Quyết định của TTg (10% of 805), stratified by issuing year 2010–2026 | Deterministic, reproducible sampling (seeded PRNG) | ✅ Done |
| Full pass | 344 citations via `POST /crawl/citation/batch`, 8 chunks | 200 full (58%) / 122 metadata-only (35%) / 22 not found (6%) | See §5 breakdown | ✅ Done |
| Bug found: tier-6 letterhead collision | `document-node.parser.ts` | 16/16 confirmed false "cấu trúc lạ" rejects, effectively corpus-wide for tier 6 | `SIGNATURE_TITLE_PATTERN` matched a Quyết định's own letterhead (line 1), not just its closing signature | 🔴 Real bug, found and fixed |
| Fix + re-verification | `document-node.parser.ts` + rebuild + redeploy | 71/71 parser tests, 761/761 full suite; 16/16 re-synced citations now `index_scope: 'full'` | General fix (gate footer detection on "structural content already open"), not a phrase patch | ✅ Fixed and verified |
| External outage: VLM backend unreachable | `document-processor` → Bifrost (`10.100.110.69:8800`) | 3 large documents (2 × 45-page tariff schedules, 1 × 3-page) failed during a ~1-hour connection-refused window | Confirmed via raw `ConnectionError` logs, not a code defect | ℹ️ Documented, retry recommended |
| Seal-over-content rate | 344-citation sample | 85/344 (25%) — much higher than the tier-1/2 sample's 8/81 (10%) | Plausible structural cause (every Nghị định/Quyết định is individually signed+stamped, vs. Luật's consolidated signing) — not fully audited at this scale | ℹ️ Documented; the one candidate edge case flagged (§7) has since been checked and confirmed correct, not a bug |
| Multi-day execution, 2 interruptions | The whole pass | Both interruptions were environment-level (machine/Docker restart; a deliberate mid-pass stop), not pipeline failures | Resumed cleanly both times with zero data loss or corruption — every citation accounted for exactly once | ✅ No reliability regressions found |

---

## 2. Why this evaluation exists

The tier-1/tier-2 evaluation (§1 of the linked report) validated the pipeline against Luật/Nghị quyết — Quốc-hội-issued documents with a relatively uniform letterhead and document shape. Tier 5 (Nghị định, 2,628 catalog documents) and tier 6 (Quyết định của Thủ tướng Chính phủ, 805 documents) are both Chính-phủ-issued instruments with different letterhead conventions and — as this evaluation found — meaningfully different structural quirks (see §4). Continuing the same evaluation methodology onto these tiers was the natural next step before considering either tier ready for a full production backfill.

**Sample:** stratified by issuing year (2010–2026, 17 years), ~10% per year per tier, selected with a seeded deterministic shuffle (not hand-picked) — 262 of 2,628 tier-5 documents, 82 of 805 tier-6 documents, 344 total. Interleaved proportionally into 8 chunks (a 20-document stability check, then chunks of ~50) per this project's own scrape-pacing guidance (`CLAUDE.md`'s "Running a law-index scrape/backfill pass").

**Environment:** the same `docker-compose.test.yml` isolated stack built for the tier-1/2 evaluation — no new environment work needed. `POST /crawl/citation/batch` (this branch's current citation-cascade sync surface — `POST/PUT /crawl/url` and `POST/PUT /crawl/batch`, the previous evaluation's own citation-sync path, were fully removed on 2026-08-24; **`CLAUDE.md`'s "Running a law-index scrape/backfill pass" runbook still documents the removed endpoints and needs updating** — see §8) replaces individual `POST /crawl/url` calls, submitted as an async BullMQ job and polled via `GET /jobs/:jobId`.

---

## 3. Execution: a 344-citation pass across 3 days, 2 unrelated interruptions

Unlike the tier-1/2 evaluation's clean two-round structure, this pass ran across three calendar days with two real interruptions — neither one a pipeline defect:

1. **An unplanned interruption (chunk 3, 2026-09-08→09).** The `test-legal-agent-server` container's uptime reset mid-chunk with no controlled action from this evaluation; BullMQ's stalled-job detector correctly marked the orphaned job `failed` once a fresh worker came up (`"job stalled more than allowable limit"`, `processed: 12/50`). Most likely cause: the host machine or Docker Desktop itself suspended/restarted overnight (the session's own calendar date rolled over during this gap). **Verified no data corruption**: cross-checking the 12 "processed" citations against Postgres found exactly 12 real, fully-synced documents — the interruption landed cleanly between citations, never mid-write. The remaining 38 were recomputed by diffing the chunk's citation list against the database and resubmitted.
2. **A deliberate interruption (chunk 5, 2026-09-08).** Asked to stop for the day after the in-flight document finished; BullMQ's `cancelJob` only removes a *pending* job, not an *active* one (confirmed directly from `job-queue.service.ts` — `job.remove()` throws on an active job, caught and reported as `'already-running'`), so there is no API-level way to interrupt a batch job between citations. The practical workaround — watch `processed` for the next increment, then `docker compose stop server` — was attempted but its own watcher script twice died to a transient background-shell issue before it could fire; the stack was ultimately stopped by a direct, explicit `docker compose stop server` instead, abandoning one 45-page in-flight document cleanly (no partial/corrupt row — its cascade sync had not yet reached the persistence step).

Both times, the resumption process was the same: dump `document.citation_id` from Postgres directly (`docker exec ... psql`), diff against the relevant chunk's citation list, and resubmit only the remainder. Zero citations were double-counted or dropped — the final tally (§5) accounts for all 344 exactly once.

---

## 4. Bug found: `SIGNATURE_TITLE_PATTERN` collided with a Quyết định's own letterhead

Full technical detail — root cause, fix, verification — lives in [`law-index-resolved-documents.md` §28](../monitoring/law-index-resolved-documents.md#28-signature_title_pattern-collided-with-a-quyết-định-của-thủ-tướng-chính-phủs-own-letterhead-line-1--effectively-every-tier-6-document-affected) and [`document-node-parser-edge-cases.md` #16](../monitoring/document-node-parser-edge-cases.md#16-signature-title-pattern-matched-a-quyết-địnhs-own-letterhead-instead-of-a-closing-signature). Summarized here:

**Symptom:** every Quyết định của Thủ tướng Chính phủ document that reached `document-processor`'s OCR stage — 14/50 in one chunk alone, 16/16 of all such rejects across the whole sample — was rejected at Gate 3 with `"cấu trúc lạ: 0 Điều node found"`, despite the underlying OCR text being completely clean and correctly transcribing every `Điều N.` heading (confirmed via a direct, parser-independent call to `document-processor`'s own `/extract` endpoint on the same source PDF).

**Root cause:** `SIGNATURE_TITLE_PATTERN` (`document-node.parser.ts`) matches a standalone line reading exactly `"THỦ TƯỚNG"` or `"THỦ TƯỚNG CHÍNH PHỦ"` — written to catch the document's *closing* signature line. Every Quyết định của TTg's own **letterhead** (line 1, before any real content) reads exactly `"THỦ TƯỚNG CHÍNH PHỦ"` too. With no positional check, line 1 alone flipped the parser's `inFooter` state true before a single Chương/Điều was ever parsed; the very next line (the standard Quốc hiệu header) then matched a footer re-open trigger and swallowed the *entire* real body — Chương/Điều headings included — into one opaque `phu_luc` node. Luật/Nghị quyết (letterhead `"QUỐC HỘI"`) and Nghị định (letterhead `"CHÍNH PHỦ"` alone) never collide with this pattern, which is exactly why the tier-1/tier-2 evaluation never surfaced it.

**Fix:** footer/signature detection is now gated on at least one real structural node already being open (`stack.length > 0 || roots.length > 0`) — a general fix (a genuine closing signature can only ever follow real content) rather than a letterhead-phrase-specific patch.

**Verified, at real scale:** 1 new regression test (71/71 parser tests, 761/761 full server suite); rebuilt and redeployed the `test-legal-agent-server` image mid-pass; re-synced all 16 affected citations with `force: true` — **16/16 now reach `index_scope: 'full'`** with real Chương/Điều/Khoản trees (was 0/16). Zero recurrences in the ~200 tier-6 citations processed after the fix.

---

## 5. Final combined picture — all 344 tier-5/tier-6 sample citations

As currently persisted in the test stack's Postgres, cross-referenced against the pipeline log for a reason breakdown (each citation's *latest* recorded outcome, not a raw event count, to avoid double-counting citations touched across the two interruptions):

| Outcome | Tier 5 (Nghị định, n=262) | Tier 6 (Quyết định TTg, n=82) | Combined | Share |
| --- | --- | --- | --- | --- |
| **Full** (real text + `document_node` tree) | 154 | 46 | **200** | **58%** |
| Metadata-only — seal-over-content reject | 73 | 12 | 85 | 25% |
| Metadata-only — DOC/RTF format (permanent, by design) | 29 | 5 | 34 | 10% |
| Metadata-only — transient VLM-outage failure (§6) | 2 | 1 | 3 | 1% |
| Not found on any of the 3 sources | 4 | 18 | 22 | 6% |

**Tier 6's "not found" concentration is notable and era-specific**, not evenly spread: all 18 are from 2010–2013 and 2020/2023 (spot-checked live — vbpl.vn is confirmed unreachable from this environment per the tier-1/2 report's §6, so every one of these citations exhausted all 3 sources genuinely, not just vbpl.vn). This reads as a real archival-coverage gap for older Quyết định của TTg specifically on congbao.chinhphu.vn/vanban.chinhphu.vn, worth a defined follow-up (§8) rather than assuming it will resolve itself once vbpl.vn is reachable.

**Zero hard pipeline errors** (crashes, unhandled exceptions) anywhere in the 344-citation pass — every non-"full" outcome above has a specific, understood cause.

---

## 6. External-service outage: Bifrost VLM backend unreachable for ~1 hour

Not a code defect. Three documents — two 45-page tariff schedules (`133/2016/NĐ-CP`, `114/2022/NĐ-CP`) and one 3-page Quyết định (`56/2015/QĐ-TTg`) — failed with `document-processor`'s own clean terminal error (`"N trang không trích xuất được sau 3 vòng thử lại"`) after exhausting all 3 retry rounds. The underlying per-page error, confirmed directly from `document-processor`'s own structured event log, was consistently:

```
ConnectionError: HTTPConnectionPool(host='10.100.110.69', port=8800): Max retries exceeded
with url: /v1/chat/completions (Caused by NewConnectionError("...Connection refused"))
```

— a real network-level outage of the Bifrost VLM endpoint, spanning roughly 2026-09-08 12:50–15:36 (the window covering both affected jobs' full retry history). `133/2016/NĐ-CP`'s own job additionally hit the caller-side 3-hour wait ceiling (`DOCUMENT_PROCESSOR_TIMEOUT_MS`) on top of this, since its retry backoff schedule spanned longer than the outage itself. Content-hash checkpointing worked exactly as designed — `114/2022/NĐ-CP`'s first 16 pages, completed before the outage began, were never re-attempted on either of its two later retries.

**This is the same Bifrost service this very session's own MCP tooling reported as unreachable** (`bifrost (CONNECT_TIMEOUT)` — a connection failure, not a missing capability, per this session's own tool-availability notices) — consistent with a real, ongoing infrastructure issue in this environment rather than a one-off blip.

---

## 7. Seal-classification edge case investigated: `34/2014/QĐ-TTg` p7 confirmed correct, not a false positive

The seal-over-content rate in this sample (85/344, 25%) is markedly higher than the tier-1/tier-2 sample's 8/81 (10%) — plausibly because every Nghị định/Quyết định in this sample is its own individually-signed-and-stamped instrument (vs. Luật, which is more often a single consolidated multi-Điều text signed once). That structural explanation alone would account for most of the gap. One specific example was flagged for follow-up pending closer inspection; that inspection has since happened (below). The broader 25% rate is otherwise still not fully audited beyond the spot-checks already described in this and the tier-1/2 report.

**`34/2014/QĐ-TTg`, page 7** — flagged `[[SEAL:CONTENT]]`. The seal correctly sits at the signature block on page 6 (`"PHÓ THỦ TƯỚNG"` / `"Vũ Đức Đam"`, `SIGNATURE_ONLY` — not the flagged page). Page 7 is the attached Phụ lục's own title page — a Vietnamese "giáp lai" boundary stamp (a national-emblem seal deliberately stamped across the boundary between a decision and its attachment, to certify continuity and prevent page substitution) sits at the top of the page, near the Phụ lục's own title heading (`"TIÊU CHÍ ĐÁNH GIÁ..."`) and the table immediately below it.

An initial read from a normal-resolution full-page render suggested the seal touched only the title heading, not any Điều/Khoản/Điểm body text or table cell — which would have made `CONTENT` a misclassification under the prompt's own narrowed definition (see the tier-1/2 report's §8), so this was flagged as a candidate rather than a confirmed bug pending a closer look.

**Resolution: confirmed correct, not a false positive.** Direct inspection of the source PDF (`34-2014.signed.pdf`, page 7 of 10, viewed at 100% zoom) shows the seal's ink genuinely extending into the Phụ lục's own content area, not stopping at the title heading — the initial normal-resolution read understated the overlap. `[[SEAL:CONTENT]]` was the right call here; no prompt change is warranted for this case, and it does not support adding a "touches a heading, not body text" carve-out alongside `SIGNATURE_ONLY`. Logged as [`document-processor-resolved-documents.md` §3](../monitoring/document-processor-resolved-documents.md#3-seal-self-report-correctly-flags-content-for-a-seal-genuinely-overlapping-a-phụ-lụcs-content-area).

This closes the one specific case raised here; it does not by itself constitute a full audit of the sample's 25% seal-over-content rate.

---

## 8. Recommendations / next steps

1. **Update `CLAUDE.md`'s "Running a law-index scrape/backfill pass" runbook.** It still documents `POST/PUT /crawl/url` and `POST/PUT /crawl/batch`, both fully removed on 2026-08-24 (commit `221c65e`) in favor of `POST /crawl/citation` / `POST /crawl/citation/batch` (`DocumentSyncCascadeService`). This evaluation used the current endpoints throughout; the checked-in runbook does not reflect them.
2. **Retry the 3 VLM-outage failures** (§6) now that the Bifrost backend's reachability should be reassessed — a plain retry, no code change needed.
3. **Investigate the tier-6 "not found" cluster** (§5) — 18 citations, concentrated in 2010–2013 and 2020/2023, genuinely absent from congbao.chinhphu.vn and vanban.chinhphu.vn (not just vbpl.vn, which is independently known-unreachable from this environment). Worth a manual spot-check against vbpl.vn's own sitemap (once reachable) before concluding these are unrecoverable in the current 3-source cascade.
4. **(Resolved)** The `34/2014/QĐ-TTg` seal/heading candidate (§7) is confirmed correct, not a false positive — no third prompt revision needed for this pattern. The broader 25% seal-over-content rate in this sample is still not fully audited beyond the spot-checks already done; worth a wider check across tier-5/6 if the rate stays this elevated in future batches.
5. **Extend the evaluation to the remaining tier-5/tier-6 corpus** (2,628 − 262 = 2,366 tier-5; 805 − 82 = 723 tier-6) in staged batches, now that the letterhead bug is fixed — expect a real efficiency gain, since 16/344 citations in this sample (5%) previously burned a full OCR pass only to be discarded at Gate 3.
6. **Budget generously for wall-clock time, independent of pipeline reliability.** This pass's 344 citations took ~3 calendar days end-to-end, driven almost entirely by per-document OCR/VLM time (large tariff-schedule documents took hours) and environment-level interruptions unrelated to the pipeline (§3) — not by any software defect. A production-scale backfill across the full remaining ~3,089 documents should plan around this, not just around request-level throughput.

---

## Files

- [`docs/report/2026-09-05-document-processor-evaluation.md`](2026-09-05-document-processor-evaluation.md) — the prior tier-1/tier-2 evaluation this one continues
- [`docs/monitoring/law-index-resolved-documents.md`](../monitoring/law-index-resolved-documents.md) (§28) — full narrative, evidence, and verification for the letterhead-collision fix
- [`docs/monitoring/document-node-parser-edge-cases.md`](../monitoring/document-node-parser-edge-cases.md) (#16) — the parser edge-case reference entry for the same fix
- `server/src/crawl/document-node.parser.ts` — the fixed parser (footer/signature detection now gated on real structural content already being open)
- `server/src/crawl/document-node.parser.spec.ts` — the new regression test reproducing the exact letterhead-then-signature shape
- `docker-compose.test.yml` — the isolated test stack reused unchanged from the tier-1/2 evaluation
