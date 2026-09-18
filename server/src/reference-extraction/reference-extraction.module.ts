import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import OpenAI from 'openai';
import { DbModule } from '../persistence/db.module';
import { DocumentNodeRepository } from '../persistence/document-node.repository';
import { DocumentRepository } from '../persistence/document.repository';
import { referenceExtractionConfig } from './reference-extraction.config';
import {
  BIFROST_CLIENT,
  BifrostReferenceExtractorService,
} from './bifrost-reference-extractor.service';
import { LLM_REFERENCE_EXTRACTOR } from './llm-reference-extractor';
import { ReferenceExtractionService } from './reference-extraction.service';

/**
 * Same shape as crawl.module.ts: DbModule imported directly, DocumentRepository/
 * DocumentNodeRepository provided as this module's OWN flat providers, not
 * shared/exported from persistence/ (which has no module wrapper at all —
 * see CLAUDE.md's Architecture section) or from crawl.module.ts's own copy.
 * Two separate DocumentRepository instances end up in the DI graph once
 * CrawlModule and this module are both imported by AppModule (Giai đoạn 4)
 * — both backed by the same shared DRIZZLE pool (DbModule is a singleton
 * module within one Nest application, imported-not-duplicated), so this
 * costs nothing beyond the existing per-module-provider convention already
 * established for these two repositories.
 *
 * Binds LLM_REFERENCE_EXTRACTOR straight to the real Bifrost implementation
 * (unlike DOCUMENT_TEXT_EXTRACTOR, bound one level up in
 * job-queue/document-processor-handoff-queue.module.ts to wrap it in a retry
 * queue) — the retry-with-correction loop here already lives inside
 * BifrostReferenceExtractorService itself (single-tier, in-process, not a
 * BullMQ-backed queue — §2), so no wrapping layer is needed.
 *
 * Not yet imported by AppModule/CrawlModule, and referenceExtractionConfig
 * isn't in AppModule's ConfigModule.forRoot `load` array yet either — see
 * that config file's own comment. Both land together in Giai đoạn 4
 * (reference-extraction-plan.vi.md §8), the same point this module first
 * gets wired into the live crawl pipeline.
 */
@Module({
  imports: [DbModule],
  providers: [
    DocumentRepository,
    DocumentNodeRepository,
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
    ReferenceExtractionService,
  ],
  exports: [LLM_REFERENCE_EXTRACTOR, ReferenceExtractionService],
})
export class ReferenceExtractionModule {}
