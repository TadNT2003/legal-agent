# LLM text preprocessing before the `document_node` parser: sandbox report

Scope: the evaluation that `docs/proposal/llm-text-preprocessing.md` §6 asks for.
Can an LLM decide where the line breaks in congbao's PDF text really are (wrap vs.
real break, heading vs. a wrapped cross-reference), so that the parser builds better
trees than the current rules (`text-normalization/legal-text-normalizer.ts`, the
`congbao-pdf` profile)? Nothing in `server/` was changed. The scripts patch the
compiled normalizer and parser exports in memory (`lib.js`).

Date: 2026-12-15. Corpus: test stack after the 2026-12-14 re-run.

## Executive summary

**Recommendation: do not add LLM preprocessing as a pipeline step. Fix the two rule
bugs this sandbox found, and keep the LLM only as an optional repair step for the
~2% of documents whose rule-built tree fails a structural check.**

- **LLM decisions cannot be applied as-is.** With both prompt versions and the
  stronger of the two models we tried (softdream), applying the model's labels
  directly breaks real structure in some documents:
  - v3 on the full corpus drops real Điều headings in 5 documents and Chương/Mục
    headings in 13.
  - v2 joins 934 lines that start with "1."/"a)" onto the previous line, so 56
    documents lose khoản/điểm.
- **With two code-side checks, the LLM never makes the tree worse, but rarely
  makes it better.** The checks are:
  - *guard*: never join onto a "1."/"a)"/“Điều N" line.
  - *safe*: keep the rule tree when it is already clean and the LLM tree is not
    clean or has fewer Điều/Chương/Mục.

  With both checks, Điều continuity goes 157 → 158/159 and OCR agreement 72 → 73/76,
  with 0 heading regressions.

  The whole gain is two documents whose rule tree was already broken (56/2024/QH15
  fixed, 42/2026/NĐ-CP partly fixed), plus three documents where the LLM text avoids
  a rule bug.
- **The sandbox found two deterministic bugs in the current rules.** They explain most
  of the khoản/điểm differences, and both can be fixed without an LLM:
  1. *Fake khoản from money amounts.* After a PDF wrap at ";", a line that starts
     "100.000.000 đồng đối với …" matches `KHOAN_PATTERN` as Khoản 100 (the §12b guard
     only rejects a remainder made of digits alone). 3 documents have 33 fake khoản,
     and those adopt 88 real điểm as children: 03/2022/NĐ-CP 18, 99/2020/NĐ-CP 14,
     62/2025/NĐ-CP 1.
  2. *Tab inside a khoản line.* A line like "1. \tQuy hoạch …" is treated as a
     flattened table row (§12b), so the khoản is not opened (18/2015/NĐ-CP,
     119/2013/NĐ-CP, 258/2025/NĐ-CP, 29/2021/NĐ-CP, …). The LLM path only fixes these
     by accident: `applyJoins` turns tabs into spaces.
- **Cost and speed:**
  - softdream: ~19–34 min wall and 72–132 LLM-minutes for the 159 documents (868
    windows, ~4.5M tokens).
  - qwen: ~10× slower (~49 s per window against ~5 s) and no better on the same
    documents, so it was stopped after 10 documents.
- **Stability:** two identical v2 runs agree on 98.25% of line boundaries, under the
  proposal's 99% bar. v3: 97.78% of boundaries and 98.99% of heading candidates, also under the bar, and *which* documents lose headings changes between the two runs. The `safe` output does not change: 0 of 159 documents differ at Điều/Chương/Mục level between the runs.

| Full corpus, 159 docs | Điều continuous | Chương/Mục in sequence (count) | flagged | = OCR Điều | khoản / điểm |
| --- | --- | --- | --- | --- | --- |
| rules (today) | 157 | 159 (456/278) | 2 | 72/76 | 13169 / 11975 |
| softdream v3, labels applied as-is | 153 | 149 (436/274) | 1 | 73/76 | 13123 / 11844 |
| softdream v3 + guard | 153 | 149 (436/274) | 1 | 73/76 | 13147 / 11951 |
| **softdream v3 + guard + safe** | **158** | **159 (459/278)** | **1** | **73/76** | **13189 / 11990** |
| softdream v2, as-is | 156 | 157 (457/278) | 1 | 70/76 | 12986 / 11444 |
| softdream v2 + guard + safe | 158 | 159 (459/278) | 1 | 73/76 | 13194 / 11989 |

