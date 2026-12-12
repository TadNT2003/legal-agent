# Report: Stage A→B→C→D1 reload evaluation — the 22/09 200-citation sample from an empty database

**Report time: 2026-12-12, 04:30 UTC. Run: 2026-12-11, 03:52–11:12 UTC.**

> **Vietnamese version:** [2026-12-12-stage-abcd-reload-evaluation.vi.md](2026-12-12-stage-abcd-reload-evaluation.vi.md). This English version is authoritative — prefer it on any discrepancy.

This report covers re-running the [2026-09-22 integration evaluation](2026-09-22-stage-abc-integration-evaluation.md)'s 200-citation sample ([`stage-abc-eval-candidates-200.json`](../monitoring/stage-abc-eval-candidates-200.json)) through the complete pipeline: Stage A (crawl) → Stage B (`document-processor` OCR) → Stage C (LLM reference extraction) → Stage D1 (document-level dangling-reference healing, new). It ran on a freshly rebuilt `test-legal-agent` stack whose database started **empty**. The 22/09 run instead added the same 200 citations on top of a 399-document corpus.

It had three goals:

- validate Stage D1 ([`stage-d-implementation-plan.md`](../plan/stage-d-implementation-plan.md), milestones 1–3) on real data;
- re-measure A→B→C after the Stage C fixes made the same day;
- produce a clean corpus to build Stage D2 against.

It covers the code that ran, execution, final results, Stage C quality, a Stage C re-run experiment, and a newly found defect: the congbao.chinhphu.vn leg resolved none of the 200 citations.

---

## 1. Quick overview

| Area | Result | Key finding | Conclusion |
| --- | --- | --- | --- |
| Full run, 5 chunks | **181/200 synced (90.5%)**, 19 not found, 0 pipeline errors | ~7 h 20 min; every non-synced outcome has a logged cause | ✅ Completed |
| Source mix | **181/181 from vanban.chinhphu.vn**, 0 from congbao, 0 from vbpl.vn | vbpl.vn is WAF-blocked as before. **congbao.chinhphu.vn missed all 200**: its listing parser no longer matches the site's HTML, and its discovery search window is too narrow (§6) | ❌ New defect, not yet fixed — [flagged-documents §30](../monitoring/law-index-flagged-documents.md) |
| `metadata_only` | 94/181 (52%): 62 seal-over-content rejections + 30 `.doc` + 2 `.rtf` | 100% traced to a logged cause; 15 more seal rejections than 22/09 on the same citations | ✅ Explained; ⚠️ seal variance open (§7) |
| Stage C | 1,774 references from 87 full-text documents (median 14, none with 0) | Parse-error retries fell from 16 (chunk 1, old parser) to 1 across chunks 2–5; 0 units lost after the fix | ✅ Fix confirmed ([§29](../monitoring/law-index-flagged-documents.md)) |
| Stage C re-run experiment | An additive re-run added **+51%** rows (179 → 270) | 32 semantic duplicates (mostly `reference_type` flips) + 59 references the first pass missed | ⚠️ Stage C is not stable run to run (§8) |
| Stage D1 | 10 references healed during the run, 0 at the final pass over 587 candidates | No dangling citation is a mere spelling variant of a corpus document | ✅ Works as designed; nothing left to heal yet |

---

## 2. Code under test

Branch `feat/stage-d-reference-healing`, unpushed. Relevant commits, all made 2026-12-11:

| Commit | Change |
| --- | --- |
| `49f6794` | `resolveCandidateTarget` extracted from Stage C for D1's reuse (milestone 1) |
| `1f4afce` | Stage D1: `PATCH /reference-healing/document-level`, `GET /reference-healing/dangling` (milestone 2) |
| `821853e` | Stage C dedup key fix: unresolved references to distinct targets were dropped ([§28](../monitoring/law-index-flagged-documents.md)) |
| `5f36f16` | End-of-batch heal in `crawl/` switched to D1; old regex-based heal deleted (milestone 3) |
| `11add54` | Stage C parser: salvage wrapped JSON, validate each candidate ([§29](../monitoring/law-index-flagged-documents.md)). **Deployed between chunks 1 and 2** |

