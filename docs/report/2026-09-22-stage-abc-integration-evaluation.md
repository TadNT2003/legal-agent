# Report: Stage A→B→C integration evaluation — 200 new citations

**Report time: 2026-09-22, 15:00 UTC.**

> **Vietnamese version:** [2026-09-22-stage-abc-integration-evaluation.vi.md](2026-09-22-stage-abc-integration-evaluation.vi.md). This English version is authoritative — prefer it on any discrepancy.

This report covers recommendation #1 of [`2026-09-19-stage-abc-pipeline-overview.md`](2026-09-19-stage-abc-pipeline-overview.md): a real, sampled integration evaluation of the complete pipeline — Stage A (crawl/discovery) → Stage B (`document-processor` OCR) → Stage C (LLM reference extraction) — run end to end against 200 citations genuinely new to the `test-legal-agent` stack, via the real `POST /crawl/citation/batch` path (not a storage-replay shortcut). It covers: candidate selection, a significant test-tooling defect found and fixed mid-run, a two-day execution with one deliberate interruption, final results, and a full root-cause of the `metadata_only` outcome (both this evaluation's own and the pre-existing backlog's).

---

## 1. Quick overview

| Stage | Scope | Result | Key finding | Conclusion |
| --- | --- | --- | --- | --- |
| Candidate selection | Tiers 2/3/5/6, `docs/legal-document-catalog.json`, excluding the 399 already-indexed documents | 200 citations, proportionally stratified across tiers, deterministic seeded sample | 100% new to the stack — every one forces a real Stage A discovery + Stage B OCR, not a replay | ✅ See [`stage-abc-eval-candidates-200.md`](../monitoring/stage-abc-eval-candidates-200.md) |
| Test-tooling defect found mid-run | This evaluation's own chunking script | A batch's "not found" rate spiked to 60%, concentrated in citations containing "Đ" | Root-caused to Git-Bash/Windows corrupting UTF-8 when passed through `curl`'s command-line arguments (not a server bug) — confirmed with controlled, reproducible tests | ✅ Fixed (file-based I/O), affected batch re-run: 40%→83% success |
| Full run, 5 chunks + 1 retry + 1 resume | 200 citations via `POST /crawl/citation/batch` | **185/200 synced (92.5%)**, 15 not found (7.5%) | 0 real pipeline errors across the entire run | ✅ Completed |
| Interruption | User-requested stop mid-chunk, resumed the next day | Stopped cleanly at a predicted document count, resumed exactly where it left off with no data loss or duplication | Same "client stop ≠ server abort" mechanic as prior evaluations; BullMQ active jobs can only be stopped by halting the server itself | ✅ No data-safety issue |
| `metadata_only` root cause — this run's 80 | 33 `.doc`/`.rtf` (permanent, by design) + 47 PDF | **100% of the 47 traced to a specific, logged reason** — all VLM seal-over-content rejections, 0 timeouts/infra errors | Not a bug — `document-processor`'s designed safety behavior (any page self-reporting `[[SEAL:CONTENT]]` rejects the whole document) | ✅ Fully explained |
| `metadata_only` root cause — pre-existing 100-doc backlog (open question from [`2026-09-19-stage-c-backfill-evaluation.md`](2026-09-19-stage-c-backfill-evaluation.md) §3) | Same PDF-stuck backlog, now traceable via a container-internal log path found this session | **93/100 (93%) same seal-over-content rejection**; remainder: 3 PDFium render errors, 1 job-wait timeout, 1 extraction failure, 1 format edge case | The "gap" flagged three days ago was never mysterious — it just needed the right log path (`/log/stage-a-events.jsonl` inside the container, not the host-mounted `log/` this session initially checked) | ✅ Closed out |

---

## 2. Why this evaluation

[`2026-09-19-stage-abc-pipeline-overview.md`](2026-09-19-stage-abc-pipeline-overview.md) found that every pipeline evaluation to date had validated at most two stages together (A+B) or one stage alone (Stage C's backfill replayed already-OCR'd text from Postgres, never touching the network) — never the complete chain the way real production traffic would exercise it: a genuinely new citation, discovered fresh, OCR'd fresh, then reference-extracted automatically as part of the same sync call. Its top recommendation was to run exactly that, at a real sample size, to validate the automatic Stage-C-chaining-after-Stage-B behavior under real conditions.

---

## 3. Candidate selection

200 citations were drawn from tiers 2 (Luật/Nghị quyết Quốc hội), 3 (Pháp lệnh), 5 (Nghị định), and 6 (Quyết định của Thủ tướng Chính phủ), excluding every citation already present in `test-legal-agent-postgres` (399 at the time), allocated proportionally to each tier's remaining pool size and selected via a deterministic seeded shuffle. Full methodology, allocation table, and file locations: [`docs/monitoring/stage-abc-eval-candidates-200.md`](../monitoring/stage-abc-eval-candidates-200.md).

---

## 4. A test-tooling defect, not a pipeline bug: UTF-8 corruption via command-line arguments

