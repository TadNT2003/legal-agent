import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { DocumentRepository } from '../persistence/document.repository';
import { PipelineLogService } from '../pipeline-log/pipeline-log.service';
import { DocumentLevelHealService } from '../reference-healing/document-level-heal.service';
import { CrawlService, type SyncDocumentResult } from './crawl.service';
import {
  ChinhPhuCrawlService,
  type SyncChinhPhuDocumentResult,
} from './chinhphu-crawl.service';
import {
  CongbaoCrawlService,
  type SyncCongbaoDocumentResult,
} from './congbao-crawl.service';
import type { CascadeSyncDocumentDto } from './dto/cascade-sync-document.dto';

export type CascadeSource =
  'vbpl.vn' | 'congbao.chinhphu.vn' | 'vanban.chinhphu.vn';

const CASCADE_SOURCES: CascadeSource[] = [
  'vbpl.vn',
  'congbao.chinhphu.vn',
  'vanban.chinhphu.vn',
];

export type CascadeSyncResult =
  | { source: 'vbpl.vn'; result: SyncDocumentResult }
  | { source: 'congbao.chinhphu.vn'; result: SyncCongbaoDocumentResult }
  | { source: 'vanban.chinhphu.vn'; result: SyncChinhPhuDocumentResult }
  | {
      source: null;
      outcome: 'not_found';
      attemptedSources: CascadeSource[];
      errors: Array<{ source: CascadeSource; error: string }>;
    }
  | { source: null; outcome: 'blocked_by_gate0'; reason: string };

export interface CascadeSyncBatchSummary {
  totalCitations: number;
  synced: number;
  skipped: number;
  notFound: number;
  healedReferences: number;
  errors: Array<{ citation: string; error: string }>;
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Composes the three already-independently-proven per-source sync paths
 * (CrawlService/CongbaoCrawlService/ChinhPhuCrawlService, each Gate-3-safe
 * since Phase 1) into the one citation-driven cascade
 * docs/plan/stage-a-implementation-plan.md's Phase 3 describes: vbpl.vn ->
 * congbao.chinhphu.vn -> vanban.chinhphu.vn, stopping at the first source
 * where discovery finds a matching document.
 *
 * "Stops at first hit" means discovery found a URL, not that the sync
 * itself succeeded cleanly — a hitting source's own result (including its
 * `skippedReason`, e.g. a Gate-3 reject or content-collision skip) is
 * returned as-is, never treated as a reason to keep falling through to the
 * next source. The one exception is a Gate-3 reject of congbao's text (see
 * SyncCongbaoDocumentResult.rejectedAtGate3): vanban.chinhphu.vn is still
 * tried, and congbao's reject is returned only if vanban misses too.
 *
 * A source that *throws* (a real outage, not a clean miss) is caught,
 * logged, and treated as a fall-through — so a terminal "not_found" only
 * ever means "checked all three, genuinely absent," never "one site was
 * down." The error is still surfaced in the terminal result's `errors`
 * array so a caller (especially the batch job) can tell the two apart.
 */
@Injectable()
export class DocumentSyncCascadeService {
  private readonly logger = new Logger(DocumentSyncCascadeService.name);

  constructor(
    private readonly vbplCrawl: CrawlService,
    private readonly congbaoCrawl: CongbaoCrawlService,
    private readonly chinhPhuCrawl: ChinhPhuCrawlService,
    private readonly documentRepo: DocumentRepository,
    private readonly pipelineLog: PipelineLogService,
    private readonly documentLevelHeal: DocumentLevelHealService,
  ) {}

