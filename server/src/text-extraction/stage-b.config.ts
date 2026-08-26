import { registerAs } from '@nestjs/config';
import { resolve } from 'path';

/**
 * Connection info for the separate Stage B document-processing service
 * (Python/FastAPI, OCR/VLM extraction — see
 * docs/proposal/scraping-pipeline-stage-a-design.md) plus the local
 * download scratch space Stage A hands it raw files through. `tempDir` is a
 * project-root `temp/` dir, not under `server/` — same
 * resolve(process.cwd(), ...) idiom as pipelineLogConfig's `../log`
 * default, since process.cwd() is `server/` in dev.
 */
export const stageBConfig = registerAs('stageB', () => ({
  baseUrl: process.env.STAGE_B_BASE_URL ?? 'http://localhost:8000',
  // Stage B jobs are minutes-long VLM runs, not sub-second scrapes (see
  // text-processing-pipeline-verification.md's cost asymmetry section) — the
  // default bounds a single document's Stage B round trip, not a whole batch.
  timeoutMs: parseInt(process.env.STAGE_B_TIMEOUT_MS ?? '600000', 10),
  pollIntervalMs: parseInt(process.env.STAGE_B_POLL_INTERVAL_MS ?? '5000', 10),
  tempDir: resolve(process.cwd(), process.env.STAGE_B_TEMP_DIR ?? '../temp'),
  // The stage-b-handoff BullMQ queue's own name (see
  // job-queue/stage-b-handoff-queue.service.ts) — reuses jobQueueConfig's
  // Redis connection since it's the same shared instance, just a distinct
  // queue kept separate from the scraper's browser-lock-bound one.
  queueName: 'stage-b-handoff',
  // Stage B jobs don't contend for a shared browser/page lock the way
  // job-worker.ts's scraper jobs do, so more than one can run concurrently
  // in this process without any resource contention risk.
  workerConcurrency: parseInt(
    process.env.STAGE_B_WORKER_CONCURRENCY ?? '2',
    10,
  ),
}));