Before the run: 830/830 unit tests passed; migrations applied to an empty Postgres 17; D1 smoke-tested on the empty database.

---

## 3. Execution

`POST /crawl/citation/batch` in 5 chunks, polled by a Node driver that sends bodies via `fetch`, not curl argv (see CLAUDE.md's UTF-8 note).

| Chunk | Citations | Time (UTC) | Synced | Not found | D1 healed at end |
| --- | --- | --- | --- | --- | --- |
| 1 | 0–19 | 03:52–04:28 | 18 | 2 | 0 |
| 2 | 20–69 | 04:30–06:36 | 41 | 9 | 9 |
| 3 | 70–119 | 06:36–08:37 | 49 | 1 | 0 |
| 4 | 120–169 | 08:37–10:44 | 48 | 2 | 0 |
| 5 | 170–199 | 10:45–11:12 | 25 | 5 | 1 |
| **Total** | 200 | ~7 h 20 min | **181** | **19** | **10** |

Average pace was ~2.2 min per citation, dominated by Stage B OCR. The longest single wait was a 100-page PDF (14/2026/NĐ-CP) at ~49 pages per 3.5 min. Every citation also spent ~30 s on the vbpl.vn Playwright timeout before falling through.

**Mid-run intervention:** chunk 1 ran with the old Stage C parser. After it finished, the fix (`11add54`) was deployed. Chunk 1's 10 full-text documents then had their outbound references deleted (270 rows; the 16 inbound references from other documents were untouched) and were re-extracted once with the new parser. **Every document in the final corpus therefore carries exactly one Stage C pass with the same parser.**

---

## 4. Final results

**Corpus:** 181 documents (87 `full`, 94 `metadata_only`), 15,824 `document_node` rows, 1,774 `document_reference` rows.

**By tier:**

| Tier | Candidates | Synced | `full` | `metadata_only` | Not found | References |
| --- | --- | --- | --- | --- | --- | --- |
| 2 (Luật / NQ QH) | 35 | 33 | 18 | 15 | 2 | 591 |
| 3 (Pháp lệnh / NQ UBTVQH) | 9 | 1 | 0 | 1 | **8** | 0 |
| 5 (Nghị định) | 119 | 116 | 52 | 64 | 3 | 1,024 |
| 6 (Quyết định TTg) | 37 | 31 | 17 | 14 | 6 | 159 |

**References, by the D1 audit buckets:**

| Bucket | Rows | Meaning |
| --- | --- | --- |
| Resolved | 529 (29.8%) | `target_document_id` set |
| `document` | 587 (33.1%) | Target citation known, document not in the corpus; D1 heals these once it arrives |
| `title_only` | 658 (37.1%) | Neither target id nor citation; D1 cannot heal these |
| `node` (upper bound) | 425 | Target document set, target node null; Stage D2's input. An upper bound, since references that never named a node look the same in storage |

The most-referenced missing targets are 15/2020/NĐ-CP (39 references), 67/2013/NĐ-CP (33), 50/2014/QH13 (15), 163/2013/NĐ-CP (13) and 20/2021/NĐ-CP (13). Syncing these first would resolve the most dangling rows per document added.

**Not found (19):** 8 tier-3 (NQ UBTVQH and Pháp lệnh), 6 tier-6 (QĐ-TTg, mostly 2010–2011), 3 tier-5 (46/2012, 70/2015, 04/2023/NĐ-CP), 2 tier-2 (75/2019/QH14, 142/2025/QH15). All 19 fell through all three sources.

---

## 5. Comparison with the 2026-09-22 run

Same 200 citations. The corpora differ: 22/09 started from 399 existing documents, this run from 0.

| | 2026-09-22 | 2026-12-11 |
| --- | --- | --- |
| Synced | 185 | 181 |
| Not found | 15 (tier 3: 4) | 19 (tier 3: **8**) |
| `.doc`/`.rtf` | 33 | 32 |
| Seal-over-content rejections | 47 | **62** |
| `metadata_only` share of synced | 43% | 52% |
| Dangling share | 46.6% (of the whole 584-doc corpus) | 70.2% |

- **Dangling share is not comparable.** A corpus built from an empty database has far fewer targets to resolve against; 22/09's figure also included 399 older documents.
- **The tier-3 drop (5 → 1 synced) and the +15 seal rejections** are both consistent with the congbao leg having worked, at least partly, on 22/09 and not now. congbao serves deterministic DOCX/PDF text with no OCR and no seal check, and it carries UBTVQH instruments that vanban.chinhphu.vn mostly doesn't. Earlier reports never broke results down by source, so this can't be confirmed retroactively (§6). The other explanation for the seal delta, VLM non-determinism, is not ruled out (§7).

---

## 6. New defect: congbao.chinhphu.vn resolved 0 of 200 citations

`log/stage-a-events.jsonl` (test stack: `test-data/log/`) records `congbao.chinhphu.vn did not find "…" — falling through to the next source` for **all 200 citations**. The site itself is reachable: HTTP 200 from both the host and the server container. Two independent problems in `CongbaoDiscoveryService`'s path:

1. **The listing parser no longer matches the site's HTML.** `parseCongbaoListingPage` reads each item from a `[data-url]` element whose own text holds `Ký hiệu:` and `Ban hành:`. The redesigned listing wraps each item in `div.item--vb`, and `data-url` now sits only on the item's share and copy-link buttons, whose text is "Chia sẻ văn bản" / "Copy link chi tiết". Every page therefore parses to **0 items**, and discovery returns "not found" after one GET per category. Reproduced against the live `nghi-dinh-l1` listing: 277 pages, 10 items per page, 0 parsed.
2. **The search window is too narrow even with a working parser.** The binary search stops at the first page whose first item has the target *year*, then scans only ±2 pages. A year of Nghị định now spans ~40 pages at 10 items per page. With the parser patched in a probe (not in code), **6/6 sampled Nghị định/QĐ-TTg citations still missed**, including 429/2026/NĐ-CP, which sits on page 1. The one hit was a Luật, whose category is small. The [design](../proposal/congbao-source-evaluation.md) binary-searched on the full issue *date*; the implementation only knows the year.

**When congbao broke is unknown.** No earlier report split Stage A results by source.

**Impact:** with congbao dead, every document goes to vanban.chinhphu.vn and therefore through OCR. That is the cause of all 94 `metadata_only` outcomes in this run (62 seal, 32 `.doc`/`.rtf`). It also means every synced document that congbao does carry was sent to the VLM instead of getting deterministic text. How many that is will be known once discovery works.

> **Update, same day:** fixed after this report was written; see [flagged-documents §30](../monitoring/law-index-flagged-documents.md). The fix also handles three congbao spellings found while live-testing it. A live check on 39 of the 200 citations resolved 19/20 previously-synced and 12/19 previously not-found citations. The numbers in this report are from before the fix.

**Not fixed in this run.** Logged as [flagged-documents §30](../monitoring/law-index-flagged-documents.md). Fix outline:
- parse `.item--vb` containers, keeping the old layout as a fallback;
- search within the year by citation number or issue date rather than stopping at any page of the year, or scan all pages of the year when the number can't be used;
- add a regression fixture from the current HTML.

---

## 7. `metadata_only` root cause

All 94 have a logged cause in `stage-a-events.jsonl`. All 94 fell through congbao (§6) to vanban.chinhphu.vn, and none failed for infrastructure reasons:

| Cause | Count | Nature |
| --- | --- | --- |
| VLM self-reported seal over content on some page (`Trang N có dấu che nội dung`) | 62 | Designed safety behavior |
| `.doc` attachment | 30 | Outside `document-processor`'s PDF-only scope |
| `.rtf` attachment | 2 | Same |

22/09 had 47 seal rejections on the same citations. Two non-exclusive explanations remain open:
- documents that came from congbao then now go through OCR (§6);
- the VLM's seal self-report is non-deterministic, the same class as the open defect in `docs/report/2026-09-19-stage-c-backfill-evaluation.md` §6.

They can be separated once congbao is fixed: re-OCR the 62 and count how many flip.

---

## 8. Stage C quality

**Parser fix (`11add54`):**

| Chunk | Parser | Parse-error retries | Units lost | Candidates dropped by validation | INSERT failures |
| --- | --- | --- | --- | --- | --- |
| 1 | old | 16 | 1 | — | 1 (`reference_type` NOT NULL) |
| 2 | new | 1 | 0 | 10 | 0 |
| 3 | new | 0 | 0 | 4 | 0 |
| 4 | new | 0 | 0 | 1 | 0 |
| 5 | new | 0 | 0 | 2 | 0 |

The remaining parse error was genuinely malformed JSON (a missing `,`), which the retry loop exists for. The 17 dropped candidates all lacked a valid `referenceType` and would previously have failed at INSERT.

**Re-run experiment, chunk 1's 10 documents:** an additive `POST /sync/refs/extract-llm` re-run on top of an existing pass added **91 rows to 179 (+51%)**.
- 32 new rows repeat an existing row's `raw_citation_text` from the same document under a different dedup key:
  - 21: `reference_type` flipped, e.g. `cites`↔`implements`, `implements`→`guides`, `has_basis`↔`cites`;
  - 7: target resolved differently;
  - 4: different source node.
- 59 are references the first pass didn't extract at all.

A single clean pass after deleting gave 175 rows, close to the first pass's 179 in total but distributed differently per document (e.g. 82/2025/QH15: 30 → 24; 51/2014/QH13: 49 → 57).

**Conclusion:** Stage C's output varies materially between runs, in both recall and classification. Consequences:
- Additive re-runs accumulate that variance as duplicates.
- Recovery and D2 should delete then re-extract. [Flagged-documents §28](../monitoring/law-index-flagged-documents.md)'s recovery note has been amended accordingly.
- A single pass under-reports a document's references. How much is unknown, since there is no ground truth.

---

## 9. Stage D1 on real data

- **During the run:** each batch's end-of-batch D1 heal resolved 9 references after chunk 2 and 1 after chunk 5. Chunks 1, 3 and 4 had nothing newly resolvable.
- **Final pass** (`PATCH /reference-healing/document-level`, no body): scanned 587 `document`-bucket rows, healed 0, merged 0. The audit counts before and after were identical (587 / 658 / 425).
- **Spelling-variant check:** after normalizing case, `Đ`/`D` and punctuation, **no** dangling `target_citation` matches a corpus document's citation, so D1 is not missing heals through formatting differences. The 587 are genuinely waiting for documents not yet in the corpus.
- **Not exercised:** the `merged` outcome (a dangling row whose resolved twin already exists) didn't occur in this corpus; it is covered by integration tests only.

---

## 10. Recommendations

1. **Fix the congbao leg first (§6)**, before any further backfill or evaluation. It is the cheapest source (no OCR), judging by 22/09's tier-3 results likely the better source for UBTVQH instruments, and the likely remedy for part of `metadata_only`. Then re-run this same sample: run-to-run comparability is now established, and the delta would measure congbao's contribution directly.
2. **Then separate the seal-variance question (§7)**, by re-OCRing the 62 seal-rejected documents and counting flips.
3. **Stage D2 should delete then re-extract** (§8), as the plan already assumes. Don't rely on additive Stage C re-runs anywhere.
4. **Consider a Stage C stability measure before tuning it:** two passes per document, measuring agreement on (target, `reference_type`). This sample's 87 documents are enough.
5. **Prioritize syncing the most-referenced missing targets** (§4) when growing the corpus. D1 will heal their inbound rows automatically at the end of each batch.
6. **Break Stage A results down by source** in every future evaluation, so a dead leg is visible on the day it dies.

---

## Related files

- [`../plan/stage-d-implementation-plan.md`](../plan/stage-d-implementation-plan.md): Stage D plan (milestones 1–3 used here)
- [`../monitoring/law-index-flagged-documents.md`](../monitoring/law-index-flagged-documents.md): §28 (dedup key), §29 (Stage C parser), §30 (congbao discovery)
- [`2026-09-22-stage-abc-integration-evaluation.md`](2026-09-22-stage-abc-integration-evaluation.md): the run compared against
- [`../proposal/congbao-source-evaluation.md`](../proposal/congbao-source-evaluation.md): congbao discovery design
- [`../monitoring/stage-abc-eval-candidates-200.md`](../monitoring/stage-abc-eval-candidates-200.md): the sample