## Setup

**Corpus:** every congbao document on the test stack that was extracted from its PDF
and has `raw_source.originalText`. That is 159 documents: 126,049 lines and 125,890
line boundaries after the deterministic pre-steps. The pre-steps are quote typos,
NFC, the running "CÔNG BÁO" header and blank lines, which are the same steps the
normalizer runs before it reflows.

**Reference points:**
- The rules, as shipped (commit 1812060, including the §36 fix).
- For 76 of the documents, the Điều count of the 12/12 OCR run (`ocr-1212-dieu.json`).
  That run came from vanban.chinhphu.vn through Stage B, so it is an independent
  reading of the same document.

**What the model does:**
- It labels every line `C` (continues the previous line), `N` (new line) or `H`
  (heading of this document), window by window. Windows are 200 lines with 20 lines
  of context; `buildPrompt` in `lib.js` has the prompt.
- Code applies the labels. `C` joins the line to the previous one. `N` on a line that
  looks like a heading becomes a heading veto for the parser.
- The model never returns text. A whitespace-stripped content check passed on every
  document.

**Prompts:**
- v1 asked for index lists. Both models put real headings into the "not a heading"
  list.
- v2 asks for per-line labels.
- v3 adds rules: khoản/điểm lines are always `N`, a line after a sentence end is
  almost always `N`/`H`, and quoted amendment text never holds `H`. It also adds a
  worked example.

**Models** (root `.env`, temperature 0, `reasoning_effort: none`):
- softdream (`SDS-AI/softdream`, the Stage B/C model).
- qwen (`qwen4-35b-a3b-compact`).

**Variants scored by `evaluate.js`:**
- `llm`: the labels applied as-is, with the veto replacing the rule's
  `isInlineUnitReference`.
- `llmOr`: the veto OR-ed with the rule's `isInlineUnitReference`. It gave the same
  numbers as `llm` everywhere.
- `guard`: `llm` minus any join onto a line that starts a khoản/điểm or opens a quoted
  "“c)"/"“Điều N".
- `safe`: `guard`, but the rule tree is kept when it is clean and the guard tree is
  not, or the guard tree has fewer Điều, Chương or Mục. "Clean" means Điều 1..N,
  Chương I..N, Mục 1..N under each parent, and no `detectStructureAnomalies` flag.

## Runs

| Run | Model / prompt | Scope | Wall | LLM-min | Tokens (prompt + completion) |
| --- | --- | --- | --- | --- | --- |
| sd-a | softdream v2 | 159 | 34.1 min | 132.4 | 3.84M + 0.65M |
| sd-b | softdream v2 (repeat) | 159 | 23.1 min | — | — |
| sd3-a | softdream v3 | 159 | 18.6 min | 72.5 | 4.13M + 0.65M |
| sd3-b | softdream v3 (repeat) | 159 | 21.0 min | — | — |
| sd3-hard | softdream v3 | hard 20 | 5.2 min | 17.6 | 1.04M + 0.17M |
| qw-a | qwen v2 | stopped at ~71 | — | — | — |
| qw3-hard | qwen v3 | first 10 of hard 20 | 21.5 min | 69.4 | 0.44M + 0.07M |

No window fell back and none needed a retry in any of the v3 runs. "Hard 20"
(`data/hard20.txt`) holds the documents where the rules and OCR disagree, the
documents with the most rule joins, and the largest amendment documents.

## Findings

### 1. Applied as-is, the model drops real headings

Prompt v3 fixed the hard subset: Điều continuity 18 → 19/20, OCR agreement 9 → 10/11,
and only 2 tree changes, both of them improvements. On the full corpus the same
prompt dropped real headings in documents that the rules already got right.

