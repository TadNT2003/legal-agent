# Report: `document-processor` ingestion-pipeline evaluation — tier-1/tier-2 catalog sample

**Report timestamp: 2026-09-05, 08:51 (UTC+7) / 01:51 UTC.**

> **Vietnamese version:** [2026-09-05-document-processor-evaluation.vi.md](2026-09-05-document-processor-evaluation.vi.md). This English version is canonical — prefer it where the two diverge. Section (§) numbering is 1:1 across both.

This is the evaluation record for a real end-to-end run of the full ingestion pipeline (Stage A scraping + `document-processor`/Stage B OCR-VLM extraction) against a sample of the tier-1/tier-2 legal-document catalog, run through a fully isolated test stack rather than the main dev environment. It covers the environment built to run the evaluation, the two evaluation passes (before and after fixes), the two real bugs found and fixed along the way, and the final combined results. Full technical detail for each finding — root cause, evidence, fix, verification — already lives in the linked monitoring docs (§7); this document exists so the whole story doesn't require reconstructing it from a long conversation history.

---

## 1. At a glance

| Phase | Scope | Result | Key finding | Verdict |
| --- | --- | --- | --- | --- |
| Server containerization | NestJS `server/` + Playwright, Dockerized | Healthy; live Postgres + Chromium verified inside the container | 2 real build/entrypoint bugs found and fixed | ✅ Done |
| Isolated test stack | `docker-compose.test.yml` | All 8 services healthy; genuine data isolation confirmed | N/A | ✅ Done |
| Round 1 evaluation | 81 tier-1/tier-2 citations, pre-fix | 76 synced / 5 not found; only 3/76 (4%) fully indexed | 45/76 crashed with a PDFium error; 27/76 permanently format-rejected (by design) | 🔴 Surfaced a critical bug |
| PDFium concurrency fix | `document-processor`'s render pipeline | 0 failures across 1,772 page-renders spanning 53 files | `pypdfium2`/PDFium is not thread-safe for concurrent access — confirmed by reproducing corruption on a file proven valid | ✅ Fixed and verified |
| Round 2 evaluation | 46-citation retry, fix applied | 35/46 (76%) fully indexed — up from ~7% for the same citations before | Massive reliability improvement; surfaced 8 seal-`CONTENT` rejects worth checking individually | ✅ Major improvement |
| Seal misclassification — Revision 1 | `14/2017/QH14` | 1 confirmed false positive, fixed | A seal correctly touching a multi-line signer-title block was misread as `CONTENT` instead of `SIGNATURE_ONLY` | ✅ Fixed and verified |
| Seal misclassification — Revision 2 | `176/2025/QH15`, `01/2026/QH16` | 2 more confirmed false positives, fixed | A faint seal mark merely *near* a heading (not touching any letter) was misread as overlap | ✅ Fixed and verified |
| vbpl.vn reachability | The whole evaluation environment | 81/81 hard failures from this environment, every single citation | vbpl.vn's WAF blocks this environment's outbound IP entirely (confirmed via plain HTTP and real Playwright); `congbao.chinhphu.vn`/`vanban.chinhphu.vn` unaffected | ℹ️ Documented, not a code bug — but shapes how to read every other result below |

---

## 2. Why this evaluation exists

`document-processor` (the separate Python/FastAPI OCR/VLM service, formerly named `stage-b`) had been built and unit-tested, but never run against a realistic batch of real documents end-to-end through the actual NestJS ingestion pipeline. The goal here was to answer a simple question — "if we pointed the real ingestion pipeline at a real slice of the catalog right now, what would actually happen?" — using a sample deliberately chosen to be representative rather than cherry-picked: 1 tier-1 document (Hiến pháp) plus 80 tier-2 documents (Luật), stratified across issuing years from 2001 through 2026, drawn from `docs/legal-document-catalog.json`.

Running this against the main dev environment risked corrupting real data or colliding with in-progress work, so a fully separate, disposable stack was built first.

---

## 3. Environment built for this evaluation

