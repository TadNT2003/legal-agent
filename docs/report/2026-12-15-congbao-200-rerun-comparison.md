# Report: the 200-citation sample re-run with congbao.chinhphu.vn working — compared with the 12/12 reload

**Report time: 2026-12-15, 03:30 UTC. Run: 2026-12-14, 01:40–08:42 UTC; §34 follow-up 09:25–09:39 UTC.**

> **Vietnamese version:** [2026-12-15-congbao-200-rerun-comparison.vi.md](2026-12-15-congbao-200-rerun-comparison.vi.md). This English version is authoritative — prefer it on any discrepancy.

The [12/12 reload evaluation](2026-12-12-stage-abcd-reload-evaluation.md) ran the 200-citation sample ([`stage-abc-eval-candidates-200.json`](../monitoring/stage-abc-eval-candidates-200.json)) through Stage A→B→C→D1 from an empty database. It found that congbao.chinhphu.vn, the cascade's second source, resolved none of the 200, so every document went to vanban.chinhphu.vn and Stage B OCR. congbao was fixed the same day ([flagged-documents §30](../monitoring/law-index-flagged-documents.md)) and measured on 50 citations ([congbao source measurement](2026-12-12-congbao-source-measurement.md)).

This report re-runs **the full 200** the same way: same test stack, empty database, same Stage C model. The difference from 12/12 is therefore what the working congbao leg contributes, plus the fixes made since. It covers execution, outcomes per citation against 12/12, node-tree quality, Stage C and D1, speed, and four defects the run surfaced (one still open).

---

## 1. Quick overview

| Area | 12/12 reload | This run (final) | Conclusion |
| --- | --- | --- | --- |
| Found | 181/200 | **193/200** | ✅ +12; 7 found nowhere (19 before) |
| `full` (has a node tree) | 87 | **175** | ✅ ×2; no citation went from `full` to worse |
| `metadata_only` | 94 (62 seal, 32 `.doc`/`.rtf`) | **18** (4 seal, 14 `.doc`/`.rtf`) | ✅ all 14 `.doc`/`.rtf` are from 2010 or earlier |
| Source mix | 181 vanban | **172 congbao** (159 PDF, 13 DOCX), 21 vanban | ✅ congbao is now the main source; vbpl.vn still 0 (WAF, 403) |
| Node rows / references | 15,824 / 1,774 | **30,740 / 4,027** | ✅ from twice as many `full` documents |
| Speed | ~2.2 min/citation | **~1.5 min/citation** | ✅ less OCR; ~30 s of each is still the vbpl.vn timeout |
| Node trees, same document in both runs | — | 76/84 identical Điều counts | ⚠️ 4 large drops, all congbao: new defect §36 (13 documents) |
| Defects found | — | §33 recurrences, §34 and §35 (fixed), §36 (open) | §5, §8 |

---

## 2. Code under test

Branch `feat/stage-d-reference-healing`, unpushed. Changes since the 12/12 reload:

| Commit | Change |
| --- | --- |
| `01e5cd7` … `ccd96c5` | congbao discovery, text extraction and `congbao-pdf` normalization fixed (flagged-documents §30–§32; details in the [congbao measurement](2026-12-12-congbao-source-measurement.md) §2) |
| `4f160ae` | compose: Stage C reads its own `REFERENCE_EXTRACTION_LLM_*`, falling back to the Stage B VLM settings |
| `965940c` | Stage B handoff polls the job state alongside the QueueEvents wait ([§33](../monitoring/law-index-flagged-documents.md)); deployed after chunk 1 hung |
| `aced8ca` | heading ordinals end at a Unicode word boundary; a congbao Gate 3 reject falls through to vanban ([§34](../monitoring/law-index-flagged-documents.md)); applied after the run |
| `6a536be` | citation lookups match equivalent spellings ([§35](../monitoring/law-index-flagged-documents.md)); after the run, lookup-only, changed no stored data |

**Stage C model: `SDS-AI/softdream` for every document**, the same model as 12/12, so reference counts are comparable between the two runs (unlike the 50-citation measurement, which used a local model). The server was switched to the local model only after the run.

Environment: the `test-legal-agent` stack (server port 3001). Before the run the database was emptied (`TRUNCATE document … CASCADE`, backup in `test-data/db-backups/test-legal-agent-2026-12-14-before-200-congbao.dump`) and Stage B's Redis page checkpoints were cleared, so OCR ran fresh.

---

## 3. Execution

`POST /crawl/citation/batch` in 5 chunks, bodies sent from a Node driver.