- Điều lost:
  - 01/2022/UBTVQH15: 48 → 43. "Điều 36. Người có quyền khiếu nại, kiến nghị, kháng
    nghị đối với quyết" was labelled `N`, probably because the wrapped title ends
    like a reference.
  - 11/2020/NĐ-CP: 11 → 9. Điều 6 and 7 were joined onto the previous line.
  - 175/2025/NĐ-CP: Điều 1 lost.
  - 32/2012/QĐ-TTg: Điều 1 lost.
  - 4/2023/NĐ-CP: Điều 4 lost.

  In the last three the title starts with "Sửa đổi …", "Phê duyệt …" or "Bãi bỏ …"
  and ends in "… ngày".
- Chương/Mục lost (13 documents). Examples: 39/2018/NĐ-CP, where "Chương I" and
  "Chương II" were labelled `N`; 118/2014/NĐ-CP, Chương 6 → 2; 51/2021/NĐ-CP, 5 → 2.
  Checking Điều continuity alone hides this. Three of the documents lose only the
  last Chương or Mục, so the sequence still looks continuous:
  - 01/2012/UBTVQH13
  - 129/2020/NĐ-CP
  - 96/2018/NĐ-CP

  That is why `safe` also compares the counts.
- One quoted amendment block broke: in 14/2022/NĐ-CP khoản 16, "như sau:" was
  joined to "“c) …". The parser then no longer saw the quote, and the amended points
  d) … l) became points of khoản 16. `guard` now refuses joins onto a quote opener.

v2 made the opposite mistake. It joined 934 khoản/điểm lines onto the previous line,
for example every "a) … k)" in 03/2022/NĐ-CP, so 56 documents lost khoản/điểm, but it
dropped fewer headings. Once `guard` and `safe` are applied, v2 and v3 end up with the
same headline numbers. The prompt matters less than the checks.

### 2. What the LLM actually adds, after the checks

`safe` keeps the LLM tree in every document where it does not lose structure:

- v3: the guard tree differs from the rules in 29 documents, and `safe` reverts 18
  of them.
- v2: 17 differ, 4 reverted.

| Document | Rules | With LLM (safe) | Why |
| --- | --- | --- | --- |
| 56/2024/QH15 | 12 Điều, not continuous | 11, continuous (= OCR) | heading veto on a wrapped reference |
| 42/2026/NĐ-CP | 53 Điều, not continuous, 2 Chương, flagged | 73 not continuous, 5 Chương, not flagged | Chương III–V restored. The quoted Điều 34a/b/c still break continuity. qwen also handled them in the v2 smoke test |
| 03/2022/NĐ-CP, 99/2020/NĐ-CP | 18 / 14 fake money-amount khoản | none | the LLM joins the wrapped amount (rule bug 1) |
| 18/2015, 119/2013, 258/2025, 29/2021, 50/2024 … | 1 khoản/điểm lost each | recovered | tab turned into a space by `applyJoins` (rule bug 2) |

Only the first two rows need the LLM's judgment. The rest are rule bugs that a
deterministic fix closes on every document, not only on the ones the LLM touches.

Three documents in the corpus have a rule tree that fails the structural check:
211/2025/QH15, 42/2026/NĐ-CP and 56/2024/QH15. Running the LLM on those alone takes
49 windows instead of 868 (5.6%), and it captures all of the judgment-based gain
above.

### 3. Line joining: the LLM under-joins real wraps in the body

| | sd-a (v2) | sd3-a (v3) |
| --- | --- | --- |
| Boundaries that agree with the rules | 87.98% | 90.09% |
| LLM-only joins | 14517 | 9710 |
| Rule-only joins | 621 | 2765 |

Most LLM-only joins are in annexes: tables and forms, where both answers are
harmless to the tree. In the body, a hand-read sample shows the LLM-only joins are
mostly right; they are the wrapped reference lists in 14/2022/NĐ-CP that the rules
miss. The rule-only joins are mostly also right: real wraps such as "Hồ sơ gồm:" and
quoted Điều text that v3 left unjoined. So the text v3 produces is not cleaner than
the rules' text overall. Under-joining does not hurt the tree, but it leaves more
hard line breaks inside a node's text.

### 4. qwen against softdream

On the same 10 hard documents, with prompt v3:

