import {
  BadGatewayException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { ParsedLawDocument } from '../download/parsed-law-document.interface';
import { VanBanChinhPhuClientService } from '../download/vanban-chinh-phu-client.service';
import { parseDocumentDetailPage } from '../download/vanban-chinh-phu.parser';
import { ChinhPhuDocumentRepository } from '../persistence/chinhphu-document.repository';
import {
  DocumentNodeRepository,
  NodeSyncRejectedError,
} from '../persistence/document-node.repository';
import { PipelineLogService } from '../pipeline-log/pipeline-log.service';
import { DocumentDownloadService } from '../text-extraction/document-download.service';
import { ReferenceExtractionService } from '../reference-extraction/reference-extraction.service';
import { ChinhPhuSearchService } from './chinhphu-search.service';
import { parseChinhPhuDocument } from './chinhphu.parser';
import {
  DOCUMENT_TEXT_EXTRACTOR,
  type DocumentTextExtractor,
  type ExtractedDocumentText,
} from './document-text-extractor';

export interface SyncChinhPhuDocumentResult {
  documentId: string | null;
  changed: boolean;
  skippedReason?: string;
  hasFullText: boolean;
  /** See crawl.service.ts's SyncDocumentResult for what this gates. */
  nodeSyncOutcome?: 'synced' | 'empty';
}

/**
 * Orchestrates a vanban.chinhphu.vn document sync — a supplementary source
 * alongside crawl/'s vbpl.vn (the primary source, see
 * docs/plan/law-index-plan.md's Context section on why). Mirrors
 * crawl/crawl.service.ts's syncDocument shape, minus what permanently
 * doesn't apply here: no relations/lược đồ (vanban.chinhphu.vn has no
 * curated relationship graph, ever). Unlike vbpl.vn's Gate-2-gated
 * fallback, vanban.chinhphu.vn never has a server-rendered "Nội dung" tab
 * at all — its attachments always go through document-processor unconditionally (see
 * extractViaDocumentProcessor), downloading raw bytes first
 * (text-extraction/document-download.service.ts) and calling
 * DOCUMENT_TEXT_EXTRACTOR, which — since
 * docs/plan/stage-a-implementation-plan.md Phase 4 — resolves to the Stage
 * B handoff queue (job-queue/document-processor-handoff-queue.service.ts), not a bare
 * in-process call.
 */
@Injectable()
export class ChinhPhuCrawlService {
  private readonly logger = new Logger(ChinhPhuCrawlService.name);

  constructor(
    private readonly client: VanBanChinhPhuClientService,
    @Inject(DOCUMENT_TEXT_EXTRACTOR)
    private readonly textExtractor: DocumentTextExtractor,
    private readonly repo: ChinhPhuDocumentRepository,
    private readonly nodeRepo: DocumentNodeRepository,
    private readonly pipelineLog: PipelineLogService,
    private readonly chinhPhuSearch: ChinhPhuSearchService,
    private readonly downloadService: DocumentDownloadService,
    private readonly referenceExtraction: ReferenceExtractionService,
  ) {}

  /**
   * vanban.chinhphu.vn never has server-rendered full text (see this
   * module's own doc comment) — its attachments always go to document-processor
   * unconditionally, no Gate-2-style trust decision needed the way
   * vbpl.vn's does (see crawl.service.ts's resolveGate2). `raw.fileUrls`
   * empty means genuinely nothing to extract (stays metadata_only, as
   * before); a download/extraction failure is caught and reported as
   * `status: 'error'` rather than aborting the whole sync.
   */
  private async extractViaDocumentProcessor(
    raw: ParsedLawDocument,
    runId: string,
  ): Promise<ExtractedDocumentText> {
    if (raw.fileUrls.length === 0) {
      return {
        fullText: null,
        extractionMethod: null,
        status: 'ok',
        reason: null,
        pageProvenance: [],
      };
    }

    try {
      const localFilePaths = await this.downloadService.downloadAll(
        raw.citation,
        raw.title,
        raw.fileUrls,
        this.client,
      );
      const extracted = await this.textExtractor.extractText({
        citation: raw.citation,
        title: raw.title,
        sourceUrl: raw.sourceUrl,
        localFilePaths,
      });
      if (extracted.status !== 'ok') {
        await this.pipelineLog.log({
          citation: raw.citation,
          title: raw.title,
          source: 'vanban.chinhphu.vn',
          stage: 'document-processor',
          outcome: extracted.status,
          reason: extracted.reason,
          runId,
        });
      }
      return extracted;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `document-processor handoff failed for ${raw.sourceUrl}: ${message}`,
      );
      await this.pipelineLog.log({
        citation: raw.citation,
        title: raw.title,
        source: 'vanban.chinhphu.vn',
        stage: 'document-processor',
        outcome: 'error',
        reason: message,
        runId,
      });
      return {
        fullText: null,
        extractionMethod: null,
        status: 'error',
        reason: message,
        pageProvenance: [],
      };
    }
  }

  /** See crawl.service.ts's syncDocument for why `force`/`runId` are optional — same reasoning, added for the citation cascade. */
  async syncDocument(
    url: string,
    force = false,
    runId: string = randomUUID(),
  ): Promise<SyncChinhPhuDocumentResult> {
    const html = await this.client.fetchDocumentPage(url);
    const raw = parseDocumentDetailPage(html, url);
    if (!raw) {
      throw new BadGatewayException(
        `vanban.chinhphu.vn document page at ${url} has no recognizable "Số ký hiệu" — cannot index it.`,
      );
    }

    const extracted = await this.extractViaDocumentProcessor(raw, runId);
    const parsed = parseChinhPhuDocument(raw, extracted);

    let anomalies: string[] = [];
    try {
      // Same transactional treatment as crawl.service.ts's syncDocument —
      // Gate 3 must leave zero document/document_node rows on reject.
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
          source: 'vanban.chinhphu.vn',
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
          source: 'vanban.chinhphu.vn',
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
   * Resolves a bare citation to a vanban.chinhphu.vn URL via
   * ChinhPhuSearchService's keyword search, then syncs it — the
   * vanban.chinhphu.vn leg of DocumentSyncCascadeService.syncByCitation
   * (last resort in the fallback order).
   *
   * Unlike vbpl.vn's search, this source's client is plain cheerio (not
   * Playwright) with no known mojibake bug, so an exact `citation` string
   * match is safe here — a keyword search can return multiple/loose
   * matches, unlike vbpl.vn's number-scoped "so-hieu" search.
   */
  async syncDocumentByCitation(
    input: { citation: string; issuingYear?: string; issuingBody?: string },
    force = false,
    runId: string = randomUUID(),
  ): Promise<
    { found: true; result: SyncChinhPhuDocumentResult } | { found: false }
  > {
    const searchResult = await this.chinhPhuSearch.search({
      keyword: input.citation,
      issuingBody: input.issuingBody,
      issuedYear: input.issuingYear,
    });
    const matches = searchResult.items.filter(
      (item): item is typeof item & { sourceUrl: string } =>
        item.citation === input.citation && item.sourceUrl !== null,
    );
    if (matches.length === 0) return { found: false };
    if (matches.length > 1) {
      this.logger.warn(
        `vanban.chinhphu.vn search for "${input.citation}" returned ${matches.length} exact matches — using the first.`,
      );
    }
    const result = await this.syncDocument(matches[0].sourceUrl, force, runId);
    return { found: true, result };
  }
}
