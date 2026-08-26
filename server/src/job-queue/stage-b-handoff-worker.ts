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
import { StageBDocumentTextExtractorService } from '../text-extraction/stage-b-document-text-extractor.service';
import { stageBConfig } from '../text-extraction/stage-b.config';
import { jobQueueConfig } from './job-queue.config';

/**
 * Owns the BullMQ Worker for the Stage B handoff queue (see
 * stage-b-handoff-queue.service.ts) — a separate, process-local worker from
 * job-worker.ts's scraper worker, with concurrency > 1 since Stage B jobs
 * don't contend for VbplClientService's shared browser/page lock the
 * scraper jobs do.
 *
 * Calls StageBDocumentTextExtractorService directly (the concrete class,
 * not the DOCUMENT_TEXT_EXTRACTOR token) — that token resolves to
 * StageBHandoffQueueService itself (see stage-b-handoff-queue.module.ts),
 * so injecting it here would recursively re-submit every job to this same
 * queue instead of ever actually calling Stage B.
 */
@Injectable()
export class StageBHandoffWorkerService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(StageBHandoffWorkerService.name);
  private worker: Worker<
    DocumentTextExtractionInput,
    ExtractedDocumentText
  > | null = null;

  constructor(
    @Inject(jobQueueConfig.KEY)
    private readonly jobQueueCfg: ConfigType<typeof jobQueueConfig>,
    @Inject(stageBConfig.KEY)
    private readonly stageBCfg: ConfigType<typeof stageBConfig>,
    private readonly rawExtractor: StageBDocumentTextExtractorService,
  ) {}

  onModuleInit(): void {
    this.worker = new Worker<
      DocumentTextExtractionInput,
      ExtractedDocumentText
    >(
      this.stageBCfg.queueName,
      (job: Job<DocumentTextExtractionInput>) =>
        this.rawExtractor.extractText(job.data),
      {
        connection: this.jobQueueCfg.redis,
        concurrency: this.stageBCfg.workerConcurrency,
      },
    );

    this.worker.on('failed', (job, err) => {
      this.logger.error(
        `Stage B handoff job ${job?.id} (${job?.data.citation}) failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }
}
