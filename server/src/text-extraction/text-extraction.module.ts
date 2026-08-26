import { Module } from '@nestjs/common';
import { DocumentDownloadService } from './document-download.service';
import { StageBDocumentTextExtractorService } from './stage-b-document-text-extractor.service';

/**
 * Owns the two Stage A <-> Stage B boundary primitives: downloading raw
 * files to `temp/` (DocumentDownloadService) and the real HTTP client that
 * talks to the separate Stage B service
 * (StageBDocumentTextExtractorService). Deliberately does NOT bind
 * DOCUMENT_TEXT_EXTRACTOR itself — that binding lives in
 * job-queue/stage-b-handoff-queue.module.ts, which wraps
 * StageBDocumentTextExtractorService in a BullMQ queue for retry/backoff
 * before exposing it under that token (see that module's own doc comment).
 * This module only exports the two plain building blocks so both
 * consumers (the handoff queue's worker, and CrawlService/
 * ChinhPhuCrawlService's own downloads) can use them directly.
 */
@Module({
  providers: [DocumentDownloadService, StageBDocumentTextExtractorService],
  exports: [DocumentDownloadService, StageBDocumentTextExtractorService],
})
export class TextExtractionModule {}
