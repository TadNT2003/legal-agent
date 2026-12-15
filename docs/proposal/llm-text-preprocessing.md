# Proposal: LLM-assisted text preprocessing before the `document_node` parser

**Status: proposal, not implemented.** Nothing here exists in code yet. Vietnamese
version: `llm-text-preprocessing.vi.md`. English is authoritative.

## 1. Problem

Every source's `fullText` reaches `parseDocumentBody` through
`text-normalization/legal-text-normalizer.ts`. For congbao PDF text, the
`congbao-pdf` profile does the heavy work: the PDF text layer has one line per
*printed* line, so the profile strips the running "CÔNG BÁO/Số …" header and
rejoins printed line-wraps (`reflowHardWrappedLines`, `joinWrappedReferences`).
The parser is then rule-based: a line that starts with "Điều N", "Chương II",
"Phụ lục I", … opens a node.

Deciding whether a line break is a real paragraph break or a printed wrap is a
reading-comprehension question, and the rules keep losing to it. Three fixes in
a row, each correct for the shapes it knew about:

| § (flagged-documents) | Shape the rules missed | Effect |
| - | - | - |
| 31 | "… quy định tại / Điều 5 …" wrapped mid-sentence | inline reference opened a Điều, tree truncated |
| 34 | "PHẦN VĂN BẢN …", "phần mềm …" | prose read as a Phần heading |
| 36 | wrapped reference *lists* ("Điều 27, Điều 28 …", "Chương III Nghị định này", "Mẫu số 01 / Phụ lục I ban hành kèm theo …") | 30 of 175 trees bent. One fake Phụ lục swallowed every Điều after it (102/2020/NĐ-CP: 7 Điều instead of 30) |

After §36 the corpus numbers are good: Điều 1..N continuous in 173/175
documents, 2 flagged by `detectStructureAnomalies`, 79/83 Điều counts equal to
the 12/12 OCR run. But every round found shapes the previous one didn't
anticipate: lettered annex ordinals ("Phụ lục IIb"), a signer's name right
before a real annex, "Phần A" at the end of a previous line. The next corpus
will bring more. A human reads these correctly at a glance, because the
decision depends on meaning, not on the first token of the line.

## 2. Proposal in one paragraph

Give the **layout decisions**, and only those, to an LLM. For each line break
in the source text the model answers *join* or *break*. For each line that
starts like a heading it answers *heading* or *not a heading*. Code applies
those decisions to the original text. The model never returns text, so it
cannot change a word of the law. The parser stays rule-based and unchanged in
role: it still builds the tree from heading patterns. It just receives cleaner
lines plus a list of lines it must not open as headings. The current
rule-based normalizer stays as the fallback and as the yardstick.

## 3. Goals and non-goals

Goals:
- Fewer bent trees on congbao PDF text without adding a new regex per shape.
- A guarantee that preprocessing cannot alter legal content.
- Reproducible trees: re-parsing a document gives the same tree without
  calling the LLM again.
- Measurable against what we already measure (§6).

Non-goals:
- Replacing the parser, or letting the LLM build the tree.
- Rewriting, correcting or "cleaning" wording, spelling or numbering.
- vanban.chinhphu.vn text: Stage B's VLM prompt already reflows paragraphs.
  vbpl.vn text: can't be reached from the evaluation environment (WAF 403).
  Both can be reconsidered after congbao is measured.
- §37 (documents spread over several Công báo issues): a fetch problem, not a
  layout problem.

## 4. Design

### 4.1 Where it runs

Deterministic steps first, unchanged: quote fix, NFC, strip the congbao
running header, drop blank lines. Their output is the line array
`L[0..n-1]` the LLM sees. The LLM step replaces only
`joinWrappedReferences` and `reflowHardWrappedLines` for the `congbao-pdf`
profile, plus the `isInlineUnitReference` veto inside the parser.

The call happens in the congbao crawl path **before** the
`upsertDocument → syncNodes` transaction, as Gate 2 does for vbpl.vn. An LLM
call must not hold a Postgres transaction open.

### 4.2 What the model is asked

