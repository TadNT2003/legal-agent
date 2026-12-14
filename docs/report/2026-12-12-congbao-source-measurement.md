# Report: congbao.chinhphu.vn source measurement — 50 citations re-synced after the discovery fix

**Report time: 2026-12-12, 10:30 UTC. Runs: 2026-12-12, 05:29–06:04 UTC (10 citations) and 08:16–09:50 UTC (50 citations), plus re-syncs after the §32 fixes at 09:59–10:10 UTC.**

> **Vietnamese version:** [2026-12-12-congbao-source-measurement.vi.md](2026-12-12-congbao-source-measurement.vi.md). This English version is authoritative — prefer it on any discrepancy.

The [reload evaluation](2026-12-12-stage-abcd-reload-evaluation.md) found that congbao.chinhphu.vn, the cascade's second source, resolved **none** of the 200 citations, so every document went to vanban.chinhphu.vn and, from there, through Stage B OCR ([flagged-documents §30](../monitoring/law-index-flagged-documents.md)). This report measures what the congbao leg contributes once it works. It covers:

- the congbao fixes and the text-normalization work done on the way (§2);
- a 50-citation re-sync on the test stack, compared with the same citations' vanban-only state (§3–§5);
- three new defects the run surfaced, all fixed (§6);
- what is still open (§7).

---

## 1. Quick overview

| Area | Result | Conclusion |
| --- | --- | --- |
| Source mix (50 citations) | **41 from congbao** (38 PDF, 3 DOCX), 7 from vanban, 2 found nowhere | ✅ congbao is now the main source |
| Full text | **42/50**, up from **20/50** on vanban only | ✅ +22 documents with text |
| `metadata_only` | 6, down from 26 | ✅ 5 of 6 predate congbao's archive |
| Node trees (20 documents full in both states) | 16 identical node counts, 19 identical Điều counts | ✅ congbao text yields the same structure as OCR |
| Speed | ~1.9 min per citation, vs ~2.2 min on the OCR path | ✅ faster, with no OCR queue |
| Stage D1 | 166/166 inbound references re-linked | ✅ |
| New defects | 3 (NUL in PDF text, auto-numbered DOCX, unclosed quote) | ✅ fixed ([§32](../monitoring/law-index-flagged-documents.md)), affected documents re-synced |
| Stage C | Ran on a different model than the baseline | ⚠️ reference counts are not comparable (§5) |

---

## 2. Code under test

Branch `feat/stage-d-reference-healing`, on top of the reload evaluation's code:

| Commit | Change |
| - | - |
| `01e5cd7`, `646d6b9` | congbao discovery and text extraction fixed ([§30](../monitoring/law-index-flagged-documents.md)): new listing layout, per-(year, number) binary search, download links scoped to the document's own block, 2010–2011 running headers |
| `61cf1eb` | parser rejoins hard-wrapped "…tại / Điều N …" cross-references ([§31](../monitoring/law-index-flagged-documents.md)); Stage C locator ordinals coerced to strings |
| `bc2c2c3` | the parser's text preprocessing moved to `text-normalization/legal-text-normalizer.ts` (no behaviour change: identical trees on all 94 then-full documents) |
| `eecbfab` | `congbao-pdf` normalization profile: strips the running header and reflows printed line-wraps |
| `00ae91b` | congbao PDFs keep their extracted text as `raw_source.originalText`; `POST /sync/text/renormalize` re-applies the current rules without re-scraping |
| `ccd96c5` | the three §32 fixes from this run (§6) |

Environment: the `test-legal-agent` stack (server on port 3001). Stage C used the self-hosted `qwen4-35b-a3b-compact` model; the baseline documents were extracted with the earlier Bifrost model (`SDS-AI/softdream`). **Correction (2026-12-14):** the four documents re-synced or rebuilt after the §32 fixes (139/2018/NĐ-CP, 42/2026/NĐ-CP, 14/2022/NĐ-CP, 14/2026/NĐ-CP) ran Stage C on `SDS-AI/softdream`, not on the local model. The server container recreated to deploy those fixes picked up the root `.env`, which had been switched back to Bifrost during chunk A. Stage B (needed only for vanban fallbacks) still used `SDS-AI/softdream`. vbpl.vn stayed WAF-blocked, so every citation first spent ~30 s waiting for its timeout.

