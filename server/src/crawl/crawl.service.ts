import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { VbplClientService } from './vbpl-client.service';
import { VbplSitemapService } from './vbpl-sitemap.service';
import { parseVbplPage, parseVbplSearchPage } from './vbpl.parser';
import {
  detectDuplicateOrdinals,
  parseDocumentBody,
} from './document-node.parser';
import type {
  ParsedVbplDocument,
  VbplSearchFilters,
  VbplSearchResult,
  VbplSearchResultItem,
} from './vbpl-document.interface';
import {
  DOCUMENT_TEXT_EXTRACTOR,
  type DocumentTextExtractor,
} from './document-text-extractor';
import { DocumentRepository } from '../persistence/document.repository';
import {
  DocumentNodeRepository,
  NodeSyncRejectedError,
} from '../persistence/document-node.repository';
import { PipelineLogService } from '../pipeline-log/pipeline-log.service';
import { DocumentDownloadService } from '../text-extraction/document-download.service';
import { ReferenceExtractionService } from '../reference-extraction/reference-extraction.service';
import { DocumentLevelHealService } from '../reference-healing/document-level-heal.service';
import type { SearchSyncDocumentsDto } from './dto/search-sync-documents.dto';

export interface SyncDocumentResult {
  documentId: string | null;
  changed: boolean;
  skippedReason?: string;
  healedReferences: number;
  /** Set only on the path that actually ran Gate 3 (docs/plan/reference-extraction-plan.vi.md
   * §4b) — 'synced' gates the post-transaction Stage C call below; absent
   * (scope/citation-collision skip) or 'empty' (no full text) both mean
   * "don't run Stage C", same as an explicit 'rejected' would (that path
   * never reaches this field at all — see the catch block). */
  nodeSyncOutcome?: 'synced' | 'empty';
}

export interface UpdateDocumentByUrlResult {
  documentId: string;
  citationId: string;
  changed: boolean;
  healedReferences: number;
  /** See SyncDocumentResult's own comment on this field. */
  nodeSyncOutcome?: 'synced' | 'empty';
}

export interface UpdateDocumentByUrlError {
  message: string;
  citationId: string;
  url: string;
}

export interface SyncSummary {
  totalUrls: number;
  synced: number;
  skipped: number;
  healedReferences: number;
  errors: Array<{ url: string; error: string }>;
}

export interface BatchUpdateSummary {
  totalUrls: number;
  updated: number;
  unchanged: number;
  healedReferences: number;
  notFound: Array<{ url: string; citationId: string; message: string }>;
  errors: Array<{ url: string; error: string }>;
}

export interface SearchAndSyncSummary {
  total: number;
  page: number;
  pageSize: number;
  items: Array<
    VbplSearchResultItem & {
      syncResult:
        | { documentId: string; changed: boolean }
        | { skippedReason: string }
        | { error: string }
        | null;
    }
  >;
  synced: number;
  skipped: number;
  healedReferences: number;
  errors: Array<{ url: string; error: string }>;
}

/**
 * Reported by the batch/all/search-and-sync methods as each document
 * finishes, so the job-queue worker (see ../job-queue/job-worker.ts) can
 * relay it to BullMQ's job.updateProgress(). `total` is null when it isn't known
 * yet — syncAll without a `limit` discovers document URLs incrementally as
 * it walks the sitemap, so there's no true total until the run is already
 * finished (see syncAll's own comment).
 */
export type ProgressCallback = (
  processed: number,
  total: number | null,
) => void;

export interface ProgressOptions {
  onProgress?: ProgressCallback;
}

@Injectable()
export class CrawlService {
  private readonly logger = new Logger(CrawlService.name);

  constructor(
    private readonly sitemap: VbplSitemapService,
    private readonly client: VbplClientService,
    private readonly repo: DocumentRepository,
    private readonly nodeRepo: DocumentNodeRepository,
    private readonly pipelineLog: PipelineLogService,
    @Inject(DOCUMENT_TEXT_EXTRACTOR)
    private readonly textExtractor: DocumentTextExtractor,
    private readonly downloadService: DocumentDownloadService,
    private readonly referenceExtraction: ReferenceExtractionService,
    private readonly documentLevelHeal: DocumentLevelHealService,
  ) {}

  /** End-of-batch heal: Stage D1 (target_citation-based), returning the count. */
  private async healDangling(): Promise<number> {
    return (await this.documentLevelHeal.heal()).healedReferences;
  }