| | softdream | qwen |
| --- | --- | --- |
| Điều continuous, as-is | 10/10 | 9/10 (03/2022/NĐ-CP loses Điều 7) |
| Joins onto khoản/điểm lines | 96 | 320 |
| Boundaries that agree with the rules | 91.91% | 86.42% |
| LLM-minutes, 85 windows | 7.0 | 69.4 |

With `safe`, both give the rule tree on these 10 documents. qwen was better at quoted
amendments in the v2 smoke test (42/2026/NĐ-CP came out 70 continuous). It is not
better here, and at ~10× the time it is not worth running at corpus scale.

### 5. Stability

Two identical runs at temperature 0:

| | Boundaries | Heading candidates |
| --- | --- | --- |
| v2 | 98.25% | 99.29% |
| v3 | 97.78% | 98.99% |

Both are under the proposal's 99% bar, and v3 is less stable than v2. The
instability falls on exactly the decisions that matter:

- The guard trees of the two v3 runs differ at Điều/Chương/Mục level in 15
  documents.
- sd3-b loses headings in documents that sd3-a kept: 01/2012/UBTVQH13 Điều 20 → 19,
  235/2025/NĐ-CP, 161/2016/NĐ-CP, 166/2016/NĐ-CP and 102/2017/NĐ-CP.
- sd3-b keeps others that sd3-a dropped: 32/2012/QĐ-TTg, 4/2023/NĐ-CP and
  39/2018/NĐ-CP.

The `safe` result is the same in both runs: 158/159 Điều continuous, 73/76 = OCR,
Chương/Mục 459/278. No document differs at heading level. One document differs in
điểm count: 01/2012/NĐ-CP, 30 against 26 điểm, and those are the ambiguous duplicate
a)/b) points inside quoted text. In sd3-b the guard tree differs from the rules in
23 documents and `safe` reverts 13 of them. So the checks, not the model, make the
output reproducible.

## Recommendation

1. **Fix the two rule bugs in `server/`**, each with a regression test and an entry
   in `docs/monitoring/law-index-flagged-documents.md`:
   - In the KHOAN path, reject a line whose ordinal is followed by a thousands group
     (`^\d{1,3}(\.\d{3})+`), so "100.000.000 đồng" is never Khoản 100.
   - In the `congbao-pdf` profile, turn tabs into spaces on lines that start with a
     khoản/điểm marker, or refine the §12b tab rule so it does not apply to a line
     that starts with one.

   Then re-measure: `node self-check.js`, and `evaluate.js` against `sd3-a` once
   `server/dist` is rebuilt. Bug 1 alone removes 33 fake khoản and puts 88 điểm back
   under the right khoản.
2. **Do not run the LLM on every document.** The proposal's per-document LLM step
   would cost ~870 windows per 159 documents. It needs both code-side checks to be
   safe, and it improves 2 documents.
3. **If there is a use for the LLM, make it a repair step.** Run it only when the
   rule tree fails the structural check (≈2% of congbao PDF documents here), keep its
   result only if it passes the same check, and log the rest for manual review.
   This needs:
   - the proposal's `raw_source.textNormalization.llm` storage;
   - the veto plumbing in the parser;
   - the two checks from this sandbox (`guardJoins` and the `safe` rule in
     `evaluate.js`).

   It does not need a per-window pipeline over the whole corpus.
4. Use softdream. qwen is slower and was not better.

## Update 2026-12-17: both rule bugs fixed

Fixed in `document-node.parser.ts` (flagged-documents §38 and §39). On the 175 stored
full texts the parser drops 38 fake khoản in 5 documents and opens 9 real ones in 6.
That is more than the 33 in 3 documents above, because the count here missed fake
khoản with a number another khoản already had (stored as "1_2") and ran on re-normalized
text. The "rules" numbers in this report are from before the fix.

## Reproduce

See `README.md`. The numbers above come from:
- `node evaluate.js sd3-a sd3-b`
- `node evaluate.js sd-a sd-b`
- `node evaluate.js sd3-hard`
- `node evaluate.js qw3-hard` and `node evaluate.js sd3-hard-q10`, where
  `sd3-hard-q10` is the sd3-hard result files for the 10 documents qw3-hard finished.

Use `node inspect-doc.js <run> <citation>` for one document, and
`node disagree-sample.js <run>` for the hand-read samples.
