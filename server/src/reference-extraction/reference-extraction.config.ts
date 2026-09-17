import { registerAs } from '@nestjs/config';

/**
 * Bifrost LLM connection info for Stage C
 * (docs/plan/reference-extraction-plan.vi.md). Deliberately separate names
 * from documentProcessorConfig's own VLM_* vars even though both ultimately
 * hit the same Bifrost gateway (crawlConfig's own precedent: one gateway,
 * independently configurable per consumer) — a plain-text classification
 * task has no reason to share a model pinned for vision/OCR.
 *
 * Not yet in AppModule's ConfigModule.forRoot `load` array, and this
 * module's own reference-extraction.module.ts deliberately doesn't call
 * ConfigModule.forFeature either — same posture as crawlConfig/
 * documentProcessorConfig (registered centrally by AppModule, not
 * self-registered per feature module). Wiring that in is Giai đoạn 4's job
 * (reference-extraction-plan.vi.md §8), the same point anything outside
 * this module's own unit tests first depends on it resolving for real.
 */
export const referenceExtractionConfig = registerAs(
  'referenceExtraction',
  () => ({
    llmBaseUrl: process.env.REFERENCE_EXTRACTION_LLM_BASE_URL ?? '',
    llmApiKey: process.env.REFERENCE_EXTRACTION_LLM_API_KEY ?? '',
    llmModel: process.env.REFERENCE_EXTRACTION_LLM_MODEL ?? '',
    // Hard-truncate threshold for the node-walker's over-length-Điều fallback
    // (§2) — not a chunk size, no overlap: a labeled block longer than this
    // is cut, not split into multiple LLM calls. See §2's "bỏ hẳn cơ chế
    // chunk-fallback tạm thời" decision for why chunking itself wasn't built.
    chunkChars: parseInt(
      process.env.REFERENCE_EXTRACTION_CHUNK_CHARS ?? '12000',
      10,
    ),
    maxRetries: parseInt(
      process.env.REFERENCE_EXTRACTION_MAX_RETRIES ?? '3',
      10,
    ),
    // Not enforced anywhere yet — §5's "ghi tất cả kèm theo điểm confidence
    // thay vì lọc theo ngưỡng" default posture. Read by whatever persistence
    // logic Giai đoạn 3 adds, not by anything in this module.
    minConfidence: parseFloat(
      process.env.REFERENCE_EXTRACTION_MIN_CONFIDENCE ?? '0',
    ),
  }),
);
