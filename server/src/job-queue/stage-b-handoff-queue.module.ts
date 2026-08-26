import { Module } from '@nestjs/common';
import { DOCUMENT_TEXT_EXTRACTOR } from '../crawl/document-text-extractor';
import { TextExtractionModule } from '../text-extraction/text-extraction.module';
import { StageBHandoffQueueService } from './stage-b-handoff-queue.service';
import { StageBHandoffWorkerService } from './stage-b-handoff-worker';

/**
 * Wires the Stage B handoff queue (see stage-b-handoff-queue.service.ts)
 * into the DOCUMENT_TEXT_EXTRACTOR token — the real swap point promised by
 * document-text-extractor.ts's own doc comment. Imports TextExtractionModule
 * for StageBHandoffWorkerService's dependency on the raw HTTP extractor
 * (StageBDocumentTextExtractorService); no forwardRef needed here, unlike
 * job-queue.module.ts's relationship with CrawlModule, since neither this
 * module nor TextExtractionModule depends back on CrawlModule.
 */
@Module({
  imports: [TextExtractionModule],
  providers: [
    StageBHandoffQueueService,
    StageBHandoffWorkerService,
    {
      provide: DOCUMENT_TEXT_EXTRACTOR,
      useExisting: StageBHandoffQueueService,
    },
  ],
  exports: [DOCUMENT_TEXT_EXTRACTOR],
})
export class StageBHandoffQueueModule {}