| Chunk | Citations | Time (UTC) | Synced | Skipped | Not found | D1 healed at end |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 0–19 | 01:40–01:48 (job 12, 6 citations), then hung; 03:40–03:58 (job 13, 14 citations) | 19 | 0 | 1 | 0 |
| 2 | 20–69 | 03:58–05:18 | 46 | 1 | 3 | 12 |
| 3 | 70–119 | 05:19–06:45 | 50 | 0 | 0 | 0 |
| 4 | 120–169 | 06:45–08:13 | 49 | 0 | 1 | 7 |
| 5 | 170–199 | 08:13–08:42 | 22 | 6 | 2 | 0 |
| **Total** | 200 | ~5 h 05 min of processing | **186** | **7** | **7** | **19** |

- **Chunk 1 hung** after 6 citations: a Stage B handoff finished at 01:47:51, but the crawl job never received the completion event because the QueueEvents connection had silently died ([§33](../monitoring/law-index-flagged-documents.md)). The fix (`965940c`) was deployed, the stuck job removed from Redis, and the remaining 14 citations resubmitted. About 1 h 50 min were lost and are excluded from the processing time. During chunks 2–5 the same connection loss recurred about 8 times; the new polling path caught every one.
- **The 7 skipped** were Gate 3 rejects ("cấu trúc lạ: 0 Điều"): 6 QĐ-TTg in chunk 5 and 105/2023/QH15 in chunk 2. They led to §34 (§8).
- **§34 follow-up (after the run):** the parser fix was deployed, the 38 stored congbao documents whose tree it changes were rebuilt (`POST /sync/nodes/rebuild`, 38/38 synced, 1,247 references re-extracted), and the 7 skipped citations were re-synced (job 18, 7/7 synced). All of this used the same Stage C model.

**Unless marked otherwise, the numbers below are the final state after this follow-up.** At the end of chunk 5 the corpus was 186 documents (169 `full`, 17 `metadata_only`) with 3,689 references.

---

## 4. Outcomes compared with 12/12

**Overall:**

| | 12/12 reload | This run |
| --- | --- | --- |
| Found | 181 | **193** |
| Not found | 19 | **7** |
| `full` | 87 | **175** |
| `metadata_only` | 94 | **18** |
| From congbao | 0 | **172** (159 PDF, 13 DOCX) |
| From vanban | 181 (87 OCR `full`) | **21** (3 OCR `full`, 18 `metadata_only`) |
| From vbpl.vn | 0 | 0 |

**Per citation, 12/12 → now:**

| 12/12 | Now `full` | Now `metadata_only` | Now not found | Total |
| --- | --- | --- | --- | --- |
| `full` | 87 | 0 | 0 | 87 |
| `metadata_only` | **76** | 18 | 0 | 94 |
| Not found | **12** | 0 | 7 | 19 |

No citation got worse. For 12 citations the 12/12 state can't be read back per citation: the 50-citation measurement had replaced their rows before this run's backup was taken. Their totals are exact, though: subtracting the 188 known citations from the 12/12 report's totals gives 3 `full`, 2 `metadata_only` and 7 not found, and all 12 are `full` now.

**By tier:**

| Tier | Candidates | 12/12 `full` / `md` / not found | Now `full` / `md` / not found | References 12/12 → now |
| --- | --- | --- | --- | --- |
| 2 (Luật / NQ QH) | 35 | 18 / 15 / 2 | **24 / 10 / 1** | 591 → 661 |
| 3 (Pháp lệnh / NQ UBTVQH) | 9 | 0 / 1 / 8 | **5 / 1 / 3** | 0 → 76 |
| 5 (Nghị định) | 119 | 52 / 64 / 3 | **113 / 6 / 0** | 1,024 → 3,019 |
| 6 (Quyết định TTg) | 37 | 17 / 14 / 6 | **33 / 1 / 3** | 159 → 271 |

Tier 3 (UBTVQH instruments) went from nothing usable to 5 `full`. That confirms the 12/12 report's guess that congbao carries what vanban mostly doesn't.

**`metadata_only` (18), all with a logged cause:**

| Cause | 12/12 | Now | Documents now |
| --- | --- | --- | --- |
| VLM seal over content (`Trang N có dấu che nội dung`) | 62 | **4** | 178/2025/QH15, 66.7/2025/NQ-CP, 22/2020/QĐ-TTg, 105/2023/QH15 |
| `.doc` attachment | 30 | **12** | all from 2002–2010 |
| `.rtf` attachment | 2 | **2** | 24/2003/QH11, 36/2004/QH11 |