  /**
   * Gate 2 (docs/proposal/scraping-pipeline-stage-a-design.md §3) — only
   * meaningful on the vbpl.vn branch, since congbao/vanban never have a
   * server-rendered "Nội dung" tab to trust in the first place. Decides
   * whether to trust the scraped text as-is, or discard it and reconstruct
   * via document-processor from the "Văn bản gốc" scanned original — 1 of 2
   * conditions is enough:
   *
   *   1. dedupeOrdinal fired on a trial parse of the scraped text (a
   *      genuine Điều/Khoản collision, not a quoted citation — see
   *      detectDuplicateOrdinals's own doc comment for why quotes never
   *      trip it).
   *   2. fullText is null (no "Nội dung" tab at all) and an original
   *      scanned document is available to fall back to.
   *
   * Returns `parsed` unchanged when Gate 2 doesn't trigger (the common
   * case, and also the case where it "would" trigger but there is no
   * original document to fall back to — nothing for document-processor to work from).
   * Runs entirely outside any DB transaction — document-processor is a minutes-long
   * external call, and holding a Postgres transaction open across it would
   * be its own bug.
   */
  private async resolveGate2(
    parsed: ParsedVbplDocument,
    runId: string,
  ): Promise<ParsedVbplDocument> {
    const trigger = this.detectGate2Trigger(parsed);
    if (!trigger) return parsed;

    this.logger.log(
      `Gate 2 triggered for ${parsed.sourceUrl} (${parsed.attributes.citation}): ${trigger} — falling back to document-processor`,
    );
    await this.pipelineLog.log({
      citation: parsed.attributes.citation,
      title: parsed.title,
      source: 'vbpl.vn',
      stage: 'gate2',
      outcome: 'fallback_triggered',
      reason: trigger,
      runId,
    });

    try {
      const localFilePaths = await this.downloadService.downloadAll(
        parsed.attributes.citation,
        parsed.title,
        parsed.originalDocumentUrls,
        this.client,
      );
      const extracted = await this.textExtractor.extractText({
        citation: parsed.attributes.citation,
        title: parsed.title,
        sourceUrl: parsed.sourceUrl,
        localFilePaths,
      });
      if (extracted.status !== 'ok') {
        await this.pipelineLog.log({
          citation: parsed.attributes.citation,
          title: parsed.title,
          source: 'vbpl.vn',
          stage: 'document-processor',
          outcome: extracted.status,
          reason: extracted.reason,
          runId,
        });
        // A corrupted/no-Nội-dung-tab original isn't trusted either on
        // reject/error — stays metadata_only, same as a genuine
        // no-raw-file gap, rather than silently keeping the very text Gate
        // 2 just decided not to trust.
        return { ...parsed, fullText: null };
      }
      return { ...parsed, fullText: extracted.fullText };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `document-processor handoff failed for ${parsed.sourceUrl}: ${message}`,
      );
      await this.pipelineLog.log({
        citation: parsed.attributes.citation,
        title: parsed.title,
        source: 'vbpl.vn',
        stage: 'document-processor',
        outcome: 'error',
        reason: message,
        runId,
      });
      return { ...parsed, fullText: null };
    }
  }

  private detectGate2Trigger(parsed: ParsedVbplDocument): string | null {
    if (parsed.originalDocumentUrls.length === 0) return null;

    if (parsed.fullText === null) {
      return 'fullText is null (no "Nội dung" tab) and an original scanned document is available';
    }

    const tree = parseDocumentBody(parsed.fullText);
    return detectDuplicateOrdinals(tree)
      ? 'duplicate Điều/Khoản ordinals detected while parsing the scraped "Nội dung" text'
      : null;
  }

  /**
   * `force`/`runId` are optional, added for the citation cascade
   * (document-sync-cascade.service.ts) — a direct caller of this method
   * (e.g. today's existing `syncDocumentsBatch`/`syncAll`) gets identical
   * behavior to before by omitting them. `force` bypasses only
   * upsertDocument's content-version no-op, same as `updateDocumentByUrl`
   * already does; `runId` lets a caller correlate this call's pipeline-log
   * lines with other log lines from the same higher-level attempt (see
   * pipeline-event.interface.ts's own doc comment).
   */
  async syncDocument(
    url: string,
    force = false,
    runId: string = randomUUID(),
  ): Promise<SyncDocumentResult> {
    const raw = await this.client.fetchDocument(url);
    let parsed = parseVbplPage(raw);

    // Safety net (see law-index plan's Discovery section): the sitemap split
    // is the primary filter, but each page's own breadcrumb is the ground
    // truth — skip anything that turns out to be địa phương regardless of
    // which sitemap bucket it came from.
    if (parsed.scope !== 'trung-uong') {
      this.logger.warn(
        `Skipping ${url} — breadcrumb scope is "${parsed.scope}", not trung-uong`,
      );
      return {
        documentId: null,
        changed: false,
        skippedReason: `scope=${parsed.scope}`,
        healedReferences: 0,
      };
    }

    parsed = await this.resolveGate2(parsed, runId);

    let anomalies: string[] = [];
    try {
      // Gate 3 ("cấu trúc lạ") must leave zero document/document_node rows
      // on reject — see document-node.repository.ts's syncNodes and
      // docs/plan/stage-a-implementation-plan.md decision 1 — so the whole
      // upsertDocument -> syncNodes sequence runs as one transaction, with
      // syncNodes' own repository swapped to the same tx via withTx.
      // (upsertRelations/extractTextReferences used to run here too — removed
      // once Stage C, docs/plan/reference-extraction-plan.vi.md, became the
      // sole source of document_reference rows; see runReferenceExtraction
      // below, called after this transaction commits, not inside it.)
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
            healedReferences: 0,
          };
        }

        let nodeSyncOutcome: 'synced' | 'empty' | undefined;
        try {
          const syncResult = await nodeRepo.syncNodes(
            documentId,
            parsed,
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
          // document upsert — same per-document resilience as syncAll's
          // try/catch below, just scoped to the node-tree step.
          // nodeSyncOutcome stays undefined here — Stage C below is skipped
          // for exactly the same "not confidently synced" reason.
          this.logger.warn(
            `Failed to build document_node tree for ${url}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        // Dangling references are no longer healed per document here (was
        // an O(n²)-ish full dangling-refs scan on every single sync) —
        // batch operations (syncDocumentsBatch/updateDocumentsBatch/
        // syncAll/searchAndSyncDocuments) heal once at the end instead. A
        // single-doc sync via this path leaves any newly-resolvable
        // references dangling until the next batch job or a manual
        // PATCH /sync/refs/all call — see the scrape/backfill runbook in
        // CLAUDE.md, which now calls this out explicitly for passes driven
        // by individual POST /crawl/url calls.
        return { documentId, changed, healedReferences: 0, nodeSyncOutcome };
      });

      await this.logStructureAnomalies(parsed, url, runId, anomalies);
      if (result.documentId && result.nodeSyncOutcome === 'synced') {
        await this.runReferenceExtraction(
          result.documentId,
          parsed.attributes.citation,
          url,
        );
      }
      return result;
    } catch (err) {
      if (err instanceof NodeSyncRejectedError) {
        this.logger.warn(`Rejected ${url} — ${err.reason}`);
        await this.pipelineLog.log({
          citation: parsed.attributes.citation,
          title: parsed.title,
          source: 'vbpl.vn',
          stage: 'gate3',
          outcome: 'rejected',
          reason: err.reason,
          runId,
        });
        return {
          documentId: null,
          changed: false,
          skippedReason: err.reason,
          healedReferences: 0,
        };
      }
      throw err;
    }
  }

  /** Logs syncNodes' structure anomalies (flagged-documents §36) for a tree that was written anyway — see SyncNodesResult. */
  private async logStructureAnomalies(
    parsed: ParsedVbplDocument,
    url: string,
    runId: string,
    anomalies: string[],
  ): Promise<void> {
    if (anomalies.length === 0) return;
    this.logger.warn(`Suspect node tree for ${url}: ${anomalies.join('; ')}`);
    await this.pipelineLog.log({
      citation: parsed.attributes.citation,
      title: parsed.title,
      source: 'vbpl.vn',
      stage: 'gate3',
      outcome: 'flagged',
      reason: anomalies.join('; '),
      runId,
    });
  }

  /**
   * Stage C (docs/plan/reference-extraction-plan.vi.md §4b) — deliberately
   * called AFTER the Gate 3 transaction has already committed, never inside
   * it: a chat completion takes seconds, not milliseconds, and a failure
   * here must never roll back an already-successful document/node sync.
   * Gated on `nodeSyncOutcome === 'synced'` specifically (not just
   * `documentId` truthy) — 'empty'/undefined both mean there's no
   * document_node tree to walk yet. Errors are caught and logged here, one
   * per call site, matching this file's existing per-step resilience
   * posture (syncNodes above does the same).
   */
  private async runReferenceExtraction(
    documentId: string,
    citation: string,
    url: string,
  ): Promise<void> {
    try {
      await this.referenceExtraction.extractAndPersist(documentId, citation);
    } catch (err) {
      this.logger.warn(
        `Stage C reference extraction failed for ${url}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Fetches a document from a vbpl.vn URL, finds the existing DB row by
   * citationId, and updates it in place. Fails with a clear error if no
   * matching document exists in the index. Does NOT create new documents.
   *
   * `force` re-writes the row even when content_version matches — needed to
   * backfill a column added after the document was last scraped, which an
   * ordinary update cannot do (the hash is computed from the page, so a new
   * column never changes it and the row is skipped as unchanged).
   */
  async updateDocumentByUrl(
    url: string,
    force = false,
  ): Promise<UpdateDocumentByUrlResult | UpdateDocumentByUrlError> {
    const raw = await this.client.fetchDocument(url);
    let parsed = parseVbplPage(raw);

    if (parsed.scope !== 'trung-uong') {
      this.logger.warn(
        `Skipping update ${url} — breadcrumb scope is "${parsed.scope}", not trung-uong`,
      );
      return {
        message: `Document at URL has scope "${parsed.scope}", not trung-uong. Only trung-uong documents are indexed.`,
        citationId: parsed.attributes.citation,
        url,
      };
    }

    const runId = randomUUID();
    parsed = await this.resolveGate2(parsed, runId);
    let anomalies: string[] = [];
    try {
      // Same transactional treatment as syncDocument above, and for the
      // same reason: a Gate 3 reject on a re-sync must leave the existing
      // row exactly as it was, not overwritten with new-but-structurally-
      // invalid metadata.
      const result = await this.repo.getDb().transaction(async (tx) => {
        const repo = this.repo.withTx(tx);
        const nodeRepo = this.nodeRepo.withTx(tx);

        const updateResult = await repo.updateDocument(parsed, force);

        if (updateResult.notFound) {
          this.logger.warn(
            `Update failed: no document found for citation "${updateResult.citationId}" (URL: ${url})`,
          );
          return {
            message: `No document found in the index matching citation "${updateResult.citationId}". Sync it first via POST /crawl/url.`,
            citationId: updateResult.citationId,
            url,
          };
        }

        if (updateResult.unchanged) {
          this.logger.debug(
            `Update skipped: document "${updateResult.citationId}" unchanged (same content_version).`,
          );
          return {
            documentId: updateResult.documentId,
            citationId: updateResult.citationId,
            changed: false,
            healedReferences: 0,
          };
        }

        let nodeSyncOutcome: 'synced' | 'empty' | undefined;
        try {
          const syncResult = await nodeRepo.syncNodes(
            updateResult.documentId,
            parsed,
            true,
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
          this.logger.warn(
            `Failed to update document_node tree for ${url}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        // See syncDocument's comment above: no longer healed per document —
        // batch operations heal once at the end, individual-URL passes need a
        // manual PATCH /sync/refs/all (see CLAUDE.md's runbook).
        return {
          documentId: updateResult.documentId,
          citationId: updateResult.citationId,
          changed: true,
          healedReferences: 0,
          nodeSyncOutcome,
        };
      });

      await this.logStructureAnomalies(parsed, url, runId, anomalies);
      if ('documentId' in result && result.nodeSyncOutcome === 'synced') {
        await this.runReferenceExtraction(
          result.documentId,
          parsed.attributes.citation,
          url,
        );
      }
      return result;
    } catch (err) {
      if (err instanceof NodeSyncRejectedError) {
        this.logger.warn(`Rejected update ${url} — ${err.reason}`);
        await this.pipelineLog.log({
          citation: parsed.attributes.citation,
          title: parsed.title,
          source: 'vbpl.vn',
          stage: 'gate3',
          outcome: 'rejected',
          reason: err.reason,
          runId,
        });
        return {
          message: `Rejected: ${err.reason}`,
          citationId: parsed.attributes.citation,
          url,
        };
      }
      throw err;
    }
  }

  /**
   * Updates a batch of documents from vbpl.vn URLs. Per-URL failures and
   * not-found citations are collected rather than aborting the batch. Returns
   * a summary with updated/unchanged/notFound/error counts and a final
   * dangling-reference heal pass. Does NOT create new documents.
   *
   * `force` is passed straight through to updateDocumentByUrl — with it set,
   * `unchanged` stays 0 and every URL costs a full re-scrape, so keep batches
   * small (see docs/monitoring/law-index-flagged-documents.md §6 on unattended
   * large batches).
   */
  async updateDocumentsBatch(
    urls: string[],
    force = false,
    options?: ProgressOptions,
  ): Promise<BatchUpdateSummary> {
    const summary: BatchUpdateSummary = {
      totalUrls: urls.length,
      updated: 0,
      unchanged: 0,
      healedReferences: 0,
      notFound: [],
      errors: [],
    };

    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      try {
        const result = await this.updateDocumentByUrl(url, force);
        if ('message' in result) {
          summary.notFound.push({
            url,
            citationId: result.citationId,
            message: result.message,
          });
        } else if (result.changed) {
          summary.updated += 1;
          summary.healedReferences += result.healedReferences;
        } else {
          summary.unchanged += 1;
        }
      } catch (err) {
        summary.errors.push({
          url,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      options?.onProgress?.(i + 1, urls.length);
    }

    summary.healedReferences = await this.healDangling();
    return summary;
  }

  /**
   * Syncs a batch of documents from a list of vbpl.vn URLs. Per-URL failures
   * are collected into `errors` rather than aborting the batch. Returns a
   * summary with synced/skipped/error counts and a final dangling-reference
   * heal pass.
   */
  async syncDocumentsBatch(
    urls: string[],
    options?: ProgressOptions,
  ): Promise<SyncSummary> {
    const summary: SyncSummary = {
      totalUrls: urls.length,
      synced: 0,
      skipped: 0,
      healedReferences: 0,
      errors: [],
    };

    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      try {
        const result = await this.syncDocument(url);
        if (result.skippedReason) {
          summary.skipped += 1;
        } else {
          summary.synced += 1;
        }
        summary.healedReferences += result.healedReferences;
      } catch (err) {
        summary.errors.push({
          url,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      options?.onProgress?.(i + 1, urls.length);
    }

    summary.healedReferences = await this.healDangling();
    return summary;
  }

  /**
   * Crawls the trung-ương sitemap block and syncs every document URL found,
   * up to `limit` (unset = unbounded — driven via the job queue for a real
   * "hundreds of documents" pass rather than one blocking HTTP request, see
   * ../job-queue/job-worker.ts). Always smoke-test with a small limit first.
   *
   * Progress reporting: `onProgress` is called with `total: limit` from the
   * very first document when a `limit` was given (a bounded run's total is
   * known upfront), or `total: null` for the whole run when it wasn't —
   * sitemap enumeration is interleaved with syncing here (each sitemap
   * page's URLs are synced before the next page is even fetched), so an
   * unbounded crawl's real total genuinely isn't knowable until the run is
   * already finished, not just during some initial "discovery" phase.
   */
  async syncAll(
    options: { limit?: number } & ProgressOptions = {},
  ): Promise<SyncSummary> {
    const summary: SyncSummary = {
      totalUrls: 0,
      synced: 0,
      skipped: 0,
      healedReferences: 0,
      errors: [],
    };
    const sitemapUrls = await this.sitemap.fetchTrungUongSitemapUrls();

    outer: for (const sitemapUrl of sitemapUrls) {
      const docUrls = await this.sitemap.fetchDocumentUrls(sitemapUrl);
      for (const url of docUrls) {
        if (options.limit !== undefined && summary.totalUrls >= options.limit)
          break outer;
        summary.totalUrls += 1;
        try {
          const result = await this.syncDocument(url);
          if (result.skippedReason) {
            summary.skipped += 1;
          } else {
            summary.synced += 1;
          }
          summary.healedReferences += result.healedReferences;
        } catch (err) {
          summary.errors.push({
            url,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        options.onProgress?.(summary.totalUrls, options.limit ?? null);
      }
    }

    summary.healedReferences = await this.healDangling();
    return summary;
  }

  /**
   * Targeted/filtered search against vbpl.vn/van-ban/trung-uong — mirrors the
   * site's own "Bộ lọc" sidebar + "Tìm kiếm nâng cao" advanced panel. Purely
   * read-only: returns matched documents' metadata + sourceUrl for the
   * caller to inspect or feed into syncDocument, without syncing them itself.
   */
  async searchDocuments(filters: VbplSearchFilters): Promise<VbplSearchResult> {
    const raw = await this.client.searchDocuments(filters);
    return parseVbplSearchPage(raw);
  }

  /**
   * Resolves a bare citation to a vbpl.vn URL via the "Số hiệu" search scope
   * (which already narrows to number-based lookup), then syncs it —
   * the vbpl.vn leg of DocumentSyncCascadeService.syncByCitation.
   *
   * vbpl.vn's search response has a confirmed mojibake bug corrupting
   * citation/title/issuingBody diacritics (see CLAUDE.md's law-index
   * runbook) — so this never string-compares the returned `citation` field
   * against the input; since `so-hieu` already scopes the search, the
   * first result is treated as the match.
   */
  async syncDocumentByCitation(
    input: { citation: string; issuingYear?: string; issuingBody?: string },
    force = false,
    runId: string = randomUUID(),
  ): Promise<{ found: true; result: SyncDocumentResult } | { found: false }> {
    const searchResult = await this.searchDocuments({
      keyword: input.citation,
      searchScope: 'so-hieu',
      issuingBodies: input.issuingBody ? [input.issuingBody] : undefined,
      issuedFrom: input.issuingYear ? `01/01/${input.issuingYear}` : undefined,
      issuedTo: input.issuingYear ? `31/12/${input.issuingYear}` : undefined,
    });
    if (searchResult.items.length === 0) return { found: false };
    if (searchResult.items.length > 1) {
      this.logger.warn(
        `vbpl.vn "so-hieu" search for "${input.citation}" returned ${searchResult.items.length} matches — using the first (see vbpl.vn's confirmed search-response mojibake bug).`,
      );
    }
    const result = await this.syncDocument(
      searchResult.items[0].sourceUrl,
      force,
      runId,
    );
    return { found: true, result };
  }

  /**
   * Searches vbpl.vn with the given filters, then syncs each matched document
   * into Postgres. Per-document failures are collected into `errors` rather
   * than aborting. When `dryRun` is true, only the search results are returned.
   */
  async searchAndSyncDocuments(
    filters: SearchSyncDocumentsDto,
    options?: ProgressOptions,
  ): Promise<SearchAndSyncSummary> {
    const searchResult = await this.searchDocuments(filters);

    const items: SearchAndSyncSummary['items'] = [];

    let synced = 0;
    let skipped = 0;
    let healedReferences = 0;
    const errors: Array<{ url: string; error: string }> = [];

    if (!filters.dryRun) {
      const maxResults = filters.maxResults ?? 50;
      const toSync = searchResult.items.slice(0, maxResults);

      for (let i = 0; i < toSync.length; i++) {
        const item = toSync[i];
        try {
          const result = await this.syncDocument(item.sourceUrl);
          if (result.skippedReason) {
            skipped += 1;
            items.push({
              ...item,
              syncResult: { skippedReason: result.skippedReason },
            });
          } else {
            synced += 1;
            healedReferences += result.healedReferences;
            items.push({
              ...item,
              syncResult: {
                documentId: result.documentId!,
                changed: result.changed,
              },
            });
          }
        } catch (err) {
          errors.push({
            url: item.sourceUrl,
            error: err instanceof Error ? err.message : String(err),
          });
          items.push({
            ...item,
            syncResult: {
              error: err instanceof Error ? err.message : String(err),
            },
          });
        }
        options?.onProgress?.(i + 1, toSync.length);
      }

      // Final heal pass across all dangling refs
      healedReferences = await this.healDangling();

      // Append any remaining search items that weren't synced (exceeded maxResults)
      for (const item of searchResult.items.slice(maxResults)) {
        items.push({ ...item, syncResult: null });
      }
    } else {
      for (const item of searchResult.items) {
        items.push({ ...item, syncResult: null });
      }
    }

    return {
      total: searchResult.total,
      page: searchResult.page,
      pageSize: searchResult.pageSize,
      items,
      synced,
      skipped,
      healedReferences,
      errors,
    };
  }
}