Partway through the run, a batch's "not found" rate jumped from 10% to 60%, concentrated almost entirely in citations containing "Đ" (i.e., nearly every Nghị định/Quyết định TTg citation). Server logs showed the citation and `issuingBody` strings themselves arriving corrupted — e.g. `"71/2011/N�-CP"` and `"Ch�nh ph?"` instead of `"71/2011/NĐ-CP"` and `"Chính phủ"` — confirmed as genuine byte-level corruption (`0xEF 0xBF 0xBD`, the UTF-8 replacement character) via raw hexdump, not a terminal-rendering artifact.

**Investigation:** initial hypotheses (a body-parser bug, a BullMQ/Redis serialization issue, a concurrency race between overlapping requests) were each ruled out by direct testing — a single, non-queued `POST /crawl/citation` call reproduced the same corruption, and the container's locale/ICU configuration was confirmed correct (`LANG=C.UTF-8`, Node v24 full-ICU). Temporary diagnostic logging was added at the controller's entry point (hex-dumping the DTO's fields immediately after Nest's body-parser/validation pipeline, before any application code ran) and the container rebuilt to test it directly.

**Root cause, confirmed decisively:** sending the identical payload via `curl --data-binary @file` (reading directly from a file) arrived at the controller with byte-perfect UTF-8; sending the same payload via a bash variable expanded into `curl`'s command-line arguments (`curl -d "$BODY"`) arrived corrupted, 100% reproducibly. This is a Git-Bash/MSYS2-on-Windows artifact: multi-byte UTF-8 characters get mangled when a shell variable is expanded into a native Windows executable's `argv[]`. **This is a defect in this evaluation's own test script, not in the server** — the diagnostic logging was reverted (confirmed zero diff against git history) and the container rebuilt clean.

**Fix and impact:** the chunking script (`sync-batch-chunk.sh`) was rewritten so every request body and response is read from/written to a file, never a shell variable passed as an argument. The 30 citations that had failed in the affected batch were re-run with the fixed script: **25/30 (83%) succeeded**, up from 20/30 (40%) in the corrupted run — confirming the corrupted citations had, in most cases, genuinely existed and been discoverable all along.

---

## 5. Execution — 5 chunks, 1 retry, 1 session-boundary interruption

Run via `POST /crawl/citation/batch` (real Stage A discovery across all 3 sources, real Stage B `document-processor` OCR for whatever full text is found, automatic Stage C chaining on success), in chunks per this project's established discipline:

| Chunk | Citations | Outcome |
| --- | --- | --- |
| 1 (stability check) | 20 | 18/20 synced — unaffected by §4's bug (tier-2 citations contain no "Đ") |
| 2 | 50 | 20/50 synced directly; the §4 bug discovered here |
| 2 retry (fixed script) | 30 (the failures from chunk 2) | 25/30 synced |
| 3 | 50 | Interrupted mid-chunk at the user's request (40/50) |
| — interruption — | — | Predicted, 15 minutes ahead, exactly how many more documents would complete (accounting for the document already in flight); server stopped cleanly the moment the predicted count was reached, cutting no document short. Resumed the next calendar day. |
| 3 tail (resume) | 9 (chunk 3's untouched remainder) | 9/9 synced |
| 4 | 50 | 48/50 synced |
| 5 | 30 | 25/30 synced |

**On the interruption:** stopping mid-chunk required a hard container stop, not a BullMQ cancel — an already-`active` BullMQ job cannot be cancelled through the API (only `waiting` jobs can), the same constraint this project's earlier tier-5/tier-6 evaluation documented. A short-horizon prediction (based on the chunk's own observed per-document rate, explicitly accounting for time already sunk into the in-flight document) was used to pick a clean stopping point; the actual stop landed within 14 minutes of the 15-minute prediction. Resuming the next day required only re-diffing the candidate list against Postgres to find the untouched remainder (10 citations: 1 already-attempted genuine miss + 9 never touched) — no citation was double-processed or skipped.

---

## 6. Final results

**185/200 synced (92.5%), 15 not found (7.5%).** Breakdown of the 15 by tier: 2 tier-2 (Luật/NQ), 4 tier-3 (Pháp lệnh/UBTVQH), 4 tier-5 (Nghị định), 5 tier-6 (Quyết định TTg — all from 2010–2011, consistent with the "older-document archive gap on congbao/vanban.chinhphu.vn" pattern already flagged in the tier-5/tier-6 evaluation report). **Zero real pipeline errors** (crashes, unhandled exceptions) across the entire 200-citation run — every non-synced outcome has a concrete, understood cause.

**Corpus state, before → after:**

| Metric | Before (399 docs) | After (584 docs) | Delta |
| --- | --- | --- | --- |
| Total documents | 399 | 584 | +185 |
| `index_scope: 'full'` (reached Stage B successfully) | 239 | 344 | **+105** |
| `index_scope: 'metadata_only'` | 160 | 240 | +80 (see §7) |
| Documents with a `can_cu` node | 239 (100% of `full`) | 344 (100% of `full`) | +105 |
| `document_reference` rows | 4,629 | 6,476 | **+1,847** |
| Dangling references | 2,214 (47.8%) | 3,017 (46.6%) | +803, share essentially unchanged |

