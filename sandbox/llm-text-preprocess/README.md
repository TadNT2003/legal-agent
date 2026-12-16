# Sandbox: LLM text preprocessing before the `document_node` parser

Evaluation harness for `docs/proposal/llm-text-preprocessing.md` §6. Nothing
here is app code; the server is not changed. Results: `REPORT.md`.

The LLM labels every line of a congbao PDF text (after the deterministic steps:
quotes, NFC, running header, blank lines) as `C` (continues the previous
line), `N` (new line) or `H` (heading of this document). Code applies the
labels: `C` joins, `N` on a line that looks like a heading becomes a heading
veto for the parser. The model never returns text.

## Run

Prerequisites: `npm run build` in `server/` (the scripts load `server/dist`),
the test stack's Postgres up, the root `.env` with `DOCUMENT_PROCESSOR_VLM_*`
(softdream) and `REFERENCE_EXTRACTION_LLM_*` (qwen).

```bash
# 1. corpus: every congbao document stored from its PDF, with its original text
MSYS_NO_PATHCONV=1 docker exec test-legal-agent-postgres psql -U legal_agent -d legal_agent -At -c \
  "select json_build_object('id',id,'citation',citation_id,'original',raw_source->>'originalText')::text
   from document where raw_source->>'source'='congbao.chinhphu.vn'
   and raw_source->>'extractionMethod'='pdf' and raw_source->>'originalText' is not null
   order by citation_id" > data/corpus.jsonl
# data/ocr-1212-dieu.json: citation -> Điều count of the 12/12 OCR run (full docs only)

node self-check.js                       # plumbing vs the real normalizer/parser + rule baseline
node run-llm.js --model softdream --run sd-a --concurrency 4   # resumable, out/sd-a/<id>.json
node evaluate.js sd-a [sd-b]             # metrics; sd-b = repeat run for stability
node inspect-doc.js sd-a 42/2026/NĐ-CP   # Điều sequence rules vs LLM, plus vetoed lines
```

`data/` and `out/` are gitignored.

## Files

- `lib.js`: preclean, rule decisions, join application + content check, the
  patched parse, windows, prompt, response parsing, model config.
- `self-check.js`: checks the plumbing against `server/dist` on every document.
- `run-llm.js`: asks the model, window by window, and stores the decisions.
- `evaluate.js`: tree metrics (Điều continuity, Chương/Mục sequences and
  counts, flags, OCR agreement, khoản/điểm) for rules / `llm` (veto replaces
  the rule) / `llmOr` (veto OR-ed with the rule) / `guard` (no join onto a
  khoản/điểm or quote-opener line) / `safe` (guard, falling back to the rule
  tree when that is clean and guard is not or has fewer headings), boundary
  and heading agreement, stability, cost; writes `out/<run>/eval.json` and
  `disagreements.jsonl`.
- `inspect-doc.js`: one document's Điều sequence under both.
- `disagree-sample.js`: disagreement counts by region (head/body/annex) and a
  seeded sample of each kind, for reading by hand.
