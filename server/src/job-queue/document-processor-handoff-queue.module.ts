import { Module } from '@nestjs/common';
import { DOCUMENT_TEXT_EXTRACTOR } from '../crawl/document-text-extractor';
import { TextExtractionModule } from '../text-extraction/text-extraction.module';
import { DocumentProcessorHandoffQueueService } from './document-processor-handoff-queue.service';
import { DocumentProcessorHandoffWorkerService } from './document-processor-handoff-worker';

/**
 * Wires the document-processor handoff queue (see document-processor-handoff-queue.service.ts)
 * into the DOCUMENT_TEXT_EXTRACTOR token — the real swap point promised by
 * document-text-extractor.ts's own doc comment. Imports TextExtractionModule
 * for DocumentProcessorHandoffWorkerService's dependency on the raw HTTP extractor
 * (DocumentProcessorTextExtractorService); no forwardRef needed here, unlike
 * job-queue.module.ts's relationship with CrawlModule, since neither this
 * module nor TextExtractionModule depends back on CrawlModule.
 */
@Module({
  imports: [TextExtractionModule],
  providers: [
    DocumentProcessorHandoffQueueService,
    DocumentProcessorHandoffWorkerService,
    {
      provide: DOCUMENT_TEXT_EXTRACTOR,
      useExisting: DocumentProcessorHandoffQueueService,
    },
  ],
  exports: [DOCUMENT_TEXT_EXTRACTOR],
})
export class DocumentProcessorHandoffQueueModule {}
