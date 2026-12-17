import { Module } from '@nestjs/common';
import { DocumentDownloadService } from './document-download.service';
import { DocumentProcessorTextExtractorService } from './document-processor-text-extractor.service';

/**
 * Owns the two Stage A <-> document-processor boundary primitives: downloading raw
 * files to `temp/` (DocumentDownloadService) and the real HTTP client that
 * talks to the separate document-processor service
 * (DocumentProcessorTextExtractorService). Deliberately does NOT bind
 * DOCUMENT_TEXT_EXTRACTOR itself — that binding lives in
 * job-queue/document-processor-handoff-queue.module.ts, which wraps
 * DocumentProcessorTextExtractorService in a BullMQ queue for retry/backoff
 * before exposing it under that token (see that module's own doc comment).
 * This module only exports the two plain building blocks so both
 * consumers (the handoff queue's worker, and CrawlService/
 * ChinhPhuCrawlService's own downloads) can use them directly.
 */
@Module({
  providers: [DocumentDownloadService, DocumentProcessorTextExtractorService],
  exports: [DocumentDownloadService, DocumentProcessorTextExtractorService],
})
export class TextExtractionModule {}
