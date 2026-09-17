import { registerAs } from '@nestjs/config';
import { resolve } from 'path';

/**
 * Connection info for the separate document-processor service
 * (Python/FastAPI, OCR/VLM extraction — see
 * docs/proposal/scraping-pipeline-stage-a-design.md) plus the local
 * download scratch space Stage A hands it raw files through. `tempDir` is a
 * project-root `temp/` dir, not under `server/` — same
 * resolve(process.cwd(), ...) idiom as pipelineLogConfig's `../log`
 * default, since process.cwd() is `server/` in dev.
 */
export const documentProcessorConfig = registerAs('documentProcessor', () => ({
  baseUrl: process.env.DOCUMENT_PROCESSOR_BASE_URL ?? 'http://localhost:8000',
  // document-processor jobs are minutes-long VLM runs, not sub-second scrapes (see
  // text-processing-pipeline-verification.md's cost asymmetry section) — the
  // default bounds a single document's document-processor round trip, not a whole batch.
  timeoutMs: parseInt(
    process.env.DOCUMENT_PROCESSOR_TIMEOUT_MS ?? '600000',
    10,
  ),
  pollIntervalMs: parseInt(
    process.env.DOCUMENT_PROCESSOR_POLL_INTERVAL_MS ?? '5000',
    10,
  ),
  tempDir: resolve(
    process.cwd(),
    process.env.DOCUMENT_PROCESSOR_TEMP_DIR ?? '../temp',
  ),
  // The document-processor-handoff BullMQ queue's own name (see
  // job-queue/document-processor-handoff-queue.service.ts) — reuses jobQueueConfig's
  // Redis connection since it's the same shared instance, just a distinct
  // queue kept separate from the scraper's browser-lock-bound one.
  queueName: 'document-processor-handoff',
  // document-processor jobs don't contend for a shared browser/page lock the way
  // job-worker.ts's scraper jobs do, so more than one can run concurrently
  // in this process without any resource contention risk.
  workerConcurrency: parseInt(
    process.env.DOCUMENT_PROCESSOR_WORKER_CONCURRENCY ?? '2',
    10,
  ),
}));