---

## 3. Execution

**A 10-citation trial (05:29–06:04 UTC)** came first, picked from citations congbao's discovery was known to resolve. All 10 synced from congbao (7 PDF, 3 DOCX), all `full`, and D1 healed 23 references. It exposed the §31 parser defect: 5 of the 7 PDF documents had lost Điều to wrapped cross-references. That defect and the PDF reflow were fixed before the 50-citation run.

**The 50-citation sample** ([`cb50.json`](#related-files)) is evenly spaced over the 200-citation reload sample, excluding the 10 trial citations:

- types: 29 NĐ-CP, 9 QĐ-TTg, 9 QH, 1 UBTVQH, 1 PL-UBTVQH, 1 NQ-CP;
- years: 32 from 2018 on, 11 from 2011–2017, 7 before 2011.

Before the run, 46 of the 50 were already in the database, all from vanban.chinhphu.vn (20 `full`, 26 `metadata_only`); 4 had never been found. congbao's repository never overwrites a document stored from another source, so the 46 were deleted first. Their 166 inbound references from other documents were first turned back into document-level dangling rows (`target_document_id` cleared, `target_citation` set) so that D1 could re-link them; 22 of them had pointed at a specific node and come back as document-level only (a D2 job).

| Chunk | Citations | Time (UTC) | Synced | Skipped | Not found | D1 healed | Errors |
| - | - | - | - | - | - | - | - |
| A | 0–19 | 08:16–08:54 | 20 | 0 | 0 | 74 | 0 |
| B | 20–49 | 08:54–09:50 | 27 | 1 | 2 | 92 | 0 |
| **Total** | **50** | **94 min** | **47** | **1** | **2** | **166** | **0** |

After the §32 fixes were deployed, the two affected citations were re-synced (139/2018/NĐ-CP, 42/2026/NĐ-CP: 2/2 synced) and the two affected trees rebuilt (14/2022/NĐ-CP, 14/2026/NĐ-CP). The figures below are the state after that.

---

## 4. Results

### 4.1 Before and after

| | Before (vanban + OCR only) | After (with congbao) |
| - | - | - |
| In the database | 46 | 48 |
| `full` | 20 | **42** |
| `metadata_only` | 26 | **6** |
| Not found anywhere | 4 | 2 |

Of the 22 extra `full` documents, 20 were `metadata_only` before and 2 had never been found (68/2025/UBTVQH15, 79/2010/QĐ-TTg).

### 4.2 By source and year

| Issued | Citations | From congbao | `full` |
| - | - | - | - |
| 2018 and later | 32 | 29 | 30 |
| 2011–2017 | 11 | 11 | 11 |
| Before 2011 | 7 | 1 | 1 |

congbao resolved every citation from 2011–2017 and all but three from 2018 on. Before 2011 it found only 79/2010/QĐ-TTg: its archive starts around late 2010.

| Type | Citations | From congbao | `full` |
| - | - | - | - |
| NĐ-CP | 29 | 26 | 26 |
| QH (Luật) | 9 | 8 | 8 |
| QĐ-TTg | 9 | 6 | 7 |
| UBTVQH | 1 | 1 | 1 |
| PL-UBTVQH | 1 | 0 | 0 |
| NQ-CP | 1 | 0 | 0 |

### 4.3 What congbao did not resolve

| Citation | Outcome | Why |
| - | - | - |
| 81/2006/QH11 | vanban, `metadata_only` | before congbao's archive; vanban has only a `.doc` |
| 02/2002/PL-UBTVQH11 | vanban, `metadata_only` | before congbao's archive |
| 67/2010/NĐ-CP, 40/2010/NĐ-CP, 34/2010/NĐ-CP | vanban, `metadata_only` | before congbao's archive |
| 66.7/2025/NQ-CP | vanban, `metadata_only` | congbao miss; the vanban scan was rejected for a seal over page 8 |
| 22/2020/QĐ-TTg | vanban, `full` (OCR) | congbao miss |
| 16/2021/QĐ-TTg | not found | congbao has nos. 15 and 17 of 2021 but not 16; vanban has nothing either |
| 08/2010/QĐ-TTg | not found | before congbao's archive; vanban has nothing |

The two 2020s misses (66.7/2025/NQ-CP, 22/2020/QĐ-TTg) have not been checked by hand: they may be genuinely absent from congbao, or discovery may miss them (66.7's dotted number is unusual).

### 4.4 Node trees

20 documents were `full` both before (OCR text) and after (congbao text):

- **16** have identical node counts and **19** identical Điều counts.
- 119/2013/NĐ-CP (558 → 557 nodes), 92/2018/NĐ-CP (144 → 135) and 96/2018/NĐ-CP (200 → 195) differ by a few Khoản/Điểm nodes with the same Điều. Which tree is right has not been checked.
- 14/2022/NĐ-CP went from 5 to 6 Điều. Both texts carry the same unclosed quote (§6c); the OCR tree lost one Điều to it and the congbao tree, before the fix, lost five.

### 4.5 Speed

The 50 citations took 94 minutes, ~1.9 min each, including ~30 s per citation waiting for vbpl.vn to time out. The reload evaluation's OCR path averaged ~2.2 min (7 h 20 min for 200). The gap is probably smaller than it looks because that average includes many `.doc`/seal rejections that end early; a congbao document also skips the Stage B queue entirely, so its time no longer depends on page count.

### 4.6 Stage D1

The two chunks healed 74 + 92 = **166** references, exactly the 166 inbound rows turned dangling before the run. The re-synced citations in §3 healed none (nothing was waiting on them).

---

## 5. Stage C under a different model

The 20 documents `full` in both states had 396 references before and **733** after:

| | Before | After |
| - | - | - |
| Total | 396 | 733 |
| Resolved | 158 | 170 |
| Title-only | 123 | 404 |

The increase is almost entirely title-only rows. This is a model effect, not a text effect: the trial run already showed that `qwen4-35b-a3b-compact` produces far more title-only rows (63% vs 37%) and labels many self-references and plain sentences as `implements`. Combined with run-to-run variance (+51% on an identical re-run, [§28](../monitoring/law-index-flagged-documents.md)), **the reference counts in this report say nothing about congbao vs OCR text**. A fair comparison needs both texts through the same model.

Stage C warnings for the 50-citation run could not be counted: the server container was recreated to deploy the §32 fixes, which discarded its Docker log. On the re-syncs after the fixes: 1 parse error (retried successfully), 1 malformed candidate dropped, 0 units lost, 0 persist failures.

---

## 6. New defects found by the run ([§32](../monitoring/law-index-flagged-documents.md))

| | Document | Symptom | Fix |
| - | - | - | - |
| a | 139/2018/NĐ-CP | A NUL character in the PDF text layer; Postgres rejected the `jsonb` insert, the cascade fell through to vanban, OCR rejected a seal → `metadata_only` | NUL stripped from congbao text before storing |
| b | 42/2026/NĐ-CP | The DOCX numbers its Điều with Word auto-numbering, which `mammoth` drops; the text parsed to 0 Điều and Gate 3 rejected the document, so nothing was stored | When a trial parse of the DOCX text finds no Điều and a PDF exists, the PDF is used |
| c | 14/2022/NĐ-CP | The published PDF never closes a quoted amendment (Điều 120 of the amended decree), so quote suppression swallowed Điều 2–6 | An open quote ends at the citing document's next Điều heading (last + 1, after a sentence end) |

Fix (b) checks with Gate 3's own Điều count rather than looking for "Điều 1.", because 42/2026's annexes contain template decisions with their own Điều 1–4. All 6 DOCX documents on the test stack still pass it.

Fix (c) was checked with a tree diff over 148 texts (the test stack's 114 `full` documents plus 34 live congbao texts): exactly 2 trees changed, both to the correct count. 14/2022/NĐ-CP went from 1 to 6 Điều, and 14/2026/NĐ-CP from 128 to 139 (its Điều 103–113 had been swallowed the same way).

After re-sync: 139/2018 is `full` from congbao PDF (29 Điều), 42/2026 is `full` from the PDF (16 Điều, after a logged "DOCX text parses to 0 Điều" fallback), 14/2022 has 6 Điều and 14/2026 has 139.

---

## 7. Open items

1. **The two 2020s congbao misses** (66.7/2025/NQ-CP, 22/2020/QĐ-TTg): check by hand whether congbao has them.
2. **Three small node-count differences** against the OCR trees (§4.4): find which tree is right.
3. **Stage C model comparison:** run one set of documents through both models on the same text before drawing any conclusion about the local model's precision.
4. **`POST /sync/nodes/rebuild` on large documents** is cut off after 300 s by Node's default request timeout. The server finishes the work, but the caller gets no response.
5. **The full 200-citation sample** has not been re-run with congbao working. This 50-citation sample covers a quarter of it.
6. **211/2025/QH15**'s PDF text has its lines out of order, so it still parses wrongly ([§31](../monitoring/law-index-flagged-documents.md)).

---

## Appendix: per-citation results

Node figures are `nodes / Điều / references`.

| # | Citation | Year | Before (vanban) | After |
| - | - | - | - | - |
| 1 | 40/2019/QH14 | 2019 | full, 335 / 41 / 29 | congbao pdf — full, 335 / 41 / 58 |
| 2 | 56/2017/QH14 | 2017 | full, 36 / 4 / 12 | congbao pdf — full, 36 / 4 / 12 |
| 3 | 22/2012/QH13 | 2012 | metadata_only | congbao pdf — full, 373 / 66 / 51 |
| 4 | 94/2015/QH13 | 2015 | full, 452 / 73 / 26 | congbao pdf — full, 452 / 73 / 78 |
| 5 | 82/2025/QH15 | 2025 | full, 44 / 2 / 24 | congbao pdf — full, 44 / 2 / 36 |
| 6 | 81/2006/QH11 | 2006 | metadata_only | vanban — metadata_only |
| 7 | 65/2020/QH14 | 2020 | full, 38 / 2 / 36 | congbao pdf — full, 38 / 2 / 29 |
| 8 | 192/2025/QH15 | 2025 | metadata_only | congbao pdf — full, 8 / 3 / 11 |
| 9 | 14/2012/QH13 | 2012 | metadata_only | congbao pdf — full, 195 / 41 / 19 |
| 10 | 68/2025/UBTVQH15 | 2025 | not found | congbao pdf — full, 4 / 3 / 8 |
| 11 | 02/2002/PL-UBTVQH11 | 2002 | metadata_only | vanban — metadata_only |
| 12 | 54/2017/NĐ-CP | 2017 | metadata_only | congbao pdf — full, 401 / 42 / 98 |
| 13 | 67/2010/NĐ-CP | 2010 | metadata_only | vanban — metadata_only |
| 14 | 37/2025/NĐ-CP | 2025 | full, 132 / 6 / 5 | congbao pdf — full, 132 / 6 / 9 |
| 15 | 40/2010/NĐ-CP | 2010 | metadata_only | vanban — metadata_only |
| 16 | 258/2025/NĐ-CP | 2025 | metadata_only | congbao pdf — full, 256 / 28 / 64 |
| 17 | 34/2010/NĐ-CP | 2010 | metadata_only | vanban — metadata_only |
| 18 | 123/2016/NĐ-CP | 2016 | full, 185 / 32 / 6 | congbao pdf — full, 185 / 32 / 45 |
| 19 | 60/2025/NĐ-CP | 2025 | metadata_only | congbao pdf — full, 24 / 3 / 20 |
| 20 | 39/2018/NĐ-CP | 2018 | metadata_only | congbao pdf — full, 77 / 17 / 18 |
| 21 | 01/2019/NĐ-CP | 2019 | metadata_only | congbao pdf — full, 159 / 21 / 50 |
| 22 | 119/2013/NĐ-CP | 2013 | full, 558 / 46 / 29 | congbao pdf — full, 557 / 46 / 70 |
| 23 | 42/2026/NĐ-CP | 2026 | metadata_only | congbao pdf — full, 153 / 16 / 51 |
| 24 | 102/2017/NĐ-CP | 2017 | full, 419 / 70 / 37 | congbao pdf — full, 419 / 70 / 61 |
| 25 | 66.7/2025/NQ-CP | 2025 | metadata_only | vanban — metadata_only |
| 26 | 92/2018/NĐ-CP | 2018 | full, 144 / 25 / 29 | congbao pdf — full, 135 / 25 / 37 |
| 27 | 152/2026/NĐ-CP | 2026 | metadata_only | congbao docx — full, 242 / 30 / 68 |
| 28 | 15/2018/NĐ-CP | 2018 | metadata_only | congbao pdf — full, 155 / 18 / 34 |
| 29 | 52/2015/NĐ-CP | 2015 | full, 152 / 28 / 7 | congbao pdf — full, 152 / 28 / 39 |
| 30 | 42/2018/NĐ-CP | 2018 | full, 11 / 2 / 8 | congbao pdf — full, 11 / 2 / 12 |
| 31 | 96/2018/NĐ-CP | 2018 | full, 200 / 22 / 32 | congbao pdf — full, 195 / 22 / 48 |
| 32 | 61/2022/NĐ-CP | 2022 | full, 59 / 5 / 6 | congbao pdf — full, 59 / 5 / 17 |
| 33 | 212/2025/NĐ-CP | 2025 | metadata_only | congbao pdf — full, 198 / 24 / 72 |
| 34 | 14/2022/NĐ-CP | 2022 | full, 148 / 5 / 47 | congbao pdf — full, 198 / 6 / 81 |
| 35 | 78/2026/NĐ-CP | 2026 | metadata_only | congbao docx — full, 59 / 6 / 29 |
| 36 | 115/2016/NĐ-CP | 2016 | full, 38 / 4 / 19 | congbao pdf — full, 38 / 4 / 17 |
| 37 | 11/2020/NĐ-CP | 2020 | metadata_only | congbao pdf — full, 242 / 11 / 31 |
| 38 | 175/2025/NĐ-CP | 2025 | metadata_only | congbao pdf — full, 24 / 2 / 29 |
| 39 | 139/2018/NĐ-CP | 2018 | metadata_only | congbao pdf — full, 192 / 29 / 12 |
| 40 | 25/2025/NĐ-CP | 2025 | full, 156 / 5 / 5 | congbao pdf — full, 156 / 5 / 9 |
| 41 | 129/2020/NĐ-CP | 2020 | full, 230 / 36 / 24 | congbao pdf — full, 230 / 36 / 59 |
| 42 | 16/2021/QĐ-TTg | 2021 | not found | not found |
| 43 | 32/2012/QĐ-TTg | 2012 | metadata_only | congbao pdf — full, 65 / 4 / 8 |
| 44 | 04/2025/QĐ-TTg | 2025 | full, 23 / 8 / 9 | congbao pdf — full, 23 / 8 / 9 |
| 45 | 22/2020/QĐ-TTg | 2020 | metadata_only | vanban — full, 20 / 6 / 14 |
| 46 | 52/2025/QĐ-TTg | 2025 | metadata_only | congbao docx — full, 105 / 23 / 32 |
| 47 | 79/2010/QĐ-TTg | 2010 | not found | congbao pdf — full, 4 / 3 / 4 |
| 48 | 08/2010/QĐ-TTg | 2010 | not found | not found |
| 49 | 38/2018/QĐ-TTg | 2018 | full, 4 / 3 / 6 | congbao pdf — full, 4 / 3 / 7 |
| 50 | 11/2025/QĐ-TTg | 2025 | metadata_only | congbao pdf — full, 4 / 3 / 9 |

---

## Related files

- Sample and snapshots (scratch, not committed): `cb50.json` (the 50 citations), `cb50-before.json` (per-document state before the run), `cb50-final.txt` (state after).
- [`law-index-flagged-documents.md`](../monitoring/law-index-flagged-documents.md) §30–§32 and its CSV.
- [`2026-12-12-stage-abcd-reload-evaluation.md`](2026-12-12-stage-abcd-reload-evaluation.md): the baseline these documents came from.
- Code: `server/src/crawl/congbao-*.ts`, `server/src/crawl/document-node.parser.ts`, `server/src/text-normalization/legal-text-normalizer.ts`, `server/src/sync/sync.service.ts` (`renormalizeText`).
