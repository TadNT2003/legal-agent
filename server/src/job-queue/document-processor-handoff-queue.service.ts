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

interface PollStop {
  done: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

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
  /**
   * How often extractText re-reads the job's state itself, alongside the
   * QueueEvents wait. QueueEvents listens on one long-lived blocking Redis
   * connection; once that connection silently died (test stack, 2026-12-14,
   * after the host's Redis clients all reconnected) every waitUntilFinished
   * hung until DOCUMENT_PROCESSOR_TIMEOUT_MS (3 h there) even though the
   * handoff job had completed within seconds. Polling the job hash cannot
   * miss a terminal state the way a pub/sub-style event can.
   */
  statePollMs = 30_000;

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
    const stop: PollStop = { done: false };
    try {
      return await Promise.race([
        job.waitUntilFinished(
          this.queueEvents,
          this.documentProcessorCfg.timeoutMs,
        ),
        this.pollUntilFinished(String(job.id), input.citation, stop),
      ]);
    } finally {
      stop.done = true;
      clearTimeout(stop.timer);
    }
  }

  /**
   * Resolves with the job's return value once its stored state is
   * `completed`, rejects once it is `failed` (BullMQ only reaches that
   * after the last attempt; retries sit in `delayed`/`waiting`). Never
   * settles after `stop.done`, so the losing side of the race stays quiet.
   */
  private async pollUntilFinished(
    jobId: string,
    citation: string,
    stop: PollStop,
  ): Promise<ExtractedDocumentText> {
    for (;;) {
      // A cleared timer leaves this promise pending for good, which is what
      // the losing side of the race should do.
      await new Promise((resolve) => {
        stop.timer = setTimeout(resolve, this.statePollMs);
      });
      if (stop.done) return new Promise<never>(() => undefined);
      let state: string;
      let job: Awaited<ReturnType<typeof this.queue.getJob>>;
      try {
        job = await this.queue.getJob(jobId);
        if (!job) continue;
        state = await job.getState();
      } catch {
        continue; // transient Redis error: the next tick retries
      }
      if (stop.done) return new Promise<never>(() => undefined);
      if (state === 'completed') {
        this.logger.warn(
          `Handoff job ${jobId} for "${citation}" completed but its QueueEvents completion was not received; took the result from the job's stored state`,
        );
        return job.returnvalue;
      }
      if (state === 'failed') {
        throw new Error(job.failedReason || `handoff job ${jobId} failed`);
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.queueEvents.close();
    await this.queue.close();
  }
}