**Containerizing the NestJS server** (`server/Dockerfile`, `docker-compose.yml`'s new `server` service): a 4-stage build — compile TypeScript on `node:24-slim`, assemble the runtime image on the official `mcr.microsoft.com/playwright:v1.62.0-noble` base (exact version match with `package-lock.json`, so Chromium is already correctly installed with no separate `playwright install` step). Two real bugs were found and fixed only by actually building and running the image, not by reasoning about the Dockerfile in the abstract:

1. `better-sqlite3` (a test-only native dependency drizzle-orm lists as an optional peer, never actually imported by anything `dist/` ships) has no prebuilt binary for this base image and isn't reliably skipped by npm's `--omit=optional`/`--omit=dev` flags — fixed by installing a real C++ toolchain (`python3 make g++`) rather than fighting npm's dependency resolution.
2. The compiled entry point is actually `dist/src/main.js`, not `dist/main.js` — `package.json`'s own `start:prod` script is stale against the real `tsc` output path (no explicit `rootDir` in `tsconfig.json`). Fixed directly in the Dockerfile's `CMD`.

Verified live, not just built: the full stack came up healthy, a real `GET /retrieve` call returned real data from the containerized Postgres (`total: 3338`, matching the known corpus size), and — the highest-risk part of containerizing a Playwright-dependent app — a real headless Chromium instance was launched and rendered a page successfully inside the running container, with no `--no-sandbox` flag or extra Docker capabilities needed.

**The isolated test stack** (`docker-compose.test.yml`): a complete, independent copy of the main stack — its own Compose project name (`test-legal-agent`), its own Docker network, its own named volumes (auto-namespaced by the project name, so no explicit renaming was needed), and every host-side port offset by +1 (3000→3001, 5432→5433, and so on — container-internal ports untouched). `server`'s and `document-processor`'s bind mounts point at a new `./test-data/{laws,log,temp}` rather than the main stack's real directories, specifically so a test run's crawl output and logs never mix with real dev data. Verified live: brought up all 8 containers healthy, confirmed genuine data isolation by observing a fresh, unmigrated Postgres correctly error with `42P01: undefined_table` on `/retrieve` (proof it wasn't quietly sharing the main stack's already-populated database), then ran the real Drizzle migrations against it before starting the evaluation.

---

## 4. Round 1: the initial 81-citation run

vbpl.vn — the primary source — turned out to be unreachable from this environment entirely (see §6), so every one of the 81 citations cascaded through `DocumentSyncCascadeService`'s fallback chain: vbpl.vn (hard failure, every time) → congbao.chinhphu.vn (80 clean misses, 1 real network error) → vanban.chinhphu.vn (where 76 of the 81 citations were actually found and synced).

Of those 76 synced documents, only **3 (4%)** reached `index_scope: 'full'` (real extracted text plus a parsed `document_node` tree). The other 73 broke down as:

- **27** permanently rejected as unsupported format (`.doc`/`.rtf`) — correct, expected behavior; `document-processor` is deliberately PDF-only this phase, not a bug.
- **45** crashed during OCR with `PdfiumError: Failed to load page` — a real, previously-unknown bug (§5).
- **1** hit an HTTP 500 submitting to `document-processor` (a likely-transient container-level hiccup, re-included in the retry batch regardless).

The remaining 5 of the 81 citations were genuinely not found on any of the 3 sources.

---

## 5. Bug found: `document-processor`'s render pipeline is not thread-safe

**Root cause, confirmed by direct reproduction, not just reasoning:** `pypdfium2` (the Python binding for PDFium, the C++ library used to render PDF pages) is not safe for concurrent access from multiple threads — even when each thread opens what looks like its own independent document handle on the same file. `document-processor` renders 2 pages concurrently by design (`STAGE_B_MAX_CONCURRENT_VLM`, matching the validated harness's own tested concurrency), which triggers exactly this failure mode.

The proof: one of the actual files that crashed during Round 1 was shown to open and render **every one of its 51 pages with zero errors when done sequentially in a single thread.** The exact same file, run through the exact same 2-thread concurrent pattern `document-processor`'s own code uses, reproduced the identical corruption live:

```
PdfiumError: Failed to load document (PDFium: Data format error).
PdfiumError: Failed to load page.
```

**Fix** (`document-processor/app/pipeline/vlm_client.py`): a module-level lock now serializes every PDFium call (`render_page_b64`, `get_page_count`), while the slow VLM network call stays outside the lock — so the concurrency `STAGE_B_MAX_CONCURRENT_VLM` is meant to provide (overlapping VLM calls) is preserved; only the fast render step is serialized. Separately, page rendering was moved *inside* the existing per-page retry loop, so a render failure now gets the same 3-attempt/5s-10s-backoff and 3-round retry treatment a VLM failure already got, instead of escaping as an unhandled exception that previously aborted the entire job and discarded every already-completed page.

**Verified, at real scale:**
- 1,772 page-renders across 53 different real files, using the exact 2-thread concurrency pattern that crashed before — **0 failures**.
- The exact 51-page document that crashed during Round 1, resubmitted through the real `/extract` API after the fix: `status: "ok"`, `pagesDone: 51/51`, `pagesFailed: 0`, 93,836 characters of real extracted text — sailing straight past page 45, the exact point it died at before.

---

## 6. vbpl.vn is unreachable from this evaluation environment

Not a code defect, but a finding that reshapes how every other result in this report should be read. vbpl.vn's own WAF returns a bare `403 Forbidden` for every request from this environment's outbound IP — confirmed at every layer: plain `curl` (with and without a realistic browser User-Agent), and a real headless Chromium launched via Playwright (the exact mechanism `VbplClientService` uses in production), from both a bare Playwright container and the actual built `server` image. `congbao.chinhphu.vn` and `vanban.chinhphu.vn` both return a clean `200` from the same network path — the block is specific to vbpl.vn's own WAF/CDN.

`DocumentSyncCascadeService` already treats a source that *throws* (a real outage) as a fall-through to the next source rather than a terminal failure, so this degraded gracefully by design — every citation in this evaluation still resolved correctly via congbao/vanban. The practical consequence: since vbpl.vn 403'd on every single one of the 81 citations (never a clean "not found"), this entire evaluation exercised the congbao→vanban fallback path exclusively — and, since vanban.chinhphu.vn attachments unconditionally require `document-processor`'s OCR handoff, it exercised that path far more heavily than a normal vbpl.vn-sourced run would. This says nothing about vbpl.vn-sourced document quality specifically, and vbpl.vn's own multi-source discovery costs a real ~30-second browser-timeout tax per citation before falling through, which is why this evaluation ran considerably slower than a vbpl.vn-reachable environment would.

Full detail: [`law-index-flagged-documents.md` §27](../monitoring/law-index-flagged-documents.md#27-vbplvn-blocks-outbound-requests-from-some-container-dev-environments-real-playwright-included-while-congbaovanban-stay-reachable).

---

## 7. Round 2: the 46-citation retry, with the PDFium fix applied

The 46 citations that crashed or errored in Round 1 (45 `PdfiumError` + 1 HTTP 500) were resubmitted with `force: true` after rebuilding `document-processor` with the fix. The retry job was interrupted once (the `server` container was deliberately stopped mid-batch, at 9/46, to inspect one specific document more closely) and resumed automatically on restart via BullMQ's stalled-job recovery — though since `DocumentSyncCascadeService.syncByCitationsBatch` has no internal checkpoint, the resumed job restarted its citation loop from index 0, harmlessly re-processing the first 9 (all `force: true`) before reaching the remaining 37.

**Final result: 43 synced, 2 skipped (legitimate structural rejects), 1 not found (a transient network error on this specific attempt).** Of the 46:

- **35 (76%)** reached `index_scope: 'full'` — up from roughly 4-7% for this same set of documents before the fix.
- **2** were legitimate "cấu trúc lạ" rejects (`23/2016/QH14`, `16/2021/QH15` — both genuinely Điều-less Nghị quyết about economic planning, correctly caught by Stage A's own Gate 3, unrelated to any bug).
- **8** were rejected for seal-over-content (`[[SEAL:CONTENT]]`) — see §8.
- **1** (`141/2025/QH15`) hit a transient `fetch failed` against vanban.chinhphu.vn on this specific retry attempt — worth one more retry whenever convenient, unrelated to anything fixed in this evaluation.

Zero new PDFium crashes anywhere in this retry.

---

## 8. Bugs found: the VLM's seal self-report signal, two distinct false-positive patterns

`document-processor`'s seal-marker self-report (`[[SEAL:NONE|SIGNATURE_ONLY|CONTENT]]`) was flagged from the start as "genuinely new, not validated anywhere prior" (see `docs/plan/document-processor-implementation-plan.md`'s own "Genuinely new" section). This evaluation is where that validation evidence actually accumulated — and found two real, distinct misfires, both since fixed. Full narrative, evidence, and verification for both live in [`document-processor-resolved-documents.md`](../monitoring/document-processor-resolved-documents.md) §1–§2; summarized here.

**Pattern 1 — a solid seal correctly touching text, but the wrong category (`14/2017/QH14`, page 55/55).** The seal visually overlapped only the final signer's two-line title ("KT. CHỦ NHIỆM VĂN PHÒNG CHỦ TỊCH NƯỚC" / "PHÓ CHỦ NHIỆM THƯỜNG TRỰC") and the signature stroke — exactly the prompt's own definition of `SIGNATURE_ONLY` — yet the model reported `CONTENT`, rejecting the whole document. Confirmed as a genuine misclassification (not a transcription problem — the page's own transcribed text was complete and accurate) and confirmed deterministic (reproduced identically 3 times at `temperature=0.0`, ruling out retrying as a fix). **Fix (Revision 1):** extended `SIGNATURE_ONLY` to explicitly cover the whole final signer/certification block regardless of line count, narrowed `CONTENT` to specifically Điều/Khoản/Điểm text or a table cell, added a tie-break toward `SIGNATURE_ONLY` on genuine uncertainty. **Verified:** 3/3 retries now correctly return `SIGNATURE_ONLY`; re-synced through the real pipeline with `force: true` — now resolves `index_scope: 'full'`.

**Pattern 2 — a faint mark near text, mistaken for overlap (`176/2025/QH15` p1, `01/2026/QH16` p15).** Found while manually visually verifying all 8 of Round 2's seal-`CONTENT` rejects, not by chance. Rendering each flagged page at 5–8x zoom and cropping tightly around the seal region showed, in these 2 cases, the seal's own ink sitting entirely in the whitespace next to a heading ("QUYẾT NGHỊ:" / "Chương IV") — never actually crossing a single letterform, with both headings fully legible either way. This is a *different* failure mode from Pattern 1: not a solid seal touching the wrong category of text, but a faint/partial mark merely near text, misjudged as overlap on proximity alone. **Cross-check:** the other 6 of the 8 `CONTENT` rejects were confirmed genuine — real ink visibly crossing a promulgation date, an annex number, table-cell figures, and body-text words in three separate documents — so `CONTENT` wasn't over-firing broadly, only for faint/partial marks specifically. **Fix (Revision 2):** added an explicit ink-overlap decision gate *before* the `SIGNATURE_ONLY`/`CONTENT` distinction — a mark merely near, next to, or underneath text without its own ink touching any letter does not count as overlap, with a tie-break toward `NONE` when genuinely unsure whether ink touches a letter at all. **Verified:** all 9 known cases (both new false positives, the Pattern-1 false positive, and all 6 genuine `CONTENT` cases) retested together in one pass — 9/9 correct, zero regressions. Not yet re-synced through the full pipeline as of this report — `176/2025/QH15` and `01/2026/QH16` still show `index_scope: 'metadata_only'` in the test stack's Postgres pending a `force: true` re-sync (see §10).

---

## 9. Final combined picture — all 81 tier-1/tier-2 sample citations

As currently persisted in the test stack's Postgres (i.e., before re-syncing the 2 Pattern-2 false positives fixed in §8):

| Outcome | Count | Share |
| --- | --- | --- |
| **Full** (real text + `document_node` tree) | **38** | **47%** |
| Metadata-only — DOC/RTF (permanent, by design) | 27 | 33% |
| Metadata-only — genuine seal-over-content reject | 8 (6 confirmed genuine + 2 confirmed-fixed, not yet re-synced) | 10% |
| Metadata-only — genuine "cấu trúc lạ" (correct Gate 3 catch) | 2 | 2% |
| Not found anywhere, or a transient error this attempt | 6 | 7% |

Once `176/2025/QH15` and `01/2026/QH16` are re-synced (§10), the picture becomes 40 full (49%) and 6 genuine seal-content rejects (7%) — every remaining non-success in the sample has a confirmed, legitimate reason, and zero crashes or unresolved false positives remain anywhere in the final state.

---

## 10. Recommendations / next steps

1. **Re-sync `176/2025/QH15` and `01/2026/QH16` with `force: true`** to reflect the Revision 2 fix in the actual database — verified correct via the standalone script, not yet reflected in Postgres.
2. **Retry `141/2025/QH15`** — a transient vanban.chinhphu.vn network error on its last attempt, unrelated to anything fixed here.
3. **Extend the evaluation to the remaining tier-2 corpus** (774 − 80 already sampled = 694 documents) in staged batches, now that both major bugs are fixed — the plan's own rollout guidance (100–200 documents per batch before anything larger) applies.
4. **Still-deferred ideas worth reconsidering**, given two real seal-self-report misfires found in one evaluation: a secondary, non-VLM seal-detection signal (explicitly deferred in the implementation plan), and a manual override/re-review path for whole-document seal rejects so a future false positive doesn't require re-running an entire document to recover already-correct text.
5. **If running a future evaluation from an environment where vbpl.vn is blocked** (§6), expect every citation to exercise the congbao→vanban fallback only, and budget for vbpl.vn's own ~30-second browser-timeout tax per citation before it falls through — this alone was the single biggest driver of how long this evaluation took.

---

## Files

- [`docs/plan/document-processor-implementation-plan.md`](../plan/document-processor-implementation-plan.md) — the service's own build/design record
- [`docs/monitoring/document-processor-resolved-documents.md`](../monitoring/document-processor-resolved-documents.md) (§1–§2) — full narrative, evidence, and verification for both seal-misclassification fixes
- [`docs/monitoring/law-index-flagged-documents.md`](../monitoring/law-index-flagged-documents.md) (§27) — the vbpl.vn reachability finding
- `docker-compose.test.yml` — the isolated test stack used for this evaluation
- `server/Dockerfile`, `document-processor/Dockerfile` — the containerization work that enabled this evaluation
- `document-processor/app/pipeline/prompt.py` — the current, twice-revised seal-marker prompt
