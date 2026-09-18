import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { CongbaoDocumentRepository } from '../persistence/congbao-document.repository';
import { DocumentRepository } from '../persistence/document.repository';
import {
  DocumentNodeRepository,
  NodeSyncRejectedError,
} from '../persistence/document-node.repository';
import { PipelineLogService } from '../pipeline-log/pipeline-log.service';
import { ReferenceExtractionService } from '../reference-extraction/reference-extraction.service';
import { CongbaoClientService } from './congbao-client.service';
import { CongbaoDiscoveryService } from './congbao-discovery.service';
import { parseCongbaoDocument } from './congbao.parser';

export interface SyncCongbaoDocumentResult {
  documentId: string | null;
  changed: boolean;
  skippedReason?: string;
  hasFullText: boolean;
  /** See crawl.service.ts's SyncDocumentResult for what this gates. */
  nodeSyncOutcome?: 'synced' | 'empty';
}

/**
 * Orchestrates a congbao.chinhphu.vn document sync — mirrors
 * chinhphu-crawl.service.ts's syncDocument shape closely, with two real
 * differences: (1) congbao DOES have a curated relations graph (11
 * categories, see congbao.parser.ts), unlike vanban.chinhphu.vn's permanent
 * zero-relations gap, so this calls DocumentRepository.upsertRelations
 * directly — the "one real reuse point" from Phase 2 of
 * docs/plan/stage-a-implementation-plan.md, not a third relation-writer;
 * (2) congbao's text extraction is deterministic PDF/DOCX parsing done
 * inline by CongbaoClientService itself, not a pluggable OCR/VLM port, so
 * there is no DOCUMENT_TEXT_EXTRACTOR-style dependency here at all.
 *
 * Same transactional Gate 3 treatment as crawl.service.ts/
 * chinhphu-crawl.service.ts (Phase 1) — a "cấu trúc lạ" reject must leave
 * zero document/document_node rows, so upsertDocument -> upsertRelations ->
 * syncNodes all run inside one transaction, with a NodeSyncRejectedError
 * thrown from the node-sync step rolling back the whole thing.
 */
@Injectable()
export class CongbaoCrawlService {
  private readonly logger = new Logger(CongbaoCrawlService.name);

  constructor(
    private readonly client: CongbaoClientService,
    private readonly repo: CongbaoDocumentRepository,
    private readonly documentRepo: DocumentRepository,
    private readonly nodeRepo: DocumentNodeRepository,
    private readonly pipelineLog: PipelineLogService,
    private readonly discovery: CongbaoDiscoveryService,
    private readonly referenceExtraction: ReferenceExtractionService,
  ) {}

  /** See crawl.service.ts's syncDocument for why `force`/`runId` are optional — same reasoning, added for the citation cascade. */
  async syncDocument(
    url: string,
    force = false,
    runId: string = randomUUID(),
  ): Promise<SyncCongbaoDocumentResult> {
    const raw = await this.client.fetchDocumentPage(url);
    const parsed = parseCongbaoDocument(raw);

    try {
      const result = await this.repo.getDb().transaction(async (tx) => {
        const repo = this.repo.withTx(tx);
        const documentRepo = this.documentRepo.withTx(tx);
        const nodeRepo = this.nodeRepo.withTx(tx);

        const { documentId, changed, skippedReason } =
          await repo.upsertDocument(parsed, force);
        if (!documentId) {
          this.logger.warn(`Skipping ${url} — ${skippedReason}`);
          return {
            documentId: null,
            changed: false,
            skippedReason,
            hasFullText: false,
          };
        }

        await documentRepo.upsertRelations(documentId, {
          relations: parsed.relations,
        });

        let nodeSyncOutcome: 'synced' | 'empty' | undefined;
        if (parsed.fullText !== null) {
          try {
            const syncResult = await nodeRepo.syncNodes(
              documentId,
              { fullText: parsed.fullText },
              changed,
            );
            if (syncResult.outcome === 'rejected') {
              throw new NodeSyncRejectedError(syncResult.reason);
            }
            nodeSyncOutcome = syncResult.outcome;
          } catch (err) {
            if (err instanceof NodeSyncRejectedError) throw err;
            // A malformed body shouldn't roll back the already-successful
            // document upsert — same per-document resilience as
            // crawl.service.ts's syncDocument.
            this.logger.warn(
              `Failed to build document_node tree for ${url}: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }

        return {
          documentId,
          changed,
          hasFullText: parsed.fullText !== null,
          nodeSyncOutcome,
        };
      });

      if (result.documentId && result.nodeSyncOutcome === 'synced') {
        try {
          await this.referenceExtraction.extractAndPersist(
            result.documentId,
            parsed.attributes.citation,
          );
        } catch (err) {
          this.logger.warn(
            `Stage C reference extraction failed for ${url}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      return result;
    } catch (err) {
      if (err instanceof NodeSyncRejectedError) {
        this.logger.warn(`Rejected ${url} — ${err.reason}`);
        await this.pipelineLog.log({
          citation: parsed.attributes.citation,
          title: parsed.title,
          source: 'congbao.chinhphu.vn',
          stage: 'gate3',
          outcome: 'rejected',
          reason: err.reason,
          runId,
        });
        return {
          documentId: null,
          changed: false,
          skippedReason: err.reason,
          hasFullText: false,
        };
      }
      throw err;
    }
  }

  /**
   * Resolves a bare citation to a congbao.chinhphu.vn URL via
   * CongbaoDiscoveryService's binary search, then syncs it — the congbao
   * leg of DocumentSyncCascadeService.syncByCitation (tried between vbpl.vn
   * and vanban.chinhphu.vn).
   */
  async syncDocumentByCitation(
    input: { citation: string; issuingYear?: string },
    force = false,
    runId: string = randomUUID(),
  ): Promise<
    { found: true; result: SyncCongbaoDocumentResult } | { found: false }
  > {
    const url = await this.discovery.resolveCitationUrl(
      input.citation,
      input.issuingYear ? Number(input.issuingYear) : undefined,
    );
    if (!url) return { found: false };
    const result = await this.syncDocument(url, force, runId);
    return { found: true, result };
  }
}
