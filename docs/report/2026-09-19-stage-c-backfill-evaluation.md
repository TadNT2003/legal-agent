# Report: Stage C reference-extraction backfill — full evaluation

**Report time: 2026-09-19, 09:30 UTC.**

> **Vietnamese version:** [2026-09-19-stage-c-backfill-evaluation.vi.md](2026-09-19-stage-c-backfill-evaluation.vi.md). This English version is authoritative — prefer it on any discrepancy. Section numbers (§) match 1:1 between the two.

This report covers the completion of Giai đoạn 7 (backfill) of [`docs/plan/reference-extraction-plan.vi.md`](../plan/reference-extraction-plan.vi.md) — the first full-corpus run of Stage C (LLM-based cross-document reference extraction) against every `index_scope: 'full'` document that existed in the `test-legal-agent` stack before Phases 1–6 of that plan were implemented. It covers: methodology, an unplanned mid-run stop and clean resume, final corpus-wide results, one genuine data-quality anomaly found and root-caused, and recommendations.

---

## 1. Quick overview

| Stage | Scope | Result | Key finding | Conclusion |
| --- | --- | --- | --- | --- |
| Pre-flight audit | All 399 documents in `test-legal-agent-postgres`, excluding `document_reference` | Schema clean (migration 0009 applied), 0 orphaned/duplicate/null-field data issues in `document`/`document_node` | 0 of 399 documents had a `can_cu` node yet — all were synced before Giai đoạn 1 introduced that node type | ✅ Clean corpus, 1 concrete gap identified before backfill |
| Rebuild pass | 239 `index_scope: 'full'` documents, via `POST /sync/nodes/rebuild` | 239/239 processed, 228 `synced` directly + 11 client-side "timeout" entries — **all 11 verified successful server-side** | 0 real failures, 0 Gate-3 rejections | ✅ 100% success rate |
| Mid-run stop | Requested after chunk 4 (document 142/239) | Stopped cleanly at a chunk boundary with no partial/corrupted state; confirmed the sync endpoint does not abort server-side work when the client disconnects | Client-side stop and server-side completion are decoupled — same mechanism behind the 11 "timeout" false negatives | ✅ No data-safety issue |
| Resume | Remaining 97 documents, 2 chunks | 97/97 processed cleanly | Resumed from a tracked remaining-list diffed against already-processed citations — no re-processing, no gaps | ✅ Completed |
| Anomaly found | `47/2014/QH13` — the only document without a `can_cu` node after the full pass | Root-caused to VLM run-to-run non-determinism in `document-processor`'s OCR, not a parser bug — self-healed on a plain forced re-sync | Same PDF, one run: letterhead repeated 291×, burying the real preamble past the `can_cu` position gate; next run: letterhead 2×, clean | ✅ Fixed by re-sync, no code change; also the first document to go through a real Stage A→B→C pass in one call |
| Final corpus state | All 399 documents | 239/239 documents have a `can_cu` node (100%); 4629 `document_reference` rows total, 100% `extraction_method: 'llm'` | 2214 dangling (47.8%), concentrated in `amends`/`repeals` (88–91% dangling) — expected given the corpus is a 399-document slice | ✅ Backfill complete |

---

## 2. Why this evaluation

