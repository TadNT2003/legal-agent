import { Module } from '@nestjs/common';
import { PipelineLogService } from './pipeline-log.service';

/**
 * pipelineLogConfig is registered globally in app.module.ts (same pattern as
 * every other config namespace here), so no local ConfigModule.forFeature()
 * is needed — mirrors job-queue.module.ts's own comment on jobQueueConfig.
 */
@Module({
  providers: [PipelineLogService],
  exports: [PipelineLogService],
})
export class PipelineLogModule {}
