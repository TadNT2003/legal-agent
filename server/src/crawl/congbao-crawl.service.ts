import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { CongbaoDocumentRepository } from '../persistence/congbao-document.repository';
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
  /**
   * Set when Gate 3 rejected congbao's text. The cascade then still tries
   * vanban.chinhphu.vn: congbao's text is the PDF's own text layer, which a
   * scanned PDF doesn't really have (105/2023/QH15: 38 characters, just the
   * signature), while vanban's copy goes through Stage B OCR.
   */
  rejectedAtGate3?: true;
}

/**
 * Orchestrates a congbao.chinhphu.vn document sync — mirrors
 * chinhphu-crawl.service.ts's syncDocument shape closely. congbao's text
 * extraction is deterministic PDF/DOCX parsing done inline by
 * CongbaoClientService itself, not a pluggable OCR/VLM port, so there is no
 * DOCUMENT_TEXT_EXTRACTOR-style dependency here at all. Relation extraction
 * (congbao's own curated 11-category graph, congbao.parser.ts) used to be
 * written here via DocumentRepository.upsertRelations — removed along with
 * that whole deterministic write path once Stage C
 * (docs/plan/reference-extraction-plan.vi.md) became the sole source of
 * document_reference rows; ReferenceExtractionService below replaces it.
 *
 * Same transactional Gate 3 treatment as crawl.service.ts/
 * chinhphu-crawl.service.ts — a "cấu trúc lạ" reject must leave zero
 * document/document_node rows, so upsertDocument -> syncNodes both run
 * inside one transaction, with a NodeSyncRejectedError thrown from the
 * node-sync step rolling back the whole thing.
 */
@Injectable()
export class CongbaoCrawlService {
  private readonly logger = new Logger(CongbaoCrawlService.name);

  constructor(
    private readonly client: CongbaoClientService,
    private readonly repo: CongbaoDocumentRepository,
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

    let anomalies: string[] = [];
    try {
      const result = await this.repo.getDb().transaction(async (tx) => {
        const repo = this.repo.withTx(tx);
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
            if (syncResult.outcome === 'synced') {
              anomalies = syncResult.anomalies;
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

      if (result.documentId && anomalies.length > 0) {
        this.logger.warn(
          `Suspect node tree for ${url}: ${anomalies.join('; ')}`,
        );
        await this.pipelineLog.log({
          citation: parsed.attributes.citation,
          title: parsed.title,
          source: 'congbao.chinhphu.vn',
          stage: 'gate3',
          outcome: 'flagged',
          reason: anomalies.join('; '),
          runId,
        });
      }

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
          rejectedAtGate3: true,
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
