import { registerAs } from '@nestjs/config';
import { resolve } from 'path';

/**
 * Backing store for the shared Stage A JSON Lines event log (see
 * pipeline-log.service.ts). Deliberately a project-root `log/` dir, not
 * under `server/` — same `resolve(process.cwd(), ...)` idiom as
 * lawDownloadConfig's `../laws` default, since `process.cwd()` is `server/`
 * in dev.
 */
export const pipelineLogConfig = registerAs('pipelineLog', () => ({
  dir: resolve(process.cwd(), process.env.PIPELINE_LOG_DIR ?? '../log'),
  fileNamePrefix: 'stage-a-events',
}));