Phases 1–6 of `docs/plan/reference-extraction-plan.vi.md` built Stage C (the LLM-based `document_reference` extraction pipeline) and wired it into every live sync path (vbpl.vn, congbao.chinhphu.vn, vanban.chinhphu.vn), then deleted the deterministic extraction path it replaced. None of that touched documents already sitting in Postgres from before Stage C existed — a pre-flight audit (this report's own §3) found all 399 documents in the `test-legal-agent` stack predated `can_cu` node support entirely, meaning Stage C had never run against any of them and none would ever get `has_basis` ("Căn cứ ban hành") references without a deliberate backfill pass. This report is that backfill, executed end to end, plus the verification needed to trust its result.

**Environment:** the existing `test-legal-agent` isolated stack (`docker-compose.test.yml`), already running migration 0009 (drops `is_consolidated`/`consolidates_document_id`, applied earlier in the same work). No new environment setup needed.

---

## 3. Pre-flight audit — corpus state before backfill

Before running any rebuild, the full `test-legal-agent-postgres` corpus was audited (excluding `document_reference`, which the backfill itself would populate):

- **399 documents total** — 239 `index_scope: 'full'`, 160 `metadata_only`. All 399 sourced from `vanban.chinhphu.vn` (no vbpl.vn/congbao.chinhphu.vn documents present in this stack).
- **Schema**: `\d document` matched `document.schema.ts` exactly — no leftover `is_consolidated`/`consolidates_document_id` columns.
- **Data integrity**: 0 duplicate `citation_id`, 0 blank `content_version`/`title`, 0 invalid dates (future-enacted, effective-before-enacted), 0 stale `raw_source` key shapes (all 399 had exactly `{extractionMethod, fullText, scrapedAt, source, sourceUrl}`, no leftover `relations`/`consolidation` keys from the deleted deterministic path).
- **`document_node` tree health**: 41,768 nodes, 0 orphaned rows (`parent_id` pointing nowhere), 0 null `content_hash`/`path`/`label`, 0 duplicate-ordinal siblings (the historical duplicate-Khoản bug class was absent). 100% of `full` documents had ≥1 `dieu` node (Gate 3 compliance); the `full`/`metadata_only` split matched the presence/absence of any node 1:1 (239↔239, 160↔0).
- **The one gap found**: 0 of 41,768 nodes were `node_type: 'can_cu'` — expected, since `can_cu` was only added to `document-node.parser.ts` in Giai đoạn 1 of this session's work, after all 399 documents were originally synced. This meant every one of the 239 `full` documents would silently produce zero `has_basis` references under a plain `POST /sync/refs/extract-llm` call (its node-walker has nothing to walk without a `can_cu` node) — motivating the choice to backfill via `POST /sync/nodes/rebuild` instead, which regenerates the tree (adding `can_cu` where present) before chaining Stage C.
- **160 `metadata_only` documents, breakdown**: 60 have `.doc`/`.rtf`/`.docx` attachments — permanently out of scope (`document-processor` is PDF-only by design). The remaining 100 have PDF attachments with `extractionMethod: null` — genuinely OCR-eligible but never successfully extracted; root cause not established in this pass (no usable pipeline-event log was found on this host for these citations). Flagged as a separate Stage B follow-up, out of Stage C's scope.

---

## 4. Backfill execution — 239 documents, 6 chunks, one user-requested stop

Run via `POST /sync/nodes/rebuild` (not the network-touching `POST /crawl/citation` — the point of `rebuild` is to regenerate the node tree, including the new `can_cu` node type, from the `fullText` already stored in `document.raw_source`, then immediately chain `ReferenceExtractionService.extractAndPersist`), chunked per this project's established discipline (stability check first, then larger chunks, reporting between each):

| Chunk | Documents | Outcome |
| --- | --- | --- |
| Stability check | 10 | 10/10 `synced`, 0 errors, timing 16s–250s (avg 86.4s) — confirmed safe to scale up |
| Chunk 2 | 50 (documents 11–60) | 50/50 `synced` directly or verified; 3 client-timeout entries, all verified successful server-side |
| Chunk 3 | 50 (documents 61–110) | 50/50 `synced`; 3 more client-timeout entries, same verification pattern |
| Chunk 4 | 50 (documents 111–160), **stopped at document 32/50 (global position 142) on explicit request** | 32/32 processed cleanly before the stop — confirmed via output-line count matching the results log exactly, no partial/orphaned document |
| Resume, chunk 5 | 50 (of 97 remaining) | 50/50 `synced` directly, 0 errors |
| Resume, chunk 6 (final) | 47 (of 97 remaining) | 47/47 processed; 1 more client-timeout entry, verified successful |

**On the mid-run stop:** the user asked to stop after observing the process was going to take multiple hours end to end. Because `POST /sync/nodes/rebuild` is a synchronous HTTP endpoint (not a BullMQ job), stopping the client-side loop was confirmed **not** to abort the in-flight document server-side — the same behavior already observed via the 11 client-timeout cases below. The stop landed cleanly at a chunk boundary (the last logged document, `34/2024/NĐ-CP`, matched the results file's line count exactly), so no manual reconciliation was needed before resuming; the remaining 97 documents were tracked in a plain CSV diffed against the already-processed list.

**On the "client timeout" entries (11 total across the whole run):** the rebuild script set a client-side `curl --max-time` ceiling (300s, later raised to 600s) to avoid an indefinitely hanging loop. 11 documents — generally the larger ones (up to 564 `document_node` rows) — exceeded that ceiling from the client's point of view. Every one of the 11 was independently verified against Postgres after the fact (querying for a `can_cu` node and a non-zero `document_reference` count for that citation) and **all 11 had completed successfully server-side** despite the client giving up. This confirms the sync endpoint's request lifecycle is not tied to the client connection — a Node/Nest process continues executing a request's handler to completion even after the client socket closes, unless code explicitly wires an abort signal (it doesn't here). This is worth keeping in mind operationally: a "timeout" from this kind of script is not evidence of failure and should always be verified against the database, not retried blindly (retrying would risk wasted duplicate LLM calls, though `insertLlmReference`'s dedup key would prevent duplicate rows).

---

## 5. Final corpus-wide results

Snapshot taken after the full 239-document pass plus the one targeted re-sync in §6:

| Metric | Value |
| --- | --- |
| Total documents | 399 (239 `full`, 160 `metadata_only`, unchanged by this pass) |
| Total `document_node` rows | 42,116 |
| Documents with a `can_cu` node | **239/239 (100%)** |
| Total `document_reference` rows | **4,629** |
| `extraction_method` distribution | 100% `llm` — confirms zero leftover rows from the deleted deterministic path |
| Resolved references (`target_document_id` set) | 2,415 (52.2%) |
| Dangling references (`target_document_id` null) | 2,214 (47.8%) — expected, given this 399-document corpus is a small slice; not itself a defect (Stage D's healing endpoints, `PATCH /sync/refs/all`, are the intended remedy as more of the real corpus gets scraped) |

**By `reference_type`** (count, dangling count, dangling rate):

| Type | Count | Dangling | Dangling rate |
| --- | --- | --- | --- |
| `has_basis` | 2,321 | 760 | 33% |
| `cites` | 940 | 407 | 43% |
| `amends` | 684 | 600 | **88%** |
| `implements` | 420 | 220 | 52% |
| `repeals` | 223 | 203 | **91%** |
| `guides` | 22 | 11 | 50% |
| `explains` | 19 | 13 | 68% |

`amends`/`repeals` carry the highest dangling rates — expected, since a document amending or repealing another almost always targets an *older* document, and this 399-document corpus (entirely from vanban.chinhphu.vn, no systematic historical coverage) has no guarantee of containing that older target. This should improve organically as more of the real corpus is scraped, not by any change to Stage C itself.

**Confidence distribution** (`document_reference.confidence`, bucketed):

| Bucket | Count |
| --- | --- |
| 0.0–0.3 | 173 (3.7%) |
| 0.4–0.7 | 72 (1.6%) |
| 0.8–0.9 | 796 (17.2%) |
| 1.0 | 3,588 (77.5%) |

The vast majority of extractions carry full confidence; the ~3.7% at 0.0–0.3 is a small enough tail to be worth a manual spot-check before this data feeds any downstream ranking/filtering logic, but is not large enough to suggest a systemic extraction-quality problem.

**Zero Gate-3 rejections and zero unrecovered failures** across the entire 239-document pass.

---

## 6. Anomaly found and resolved: `47/2014/QH13` — VLM output non-determinism, not a code bug

After the full 239-document pass, exactly one document — `47/2014/QH13` (Luật, sourced from `vanban.chinhphu.vn` via VLM OCR) — had no `can_cu` node, the sole exception in an otherwise 239/239-clean result.

**Investigation:** the document's stored `raw_source.fullText` (65,941 characters) had the letterhead block ("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM / Độc lập - Tự do - Hạnh phúc") repeated **291 times** in sequence at the start of the text, before any real content. This pushed the document's actual "Căn cứ..." preamble to character offset 28,573 — past `document-node.parser.ts`'s position-gated window for recognizing a `can_cu` node (a deliberate gate that exists specifically to avoid false-matching the phrase "Căn cứ" when it appears deep inside a document's body text, not its preamble). The gate behaved correctly given its input; the input itself was corrupted upstream, before the parser ever saw it.

**Resolution and root cause:** re-syncing the identical document via `POST /crawl/citation {citation: "47/2014/QH13", force: true}` — a full Stage A (re-scrape) → Stage B (fresh `document-processor` OCR pass on the same PDF) → Stage C (automatic reference-extraction chaining) cycle, not the `nodes/rebuild` shortcut that only reuses already-stored text — completed in 281 seconds and produced clean output on the very next attempt: letterhead down to 2 occurrences (a normal amount), text length 65,941→49,355 characters, a `can_cu` node present, and 11 new `document_reference` rows extracted. Same PDF, same `document-processor` build, no code changed between the two runs. This confirms the root cause was **VLM run-to-run non-determinism** in the OCR step, not a defect in this repository's parsing or extraction code — see the persisted finding in [[project_document_processor_vlm_nondeterminism]] (session memory) for the operational takeaway: before root-causing a similar symptom (garbled/repeated-header text, a missing `can_cu` node) as a parser bug, try a plain forced re-sync first.

This also makes `47/2014/QH13` the first document in this project to go through a complete, real Stage A→B→C pass in a single call — every prior Stage C validation (Phase 4's checkpoint on `06/2017/QĐ-TTg`, and this backfill's 239 documents) either used a hand-run script bypassing Nest's DI, or the `nodes/rebuild` shortcut that reuses already-stored text rather than re-scraping and re-OCR'ing from scratch.

---

## 7. Recommendations / next steps

1. **Investigate whether the letterhead-repetition defect is broader than this one document.** `47/2014/QH13` was caught only because its `can_cu` node happened to be absent — a subtler version of the same defect (fewer repeats, not enough to push the preamble past the gate) could exist undetected in some of the other 238 "clean" documents, silently degrading the *quality* (not the presence) of their content. A corpus-wide scan for anomalous line-repetition patterns in `raw_source.fullText` would surface this if present.
2. **Run `PATCH /sync/refs/all`** to heal any of the 2,214 dangling references that are newly resolvable now that this backfill has populated `document_reference` — per `CLAUDE.md`'s own scrape-pass runbook (§5), this heal step is normally run once after a pass like this and was not yet run as part of this evaluation.
3. **Treat the 100 PDF-attached-but-never-OCR'd `metadata_only` documents (§3) as a separate Stage B follow-up.** Root cause wasn't established in this pass (no usable event log on this host for these citations) — worth a dedicated investigation before assuming they need the same VLM-retry treatment as §6's case.
4. **Budget for real elapsed time when scaling beyond this 239-document/399-document test slice.** The full pass took roughly 4.9 hours of cumulative Stage-C processing time (not counting the mid-run pause), driven almost entirely by sequential LLM calls per `dieu`/`can_cu` unit (up to 64 units for the largest document). A production-scale backfill over the real corpus should plan proportionally, and continue using the chunked, verify-then-continue discipline this pass used.
5. **The 47.8% dangling-reference rate is expected, not a defect** — re-evaluate it only after the corpus grows meaningfully beyond this 399-document vanban.chinhphu.vn-only slice; comparing this metric against a snapshot from before more documents are scraped in would be a useful regression check for Stage D whenever it exists.

---

## Related files

- [`docs/plan/reference-extraction-plan.vi.md`](../plan/reference-extraction-plan.vi.md) — the implementation plan this backfill completes (Giai đoạn 7)
- `server/src/reference-extraction/` — Stage C's own module (node-walker, prompt, parser, Bifrost client, orchestrator)
- `server/src/persistence/document-node.repository.ts` — `syncNodes()`, the rebuild's tree-regeneration step
- `server/src/sync/sync.service.ts` — `rebuildDocumentNodes()`, the endpoint this backfill drove
- `server/src/crawl/chinhphu-crawl.service.ts` — `syncDocument()`, the real Stage A→B→C path used for §6's targeted re-sync
- Session memory `project_document_processor_vlm_nondeterminism` — the persisted operational finding from §6