The seal rejections fell from 62 to 4 because the documents now come from congbao as text and skip Stage B entirely. Whether the VLM's seal self-report is non-deterministic, the other explanation 12/12 left open, can't be judged from this run. All 14 `.doc`/`.rtf` documents are from 2010 or earlier, and congbao resolved none of them. They stay `metadata_only` by design.

**Not found (7):** 75/2019/QH14, 120/2026/UBTVQH15, 04/2023/UBTVQH, 37/2001/PL-UBTVQH10, 16/2021/QĐ-TTg, 08/2010/QĐ-TTg, 31/2010/QĐ-TTg. Each fell through all three sources (logged).

**Spelling:** 3 citations are stored under a spelling different from the requested one: `04/2023/NĐ-CP` → `4/2023/NĐ-CP`, `15/2011/PL-UBTVQH12` → `15/2011/UBTVQH12`, `2/2020/QĐ-TTg` → `02/2020/QĐ-TTg`. The first two are the numbers the documents themselves print; lookups now match across spellings ([§35](../monitoring/law-index-flagged-documents.md)).

---

## 5. Node-tree quality: the same documents from OCR and from congbao text

84 citations were `full` in both runs: 81 now from congbao text, 3 still from vanban OCR. Their Điều counts:

- **76 identical**;
- **4 within ±3:** 56/2024/QH15 11→12, 14/2022/NĐ-CP 5→6, 147/2025/NĐ-CP 30→31, 89/2013/NĐ-CP 35→34. Not checked against the printed text;
- **4 large drops, all congbao:** 51/2014/QH13 133→34, 03/2022/NĐ-CP 51→36, 38/2024/NĐ-CP 55→41, 99/2020/NĐ-CP 65→62.

**The large drops are a new defect, [§36](../monitoring/law-index-flagged-documents.md) (open).** congbao's PDF text keeps the printed line breaks of an enumerated cross-reference list, so lines begin with "Điều 27, Điều 28 hoặc Điều 29 của Luật này thì …" or "Điều 14; Điều 15; …". The Điều heading pattern accepts such a line. Its ordinal then goes backwards, the parser takes that as a numbering restart, and everything after it folds into one unlabelled annex node. §31's rejoin of wrapped cross-references only covers lines broken after "tại / theo / của / khoản N", not after "Điều 26,". OCR'd text doesn't wrap these lists, which is why 12/12 parsed the same documents correctly.

Scanning all 175 `full` documents for such lines finds **13 congbao documents that lose Điều**, including 4 never `full` before: 102/2020/NĐ-CP (7 Điều stored), 221/2026/NĐ-CP (45 stored, about 86 heading lines), 103/2017/NĐ-CP (26, about 53) and 01/2012/UBTVQH13 (20, about 36). Stage C ran on these wrong trees. The text was extracted intact, so it is a parser fix plus a rebuild of 13 documents, with no re-scrape needed.

---

## 6. Stage C and Stage D1

**Corpus references** (`GET /reference-healing/dangling` buckets):