Input: the lines of a window, each prefixed with its global index:

```
[118] 3. Hồ sơ đề nghị cấp giấy phép gồm các giấy tờ quy định tại
[119] Điều 27, Điều 28 và Điều 29 Nghị định này.
[120] Điều 30. Thời hạn giải quyết
```

Output: JSON, indices only:

```json
{ "join": [118], "notHeading": [] }
```

- `join`: boundary `i` means line `i+1` continues line `i`.
- `notHeading`: indices of lines that start with Điều / Chương / Mục / Phần /
  Tiểu mục / Phụ lục + an ordinal but are not headings (cross-references,
  quoted amendment text, template placeholders). Only lines that are still
  line starts after joining matter.

Indices only, no text, keeps output to a few hundred tokens per window and
makes §4.3 structural.

### 4.3 Content-invariance guarantee

Code builds the output by joining `L` at the chosen boundaries with a single
space. No other change is possible, because the model's output contains no
text. A cheap assertion still runs on every document: the input with all
whitespace removed equals the output with all whitespace removed. A failure
means a bug in our code, not in the model, and falls back to the rules.

Output validation, before applying: valid JSON, integers in range, no
duplicates. Invalid output gets one retry with a correction prompt (the same
pattern as Stage C's `BifrostReferenceExtractorService`), then fallback.

### 4.4 Windows

Documents average 818 lines, median 550, max 6,698 (159 congbao PDF documents
on the test stack). Windows of ~200 lines with ~20 lines of overlap on each
side. A boundary is decided by the window in which it sits farthest from an
edge, so every boundary has context on both sides. Printed lines average ~57
characters, so ~200 lines is ~11–12K characters, a few thousand tokens.

### 4.5 Reproducibility: store decisions, don't re-ask

Stage C's output already varies between runs (+51% rows on an additive re-run,
12/12 report). A tree that changes every rebuild would be worse than today. So
decisions are stored with the text, next to what `raw_source` already keeps:

```jsonc
"textNormalization": {
  "profile": "congbao-pdf-llm",
  "originalText": "…",            // as today
  "applied": { … },               // as today, plus llmJoins / llmNotHeadings
  "llm": {
    "model": "…", "promptVersion": 1,
    "inputHash": "sha256 of L",   // decisions are valid only for this input
    "join": [ … ], "notHeading": [ … ],
    "fallbackReason": null
  }
}
```

`POST /sync/nodes/rebuild` and `POST /sync/text/renormalize` reuse stored
decisions when `inputHash` and `promptVersion` match, with no LLM call. A new
LLM pass happens only when asked for explicitly (a new prompt version, a new
model), which makes "the tree changed" always traceable to a deliberate run.

### 4.6 Parser interface

The parser's rules stay. `parseDocumentBody` gains an optional set of line
indices it must not open as headings. With LLM decisions present, that set
replaces `isInlineUnitReference`. Without them (other sources, fallback),
`isInlineUnitReference` runs exactly as today. `detectStructureAnomalies`
still runs after the parse and still logs `gate3/flagged`.

### 4.7 Fallback and logging

Any of: LLM unreachable, output invalid after retry, invariance assertion
failed → the current `congbao-pdf` rules run and the document is stored with
`fallbackReason` set. A `PipelineLogService` event (stage `text-preprocess`,
outcome `fallback_triggered`) makes the rate visible. A fallback never blocks
a sync.

### 4.8 Disagreement log

Every document is also normalized by the rules, and the boundary/heading
decisions are compared. Counts go into `applied`, and the differing boundaries
(with ±2 lines of context) go to a JSONL file. That file is the review queue:
each entry is either an LLM win, a rule win, or a new shape to note in
flagged-documents.

### 4.9 Config

Follow the existing pattern: a `textPreprocessing` `registerAs` namespace with
Joi keys, e.g. `TEXT_PREPROCESS_LLM_ENABLED` (default `false`),
`TEXT_PREPROCESS_LLM_BASE_URL`/`_API_KEY`/`_MODEL` (falling back to
`REFERENCE_EXTRACTION_LLM_*`, the way those fall back to
`DOCUMENT_PROCESSOR_VLM_*`), `TEXT_PREPROCESS_WINDOW_LINES`. Same Bifrost
gateway and `openai` SDK as Stage C, with `reasoning_effort: "none"` and
temperature 0.