  async syncByCitation(
    input: CascadeSyncDocumentDto,
    runId: string = randomUUID(),
  ): Promise<CascadeSyncResult> {
    const gate = await this.documentRepo.checkCitationGate(input.citation);
    if (gate.blocked) {
      await this.pipelineLog.log({
        citation: input.citation,
        title: '',
        source: 'cascade',
        stage: 'gate0',
        outcome: 'skipped',
        reason: gate.reason ?? null,
        runId,
      });
      return {
        source: null,
        outcome: 'blocked_by_gate0',
        reason: gate.reason!,
      };
    }

    const force = input.force ?? false;
    const errors: Array<{ source: CascadeSource; error: string }> = [];

    try {
      const vbpl = await this.vbplCrawl.syncDocumentByCitation(
        input,
        force,
        runId,
      );
      if (vbpl.found) return { source: 'vbpl.vn', result: vbpl.result };
      await this.logFallback('vbpl.vn', input.citation, runId);
    } catch (err) {
      await this.logError('vbpl.vn', input.citation, err, errors, runId);
    }

    let congbaoRejected: SyncCongbaoDocumentResult | null = null;
    try {
      const congbao = await this.congbaoCrawl.syncDocumentByCitation(
        input,
        force,
        runId,
      );
      if (congbao.found && !congbao.result.rejectedAtGate3) {
        return { source: 'congbao.chinhphu.vn', result: congbao.result };
      }
      if (congbao.found) {
        congbaoRejected = congbao.result;
        await this.logFallback(
          'congbao.chinhphu.vn',
          input.citation,
          runId,
          `congbao.chinhphu.vn's text was rejected at Gate 3 (${congbao.result.skippedReason}) — trying the next source`,
        );
      } else {
        await this.logFallback('congbao.chinhphu.vn', input.citation, runId);
      }
    } catch (err) {
      await this.logError(
        'congbao.chinhphu.vn',
        input.citation,
        err,
        errors,
        runId,
      );
    }

    try {
      const vanban = await this.chinhPhuCrawl.syncDocumentByCitation(
        input,
        force,
        runId,
      );
      if (vanban.found) {
        return { source: 'vanban.chinhphu.vn', result: vanban.result };
      }
      await this.logFallback('vanban.chinhphu.vn', input.citation, runId);
    } catch (err) {
      await this.logError(
        'vanban.chinhphu.vn',
        input.citation,
        err,
        errors,
        runId,
      );
    }

    if (congbaoRejected) {
      return { source: 'congbao.chinhphu.vn', result: congbaoRejected };
    }

    await this.pipelineLog.log({
      citation: input.citation,
      title: '',
      source: 'cascade',
      stage: 'gate0',
      outcome: 'not_found',
      reason: errors.length
        ? `all 3 sources missed; ${errors.length} error(s)`
        : null,
      runId,
    });
    return {
      source: null,
      outcome: 'not_found',
      attemptedSources: CASCADE_SOURCES,
      errors,
    };
  }

  private async logFallback(
    source: CascadeSource,
    citation: string,
    runId: string,
    reason = `${source} did not find "${citation}" — falling through to the next source`,
  ): Promise<void> {
    await this.pipelineLog.log({
      citation,
      title: '',
      source,
      stage: 'gate0',
      outcome: 'fallback_triggered',
      reason,
      runId,
    });
  }

  private async logError(
    source: CascadeSource,
    citation: string,
    err: unknown,
    errors: Array<{ source: CascadeSource; error: string }>,
    runId: string,
  ): Promise<void> {
    const message = errMsg(err);
    errors.push({ source, error: message });
    this.logger.warn(
      `${source} discovery/sync errored for "${citation}": ${message}`,
    );
    await this.pipelineLog.log({
      citation,
      title: '',
      source,
      stage: 'gate0',
      outcome: 'error',
      reason: message,
      runId,
    });
  }

  /**
   * Mirrors CrawlService.syncDocumentsBatch's own per-item try/catch +
   * unconditional onProgress + trailing dangling-reference heal pattern —
   * see that method's doc comment.
   */
  async syncByCitationsBatch(
    citations: CascadeSyncDocumentDto[],
    options?: { onProgress?: (processed: number, total: number) => void },
  ): Promise<CascadeSyncBatchSummary> {
    const summary: CascadeSyncBatchSummary = {
      totalCitations: citations.length,
      synced: 0,
      skipped: 0,
      notFound: 0,
      healedReferences: 0,
      errors: [],
    };

    for (let i = 0; i < citations.length; i++) {
      const item = citations[i];
      try {
        const result = await this.syncByCitation(item);
        if (result.source === null) {
          if (result.outcome === 'not_found') {
            summary.notFound += 1;
          } else {
            summary.skipped += 1;
          }
        } else if (result.result.skippedReason) {
          summary.skipped += 1;
        } else {
          summary.synced += 1;
        }
      } catch (err) {
        summary.errors.push({ citation: item.citation, error: errMsg(err) });
      }
      options?.onProgress?.(i + 1, citations.length);
    }

    // Stage D1 (reference-healing/): heals from target_citation, not a regex
    // over raw_citation_text.
    summary.healedReferences = (
      await this.documentLevelHeal.heal()
    ).healedReferences;
    return summary;
  }
}