| Bucket | 12/12 | Now |
| --- | --- | --- |
| Total | 1,774 | **4,027** |
| Resolved | 529 (29.8%) | 823 (20.4%), of which 54 point at their own document |
| `document` (citation known, target not in corpus) | 587 (33.1%) | 1,374 (34.1%) |
| `title_only` (no citation; D1 can't heal) | 658 (37.1%) | **1,830 (45.4%)** |
| `node` (upper bound, D2 input) | 425 | 771 |

Median 14 references per `full` document, no `full` document with 0 (12/12: median 14, none with 0). Only 52 of the 4,027 references resolve to a target node.

**The same documents, OCR text vs congbao text.** For 64 citations that were `full` in both runs and whose 12/12 references were still in the pre-run backup, with the same model:
- references fell from 1,372 to 1,204 (−12%); over all 84, 29 documents went up, 38 down and 17 stayed the same;
- references to the document itself fell from 124 to 22, while those to another document fell only from 258 to 210.

So the drop is mostly self-references ("… của Nghị định này"), which carry no graph value. Overall it is within the run-to-run spread the 12/12 report measured for Stage C (an additive re-run added +51% rows; a clean re-pass gave 175 against 179). It doesn't show that congbao text extracts worse.

**The `title_only` share rose from 37% to 45%**, which leaves more references outside D1's reach. Not investigated. Candidates are the different text source and the larger share of Nghị định, whose "Căn cứ" and amendment clauses often cite by title only.

**Most-referenced missing targets:** 15/2020/NĐ-CP (41), 135/2025/QH15 (37), 45/2012/NĐ-CP (33), 67/2013/NĐ-CP (33), 49/2018/NĐ-CP (21), 63/2025/QH15 (21).

**D1:**
- the end-of-batch heals resolved 19 references during the run (12 after chunk 2, 7 after chunk 4);
- the final `PATCH /reference-healing/document-level` resolved 0 of 1,374, and so did the passes after the §34 follow-up and after deploying §35;
- no dangling citation is a spelling variant of a stored one (checked with §35's matching).

---

## 7. Speed

About 305 minutes of processing for 200 citations, **~1.5 min per citation** against ~2.2 on 12/12. Stage B now handles only 21 documents (3 OCR'd), so most of the time is congbao discovery and download, Stage C, and the ~30 s vbpl.vn timeout every citation still pays first: about 100 of the 305 minutes.

---

## 8. Defects found by this run

| § | Defect | Status |
| --- | --- | --- |
| [§33](../monitoring/law-index-flagged-documents.md) | QueueEvents connection dies silently; the handoff waited for the full timeout | Fixed mid-run (polling fallback); about 8 more drops all caught; why the connection dies is still undiagnosed |
| [§34](../monitoring/law-index-flagged-documents.md) | JS's ASCII-only `\b` let "PHẦN VĂN BẢN …" and prose like "phần mềm …" read as Phần headings: 6 QĐ-TTg rejected at Gate 3, 38 stored trees wrong. 105/2023/QH15's scanned congbao PDF was rejected at Gate 3 without trying vanban | Fixed and applied |
| [§35](../monitoring/law-index-flagged-documents.md) | Exact-match citation lookups missed "4/2023" vs "04/2023" and `PL-` vs bare UBTVQH | Fixed; no stored data changed |
| [§36](../monitoring/law-index-flagged-documents.md) | Wrapped "Điều N, Điều M …" lists in congbao text read as headings; 13 documents lose Điều | **Open** |

**Also open, not yet logged as defects:**

- congbao didn't resolve 6 citations from 2018–2025 that it should carry: 69/2018/QH14, 115/2020/QH14, 09/2020/QĐ-TTg, 22/2020/QĐ-TTg, 178/2025/QH15, 66.7/2025/NQ-CP. The first three were OCR'd from vanban; the last three are `metadata_only` from seal rejections. 66.7 has a dot in its number. The others aren't investigated.
- In 4 of the 166 congbao documents, the attached Quy chế/Quy định is dropped. congbao's PDF puts the annex's letterhead and Quốc hiệu on one line, so the parser never re-opens after the signature (§34 "Related, not fixed").

---

## 9. Recommendations

1. **Fix §36 next, then rebuild the 13 documents.** It is the only defect that still corrupts stored trees, and it hits congbao, now the main source. The text is already stored, so this is a parser change plus `POST /sync/nodes/rebuild` (or `POST /sync/text/renormalize`). Add the merged-letterhead annex case (4 documents) to the same pass.
2. **Then make this sample the regression baseline.** 175 `full` documents from a reproducible empty-database run, with per-citation outcomes. Any parser change can be checked by re-parsing the stored texts and diffing trees, as done for §34 and §36. Keep the Điều-count comparison against an independent text source (OCR) as a standard check.
3. **Look into the 6 congbao misses (§8)** before the next backfill. Each one costs an OCR pass, or a `metadata_only` outcome.
4. **Find out why `title_only` grew to 45%** before building Stage D2. Those references are outside both D1 and D2 as designed.
5. **Diagnose §33's dying QueueEvents connection.** The fallback hides it, but every drop still costs one poll interval.
6. **Stop paying the vbpl.vn timeout while it is blocked:** about a third of this run's processing time went to a source that returned 403 every time. A short circuit-breaker or a config switch would do. vbpl.vn has still never been validated end to end.

---

## Related files

- [`2026-12-12-stage-abcd-reload-evaluation.md`](2026-12-12-stage-abcd-reload-evaluation.md): the run compared against
- [`2026-12-12-congbao-source-measurement.md`](2026-12-12-congbao-source-measurement.md): the 50-citation congbao measurement
- [`../monitoring/law-index-flagged-documents.md`](../monitoring/law-index-flagged-documents.md): §30–§36
- [`../monitoring/stage-abc-eval-candidates-200.md`](../monitoring/stage-abc-eval-candidates-200.md): the sample
- `test-data/db-backups/test-legal-agent-2026-12-14-before-200-congbao.dump`: the database before this run (the 12/12 corpus plus the 50-citation measurement's changes)
- `test-data/log/stage-a-events.jsonl`: per-citation gate, fallback and rejection events
