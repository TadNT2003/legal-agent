import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import OpenAI from 'openai';
import { referenceExtractionConfig } from './reference-extraction.config';
import {
  BIFROST_CLIENT,
  BifrostReferenceExtractorService,
} from './bifrost-reference-extractor.service';
import { LLM_REFERENCE_EXTRACTOR } from './llm-reference-extractor';

/**
 * Deliberately thin — same shape as text-extraction.module.ts: only
 * providers, no controller. Binds LLM_REFERENCE_EXTRACTOR straight to the
 * real Bifrost implementation (unlike DOCUMENT_TEXT_EXTRACTOR, bound one
 * level up in job-queue/document-processor-handoff-queue.module.ts to wrap
 * it in a retry queue) — the retry-with-correction loop here already lives
 * inside BifrostReferenceExtractorService itself (single-tier, in-process,
 * not a BullMQ-backed queue — §2), so no wrapping layer is needed.
 *
 * Not yet imported by AppModule/CrawlModule, and referenceExtractionConfig
 * isn't in AppModule's ConfigModule.forRoot `load` array yet either — see
 * that config file's own comment. Both land together in Giai đoạn 4
 * (reference-extraction-plan.vi.md §8), the same point this module first
 * gets wired into the live crawl pipeline.
 */
@Module({
  providers: [
    {
      provide: BIFROST_CLIENT,
      inject: [referenceExtractionConfig.KEY],
      useFactory: (config: ConfigType<typeof referenceExtractionConfig>) =>
        new OpenAI({ baseURL: config.llmBaseUrl, apiKey: config.llmApiKey }),
    },
    BifrostReferenceExtractorService,
    {
      provide: LLM_REFERENCE_EXTRACTOR,
      useExisting: BifrostReferenceExtractorService,
    },
  ],
  exports: [LLM_REFERENCE_EXTRACTOR],
})
export class ReferenceExtractionModule {}
