import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Queue, QueueEvents } from 'bullmq';
import type {
  DocumentTextExtractionInput,
  DocumentTextExtractor,
  ExtractedDocumentText,
} from '../crawl/document-text-extractor';
import { documentProcessorConfig } from '../text-extraction/document-processor.config';
import { jobQueueConfig } from './job-queue.config';

/**
 * A second, independent BullMQ queue dedicated to the document-processor handoff —
 * kept separate from job-queue.service.ts's scraper queue (see
 * job-queue.module.ts's own comment on why that one is browser-lock-bound
 * at concurrency 1) because document-processor jobs are a completely different unit of
 * work: minutes-long VLM calls with a probabilistic ~6% transient-failure
 * rate (docs/proposal/text-processing-pipeline-verification.md), not a
 * Playwright/HTTP scrape — see docs/plan/stage-a-implementation-plan.md
 * Phase 4, decision 3.
 *
 * Implements DocumentTextExtractor directly so it can be bound under the
 * DOCUMENT_TEXT_EXTRACTOR token as-is (see document-processor-handoff-queue.module.ts)
 * — a caller (CrawlService/ChinhPhuCrawlService) injects the same token it
 * always has and gets retry/backoff for free, with no idea a queue sits
 * behind it. `extractText` submits one job and awaits its terminal result,
 * so POST /crawl/citation's own synchronous HTTP contract is unchanged —
 * this queue is purely internal resilience, not a fire-and-poll job the way
 * /jobs/:jobId is for batch operations.
 */
@Injectable()
export class DocumentProcessorHandoffQueueService
  implements DocumentTextExtractor, OnModuleDestroy
{
  private readonly logger = new Logger(
    DocumentProcessorHandoffQueueService.name,
  );
  readonly queue: Queue<DocumentTextExtractionInput, ExtractedDocumentText>;
  private readonly queueEvents: QueueEvents;

  constructor(
    @Inject(jobQueueConfig.KEY)
    private readonly jobQueueCfg: ConfigType<typeof jobQueueConfig>,
    @Inject(documentProcessorConfig.KEY)
    private readonly documentProcessorCfg: ConfigType<
      typeof documentProcessorConfig
    >,
  ) {
    this.queue = new Queue(this.documentProcessorCfg.queueName, {
      connection: this.jobQueueCfg.redis,
    });
    this.queueEvents = new QueueEvents(this.documentProcessorCfg.queueName, {
      connection: this.jobQueueCfg.redis,
    });
  }

  async extractText(
    input: DocumentTextExtractionInput,
  ): Promise<ExtractedDocumentText> {
    const job = await this.queue.add('extract', input, {
      // Retries here are for document-processor's own confirmed ~6% probabilistic
      // transient-timeout rate on table-dense pages (same doc fails once,
      // passes on retry) — not for a genuinely rejected/malformed document,
      // which the worker returns as a normal (non-throwing) result, see
      // document-processor-handoff-worker.ts.
      attempts: 3,
      backoff: { type: 'exponential', delay: 10000 },
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 50 },
    });
    this.logger.log(
      `Submitted document-processor handoff job ${job.id} for "${input.citation}"`,
    );
    return job.waitUntilFinished(
      this.queueEvents,
      this.documentProcessorCfg.timeoutMs,
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.queueEvents.close();
    await this.queue.close();
  }
}
