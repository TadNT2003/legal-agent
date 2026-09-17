import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Job, Worker } from 'bullmq';
import type {
  DocumentTextExtractionInput,
  ExtractedDocumentText,
} from '../crawl/document-text-extractor';
import { DocumentProcessorTextExtractorService } from '../text-extraction/document-processor-text-extractor.service';
import { documentProcessorConfig } from '../text-extraction/document-processor.config';
import { jobQueueConfig } from './job-queue.config';

/**
 * Owns the BullMQ Worker for the document-processor handoff queue (see
 * document-processor-handoff-queue.service.ts) — a separate, process-local worker from
 * job-worker.ts's scraper worker, with concurrency > 1 since document-processor jobs
 * don't contend for VbplClientService's shared browser/page lock the
 * scraper jobs do.
 *
 * Calls DocumentProcessorTextExtractorService directly (the concrete class,
 * not the DOCUMENT_TEXT_EXTRACTOR token) — that token resolves to
 * DocumentProcessorHandoffQueueService itself (see document-processor-handoff-queue.module.ts),
 * so injecting it here would recursively re-submit every job to this same
 * queue instead of ever actually calling document-processor.
 */
@Injectable()
export class DocumentProcessorHandoffWorkerService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(
    DocumentProcessorHandoffWorkerService.name,
  );
  private worker: Worker<
    DocumentTextExtractionInput,
    ExtractedDocumentText
  > | null = null;

  constructor(
    @Inject(jobQueueConfig.KEY)
    private readonly jobQueueCfg: ConfigType<typeof jobQueueConfig>,
    @Inject(documentProcessorConfig.KEY)
    private readonly documentProcessorCfg: ConfigType<
      typeof documentProcessorConfig
    >,
    private readonly rawExtractor: DocumentProcessorTextExtractorService,
  ) {}

  onModuleInit(): void {
    this.worker = new Worker<
      DocumentTextExtractionInput,
      ExtractedDocumentText
    >(
      this.documentProcessorCfg.queueName,
      (job: Job<DocumentTextExtractionInput>) =>
        this.rawExtractor.extractText(job.data),
      {
        connection: this.jobQueueCfg.redis,
        concurrency: this.documentProcessorCfg.workerConcurrency,
      },
    );

    this.worker.on('failed', (job, err) => {
      this.logger.error(
        `document-processor handoff job ${job?.id} (${job?.data.citation}) failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }
}
