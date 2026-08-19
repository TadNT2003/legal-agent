import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { mkdir, appendFile } from 'fs/promises';
import { join } from 'path';
import { pipelineLogConfig } from './pipeline-log.config';
import type { PipelineLogEvent } from './pipeline-event.interface';

/**
 * One shared JSON Lines file (log/stage-a-events.jsonl) that every Stage A
 * gate/reject/error logs through — see
 * docs/proposal/scraping-pipeline-stage-a-design.md. Append-only was chosen
 * over a single JSON array specifically because it survives a mid-run crash
 * without corrupting prior entries, same reasoning as
 * LawManifestService/law-download.config.ts's own log/manifest split.
 *
 * `writeQueue` is a chained promise serializing concurrent `log()` calls so
 * lines from overlapping syncs never interleave mid-write. A failed append
 * is logged and swallowed rather than rejecting the caller or poisoning the
 * chain — this log is best-effort observability, not something a gate's own
 * outcome should depend on.
 */
@Injectable()
export class PipelineLogService implements OnModuleInit {
  private readonly logger = new Logger(PipelineLogService.name);
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    @Inject(pipelineLogConfig.KEY)
    private readonly config: ConfigType<typeof pipelineLogConfig>,
  ) {}

  async onModuleInit(): Promise<void> {
    await mkdir(this.config.dir, { recursive: true });
  }

  private get filePath(): string {
    return join(this.config.dir, `${this.config.fileNamePrefix}.jsonl`);
  }

  log(event: Omit<PipelineLogEvent, 'timestamp'>): Promise<void> {
    const line =
      JSON.stringify({
        ...event,
        timestamp: new Date().toISOString(),
      } satisfies PipelineLogEvent) + '\n';

    const attempt = this.writeQueue.then(() => appendFile(this.filePath, line));
    const settled = attempt.catch((err) => {
      this.logger.error(
        `Failed to append pipeline log event: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
    this.writeQueue = settled;
    return settled;
  }
}