**105 documents went through a complete, real Stage A→B→C pass** in this evaluation alone — up from the single document (`47/2014/QH13`) that had done so before this evaluation began, per the prior overview report's own headline finding. This is the first evaluation to validate the automatic Stage-C-chaining-after-Stage-B behavior at meaningful scale under real conditions, not just in a one-off manual fix.

---

## 7. `metadata_only` root cause — both this run's 80 and the pre-existing 100-document backlog

**This run's 80 new `metadata_only` documents:** 33 have `.doc`/`.rtf` attachments (permanently out of `document-processor`'s PDF-only scope, by design). The remaining 47 have PDF attachments; **all 47 were traced to a specific logged outcome, with zero exceptions**: every one shows `"outcome":"rejected","reason":"Trang N có dấu che nội dung"` (VLM seal-over-content self-report) in `document-processor`'s own event log. This is the designed safety behavior described in `document-processor`'s architecture (any page resolving to `[[SEAL:CONTENT]]` rejects the whole document) — not a bug, not a timeout, not an infrastructure issue.

**This also closes a previously-open question.** [`2026-09-19-stage-c-backfill-evaluation.md`](2026-09-19-stage-c-backfill-evaluation.md) §3 flagged 100 pre-existing PDF-attached documents stuck at `metadata_only` with "root cause not established — no usable pipeline-event log was found on this host." The event log does exist — at `/log/stage-a-events.jsonl` inside the container, a different path than the host-mounted `log/` directory checked at the time, and it retains history back to 2026-09-04. Tracing all 100 of those citations against it now:

| Cause | Count |
| --- | --- |
| Seal-over-content rejection | 93 |
| PDFium render error (`PdfiumError: Failed to l...`) | 3 |
| Job-wait timeout (extraction never finished within budget) | 1 |
| Extraction failure after 3 retry rounds (1 doc: 3 pages; 1 doc: 29 pages) | 2 |
| Format-rejection edge case (a non-PDF attachment on an otherwise-PDF-classified document) | 1 |

**93% is the exact same seal-rejection mechanism** as this evaluation's own 47 — the backlog was never mysterious, it just needed the right log path. The remaining 7% (7 documents) splits into small numbers of genuine, low-frequency issues: a handful of PDFium render errors (the same bug class already fixed once for *concurrent* access, per the tier-1/tier-2 evaluation — these specific 3 may be a different manifestation, worth a targeted look if pursued), one real timeout, and two genuine extraction failures after full retry exhaustion.

---

## 8. Recommendations

1. **No pipeline fix is required from this evaluation.** Both `metadata_only` outcomes (this run's and the pre-existing backlog's) are now fully explained by design behavior (format scope, seal safety) plus a small, already-bounded tail of infrastructure edge cases (7 documents total across 180 metadata-only PDFs traced) — not a systemic gap.
2. **If the 7-document tail from §7 is worth chasing**, the 3 PDFium render errors are the most promising lead — check whether they're a new manifestation of the known concurrent-access bug or a genuinely different, unrelated render failure, before writing them off as one-offs.
3. **Update this project's own tooling conventions**: any future ad-hoc bash/curl script that sends Vietnamese-diacritic text to this API from a Windows/Git-Bash environment must use file-based `curl` I/O (`--data-binary @file`, `-o file`), never a shell variable expanded into command-line arguments — see §4. Worth a one-line note in `CLAUDE.md` or the scrape-pass runbook if this kind of ad-hoc scripting recurs.
4. **Run `PATCH /sync/refs/all`** to heal any of the 3,017 dangling references now newly resolvable — not yet run as part of this evaluation, same standing recommendation as the prior Stage C report.
5. **This evaluation still only exercised the congbao.chinhphu.vn/vanban.chinhphu.vn fallback legs** (vbpl.vn, the primary source, remains WAF-blocked from this environment on every single one of the 200 citations — confirmed via the consistent `locator.check: Timeout 30000ms exceeded` pattern in every log trace pulled for this report). The primary source's own scrape+OCR+extract behavior is still unvalidated from this environment.

---

## Related files

- [`2026-09-19-stage-abc-pipeline-overview.md`](2026-09-19-stage-abc-pipeline-overview.md) — the report whose recommendation #1 this evaluation completes
- [`2026-09-19-stage-c-backfill-evaluation.md`](2026-09-19-stage-c-backfill-evaluation.md) — §3's open question on the 100-document backlog, closed out in §7 above
- [`docs/monitoring/stage-abc-eval-candidates-200.md`](../monitoring/stage-abc-eval-candidates-200.md), `.csv`, `.json` — candidate selection methodology and data
- `server/src/crawl/document-sync-cascade.service.ts` — the real Stage A→B→C orchestration this evaluation exercised
- `server/src/pipeline-log/pipeline-log.service.ts` — the file-based event log (`/log/stage-a-events.jsonl` inside the container) that made §7's root-causing possible
- Session memory `project_document_processor_vlm_nondeterminism` — a related, separately-discovered `document-processor` finding from the prior evaluation