## 5. Cost and latency

On the current corpus (159 congbao PDF documents, 7.47M characters, 130K
lines): roughly 800 windows with the overlap. The input is ~9M characters
including overlap, a few million tokens; the output is a few hundred tokens per
window. Per document that is ~5 calls on average, so seconds to a minute added to a congbao sync, small
next to Stage C (one call per Điều) and far below Stage B. Re-parsing costs
nothing (§4.5).

## 6. Evaluation: sandbox first

Before any server change: a `sandbox/` script runs the LLM step over the 159
stored `originalText`s and parses each result with the current parser, the
same harness used for §36.

| Metric | Rules today (after §36) | Bar for the LLM step |
| - | - | - |
| Điều numbered 1..N continuously | 173/175 | ≥ 173, no document worse |
| Flagged by `detectStructureAnomalies` | 2 | ≤ 2 |
| Điều count = 12/12 OCR count | 79/83 | ≥ 79 |
| Regression set: §31/§34/§36 documents | all fixed | all still fixed |
| Disagreements reviewed by hand | — | LLM right in a clear majority; every rule win understood |
| Run-to-run stability (2 runs, same model) | — | ≥ 99% of boundaries identical |
| Fallback rate | — | recorded, with causes |

A clean pass on these numbers does not prove the LLM is better than the rules
on *this* corpus, where the rules were tuned on these exact documents. The
disagreement review is what counts: it shows whether the LLM handles shapes
the rules never saw. The next unseen batch (the round-2 candidate list in
`docs/monitoring/stage-abc-eval-round2-candidates-200.*`) is the real test.
Run both there and compare the flags.

## 7. Risks

- **Model quality.** A ~27B self-hosted model may misjudge long enumerations
  or tables. Mitigated by the bar in §6, the fallback, and the disagreement
  log. Picking the model (`SDS-AI/softdream` vs Qwen) is part of the sandbox.
- **Non-determinism.** Mitigated by storing decisions (§4.5). Measured by the
  stability metric.
- **Window edges.** A wrap that straddles a window edge loses context.
  Mitigated by overlap and "decide where centred".
- **Quoted amendment text.** Lines like "Điều 34a. …" inside a quoted
  amending block (42/2026/NĐ-CP) are real headings *of another document*. The
  `notHeading` list covers them, but this is the hardest case for both rules
  and model. Track it separately in the evaluation.
- **Prompt injection from document text.** Low impact by construction: the
  output is a list of integers, and invalid output falls back.
- **Live-crawl latency and gateway load.** One more LLM dependency in Stage A.
  The feature flag defaults to off, and fallback keeps a sync working when the
  gateway is down.

## 8. Rollout

1. **Sandbox** (§6) on the test-stack corpus, then on the round-2 sample.
   Decision point: continue only if the bar is met.
2. **Server module** behind `TEXT_PREPROCESS_LLM_ENABLED=false`, congbao PDF
   only, with stored decisions, fallback and disagreement log. Unit tests on
   apply/validate/invariance with recorded model outputs (no live LLM in
   tests).
3. **Apply to the test stack** with `POST /sync/text/renormalize` on a
   reviewed list of documents (it re-runs the node rebuild and Stage C).
4. **Revisit other sources** only with data: vanban OCR text if the
   disagreement log shows the VLM's reflow is unreliable, vbpl.vn once it is
   reachable.

## 9. Open questions

1. Which model, and is one prompt enough for both decisions, or are join and
   heading better as two passes?
2. Should LLM `notHeading` *replace* `isInlineUnitReference` (as proposed) or
   be OR-ed with it? Replacing keeps one source of truth. OR-ing is safer
   while the LLM is unproven but brings the rule blind spots back.
3. Keep the rule-based reflow running on every document forever (for the
   disagreement log), or only during evaluation?
