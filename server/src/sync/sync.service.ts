import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, ilike, inArray, isNull, sql } from 'drizzle-orm';
import { DocumentRepository } from '../persistence/document.repository';
import { DocumentNodeRepository } from '../persistence/document-node.repository';
import { document, documentReference } from '../persistence/schema';
import { extractCitationFromTitle } from '../crawl/vbpl.parser';
import { ReferenceExtractionService } from '../reference-extraction/reference-extraction.service';
import type { SyncRefsResultItem } from './dto/sync-refs-response.dto';
import type { RenormalizeTextResultDto } from './dto/renormalize-text-response.dto';
import {
  countDieuNodes,
  parseDocumentBody,
} from '../crawl/document-node.parser';
import {
  isLegalTextNormalizationProfile,
  normalizeLegalText,
} from '../text-normalization/legal-text-normalizer';

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    private readonly docRepo: DocumentRepository,
    private readonly nodeRepo: DocumentNodeRepository,
    private readonly referenceExtraction: ReferenceExtractionService,
  ) {}

  async syncRefsByCitation(citation: string): Promise<{
    documentId: string;
    citationId: string;
    title: string;
    healedReferences: number;
    healed: SyncRefsResultItem[];
  }> {
    const doc = await this.docRepo.getDb().query.document.findFirst({
      where: eq(document.citationId, citation),
      columns: { id: true, citationId: true, title: true },
    });

    if (!doc) {
      throw new NotFoundException(
        `No document found with citation "${citation}"`,
      );
    }

    const healed = await this.healRefsForTarget(doc.id);

    return {
      documentId: doc.id,
      citationId: doc.citationId,
      title: doc.title,
      healedReferences: healed.length,
      healed,
    };
  }

  /**
   * Heals dangling refs for multiple citations in one pass. Each citation is
   * resolved independently — a missing citation produces an error entry rather
   * than aborting the batch. The underlying heal scans all dangling rows once,
   * partitioning healed refs per citation target.
   */
  async syncRefsBulkByCitation(citations: string[]): Promise<{
    healedReferences: number;
    totalDangling: number;
    results: Array<{
      citation: string;
      documentId: string | null;
      title: string | null;
      healedReferences: number;
      healed: SyncRefsResultItem[];
      error?: string | null;
    }>;
  }> {
    const db = this.docRepo.getDb();

    const dangling = await db.query.documentReference.findMany({
      where: isNull(documentReference.targetDocumentId),
    });
    const totalDangling = dangling.length;

    const docMap = new Map<
      string,
      { id: string; citationId: string; title: string }
    >();
    for (const citation of citations) {
      const doc = await db.query.document.findFirst({
        where: eq(document.citationId, citation),
        columns: { id: true, citationId: true, title: true },
      });
      if (doc) {
        docMap.set(citation, doc);
      }
    }

    const targetIds = new Set([...docMap.values()].map((d) => d.id));
    const resultByCitation = new Map<string, SyncRefsResultItem[]>();
    for (const citation of citations) {
      resultByCitation.set(citation, []);
    }

    let totalHealed = 0;
    const healedSourceCitations = new Map<string, string | null>();

    for (const row of dangling) {
      const rawCitation = extractCitationFromTitle(row.rawCitationText);
      if (!rawCitation) continue;

      if (!resultByCitation.has(rawCitation)) continue;

      const targetDoc = docMap.get(rawCitation);
      if (!targetDoc) continue;

      await db
        .update(documentReference)
        .set({ targetDocumentId: targetDoc.id })
        .where(eq(documentReference.id, row.id));

      let sourceCitationId: string | null = null;
      if (row.sourceDocumentId) {
        const cached = healedSourceCitations.get(row.sourceDocumentId);
        if (cached) {
          sourceCitationId = cached;
        } else {
          const sourceDoc = await db.query.document.findFirst({
            where: eq(document.id, row.sourceDocumentId),
            columns: { citationId: true },
          });
          sourceCitationId = sourceDoc?.citationId ?? null;
          healedSourceCitations.set(row.sourceDocumentId, sourceCitationId);
        }
      }

      resultByCitation.get(rawCitation)!.push({
        refId: row.id,
        sourceDocumentId: row.sourceDocumentId,
        sourceCitationId,
        targetDocumentId: targetDoc.id,
        rawCitationText: row.rawCitationText,
        referenceType: row.referenceType,
      });
      totalHealed += 1;
    }

    this.logger.log(
      `Bulk heal: ${totalHealed} references healed across ${citations.length} citations`,
    );

    const results = citations.map((citation) => {
      const doc = docMap.get(citation);
      if (!doc) {
        return {
          citation,
          documentId: null,
          title: null,
          healedReferences: 0,
          healed: [],
          error: `No document found with citation "${citation}"`,
        };
      }
      const healed = resultByCitation.get(citation)!;
      return {
        citation,
        documentId: doc.id,
        title: doc.title,
        healedReferences: healed.length,
        healed,
        error: null,
      };
    });

    return {
      healedReferences: totalHealed,
      totalDangling,
      results,
    };
  }

  /**
   * Scans all document_reference rows where target_document_id IS NULL and
   * attempts to resolve each one by extracting the citation from
   * raw_citation_text and looking up the document. Returns details of all
   * successfully healed references (globally, not scoped to any document).
   */
  async healAllDanglingRefs(): Promise<{
    healedReferences: number;
    healed: SyncRefsResultItem[];
  }> {
    const healed = await this.healRefsForTarget(null);

    return {
      healedReferences: healed.length,
      healed,
    };
  }

  private async healRefsForTarget(
    targetDocId: string | null,
  ): Promise<SyncRefsResultItem[]> {
    const db = this.docRepo.getDb();

    const dangling = await db.query.documentReference.findMany({
      where: isNull(documentReference.targetDocumentId),
    });

    const healed: SyncRefsResultItem[] = [];

    for (const row of dangling) {
      const citation = extractCitationFromTitle(row.rawCitationText);
      if (!citation) continue;

      const targetId = await this.docRepo.findDocumentIdByCitation(citation);
      if (!targetId) continue;

      if (targetDocId && targetId !== targetDocId) continue;

      await db
        .update(documentReference)
        .set({ targetDocumentId: targetId })
        .where(eq(documentReference.id, row.id));

      const sourceInfo = row.sourceDocumentId
        ? await db.query.document.findFirst({
            where: eq(document.id, row.sourceDocumentId),
            columns: { citationId: true },
          })
        : null;

      healed.push({
        refId: row.id,
        sourceDocumentId: row.sourceDocumentId,
        sourceCitationId: sourceInfo?.citationId ?? null,
        targetDocumentId: targetId,
        rawCitationText: row.rawCitationText,
        referenceType: row.referenceType,
      });
    }

    this.logger.log(`Healed ${healed.length} dangling references`);
    return healed;
  }

  /**
   * Lists all dangling (unresolved) document_reference rows with optional
   * filters. Read-only — does not modify any data.
   */
  async listDanglingRefs(filters: {
    sourceDocumentId?: string;
    referenceType?: string;
    rawCitationText?: string;
  }): Promise<{
    total: number;
    items: Array<{
      id: string;
      sourceDocumentId: string | null;
      sourceCitationId: string | null;
      sourceTitle: string | null;
      referenceType: string;
      rawCitationText: string;
      createdAt: string;
    }>;
  }> {
    const db = this.docRepo.getDb();
    const conditions = [isNull(documentReference.targetDocumentId)];

    if (filters.sourceDocumentId) {
      conditions.push(
        eq(documentReference.sourceDocumentId, filters.sourceDocumentId),
      );
    }
    if (filters.referenceType) {
      conditions.push(
        eq(
          documentReference.referenceType,
          filters.referenceType as (typeof documentReference.$inferSelect)['referenceType'],
        ),
      );
    }
    if (filters.rawCitationText) {
      conditions.push(
        ilike(
          documentReference.rawCitationText,
          `%${filters.rawCitationText}%`,
        ),
      );
    }

    const where = conditions.length > 1 ? and(...conditions) : conditions[0];

    const rows = await db
      .select({
        id: documentReference.id,
        sourceDocumentId: documentReference.sourceDocumentId,
        referenceType: documentReference.referenceType,
        rawCitationText: documentReference.rawCitationText,
        createdAt: documentReference.createdAt,
      })
      .from(documentReference)
      .where(where)
      .orderBy(sql`${documentReference.createdAt} DESC`);

    const sourceIds = [
      ...new Set(
        rows
          .map((r) => r.sourceDocumentId)
          .filter((id): id is string => id !== null),
      ),
    ];

    const docMap = new Map<string, { citationId: string; title: string }>();
    if (sourceIds.length > 0) {
      const docs = await db
        .select({
          id: document.id,
          citationId: document.citationId,
          title: document.title,
        })
        .from(document)
        .where(inArray(document.id, sourceIds));
      for (const d of docs) {
        docMap.set(d.id, { citationId: d.citationId, title: d.title });
      }
    }

    const items = rows.map((row) => {
      const src = row.sourceDocumentId
        ? docMap.get(row.sourceDocumentId)
        : null;
      return {
        id: row.id,
        sourceDocumentId: row.sourceDocumentId,
        sourceCitationId: src?.citationId ?? null,
        sourceTitle: src?.title ?? null,
        referenceType: row.referenceType,
        rawCitationText: row.rawCitationText,
        createdAt: row.createdAt.toISOString(),
      };
    });

    return {
      total: items.length,
      items,
    };
  }

  /**
   * Stage C backfill (docs/plan/reference-extraction-plan.vi.md §4) — the
   * only path to populate document_reference for the entire corpus synced
   * before Stage C existed, and the general-purpose "re-run extraction on
   * this one document" tool afterward. No network dependency: reads the
   * document_node tree already in Postgres. Requires that tree to already
   * exist (index_scope: 'full') — a document with none produces
   * `{unitsProcessed: 0, referencesInserted: 0}`, not an error (see
   * ReferenceExtractionService.extractAndPersist's own doc comment).
   */
  async reExtractLlmRefs(documentId: string): Promise<{
    documentId: string;
    citationId: string;
    unitsProcessed: number;
    referencesInserted: number;
  }> {
    const doc = await this.docRepo.getDb().query.document.findFirst({
      where: eq(document.id, documentId),
      columns: { citationId: true },
    });

    if (!doc) {
      throw new NotFoundException(`Document ${documentId} not found`);
    }

    const result = await this.referenceExtraction.extractAndPersist(
      documentId,
      doc.citationId,
    );

    this.logger.log(
      `Re-extracted LLM references for ${documentId}: ${result.referencesInserted} new refs (${result.unitsProcessed} units processed)`,
    );

    return {
      documentId,
      citationId: doc.citationId,
      ...result,
    };
  }

  /**
   * Rebuilds a document's document_node tree from its stored
   * raw_source.fullText — no network access (docs/plan/reference-extraction-plan.vi.md
   * §6b). Exists for two reasons: (1) applying a parser-only fix (e.g. the
   * `can_cu` node type, §6a) retroactively to already-scraped documents
   * without re-scraping vbpl.vn/congbao.vn/vanban.chinhphu.vn; (2) backfilling
   * documents whose document_node tree predates this feature.
   *
   * `contentChanged: true` is passed unconditionally to
   * DocumentNodeRepository.syncNodes — document.content_version never
   * changes here (only parser code did), so the ordinary "skip if
   * unchanged" gate would otherwise silently no-op on exactly the case this
   * endpoint exists for.
   *
   * Chains Stage C immediately when the rebuild reports `synced`, in the
   * same request — not a second call the caller has to remember. This is
   * required, not optional: `source_node_id` has `ON DELETE CASCADE` (§3),
   * so `syncNodes`'s delete-and-reinsert has already deleted every
   * document_reference row that had this document as its source the
   * instant the rebuild ran — skipping this step would silently lose them
   * with nothing to regenerate them until some later, unrelated event.
   * Stage C failing here is caught and logged, not thrown — the rebuild
   * itself already succeeded and that result still needs to reach the
   * caller.
   */
  async rebuildDocumentNodes(documentId: string): Promise<{
    documentId: string;
    citationId: string;
    nodeSyncOutcome: 'synced' | 'empty' | 'rejected';
    nodeCount?: number;
    structureAnomalies?: string[];
    rejectReason?: string;
    unitsProcessed?: number;
    referencesInserted?: number;
  }> {
    const doc = await this.docRepo.getDb().query.document.findFirst({
      where: eq(document.id, documentId),
      columns: { citationId: true, rawSource: true },
    });

    if (!doc) {
      throw new NotFoundException(`Document ${documentId} not found`);
    }

    const rawSource = doc.rawSource as { fullText: string | null } | null;
    const syncResult = await this.nodeRepo.syncNodes(
      documentId,
      { fullText: rawSource?.fullText ?? null },
      true,
    );

    if (syncResult.outcome === 'rejected') {
      this.logger.warn(
        `Rebuild rejected (Gate 3) for ${documentId}: ${syncResult.reason}`,
      );
      return {
        documentId,
        citationId: doc.citationId,
        nodeSyncOutcome: 'rejected',
        rejectReason: syncResult.reason,
      };
    }

    if (syncResult.outcome === 'empty') {
      return {
        documentId,
        citationId: doc.citationId,
        nodeSyncOutcome: 'empty',
      };
    }

    if (syncResult.anomalies.length > 0) {
      this.logger.warn(
        `Suspect node tree after rebuilding ${documentId}: ${syncResult.anomalies.join('; ')}`,
      );
    }

    let unitsProcessed: number | undefined;
    let referencesInserted: number | undefined;
    try {
      const extractResult = await this.referenceExtraction.extractAndPersist(
        documentId,
        doc.citationId,
      );
      unitsProcessed = extractResult.unitsProcessed;
      referencesInserted = extractResult.referencesInserted;
    } catch (err) {
      this.logger.warn(
        `Stage C reference extraction failed after rebuilding ${documentId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    return {
      documentId,
      citationId: doc.citationId,
      nodeSyncOutcome: 'synced',
      nodeCount: syncResult.nodeCount,
      structureAnomalies: syncResult.anomalies,
      unitsProcessed,
      referencesInserted,
    };
  }

  /**
   * Re-applies a document's stored normalization profile to its stored
   * original text (raw_source.originalText) — the no-network way to roll a
   * text-normalization rule change out to already-stored documents. A
   * changed document gets its fullText replaced, then the same node rebuild
   * + Stage C re-run as rebuildDocumentNodes (outbound references are
   * deleted by the rebuild's CASCADE and re-extracted). content_version is
   * left alone: it hashes the source's own text, which hasn't changed.
   */
  async renormalizeText(
    documentIds: string[] | undefined,
    dryRun: boolean,
  ): Promise<RenormalizeTextResultDto[]> {
    if (!dryRun && !documentIds?.length) {
      throw new BadRequestException(
        'documentIds is required unless dryRun is true — each changed document re-runs Stage C',
      );
    }

    const db = this.docRepo.getDb();
    const docs = await db.query.document.findMany({
      where: documentIds?.length
        ? inArray(document.id, documentIds)
        : sql`${document.rawSource} ? 'originalText' and ${document.rawSource}->>'originalText' is not null`,
      columns: { id: true, citationId: true, rawSource: true },
    });
    if (documentIds?.length) {
      const found = new Set(docs.map((d) => d.id));
      const missing = documentIds.filter((id) => !found.has(id));
      if (missing.length) {
        throw new NotFoundException(
          `Documents not found: ${missing.join(', ')}`,
        );
      }
    }

    const results: RenormalizeTextResultDto[] = [];
    for (const doc of docs) {
      const raw = (doc.rawSource ?? {}) as Record<string, unknown> & {
        fullText?: string | null;
        originalText?: string | null;
        textNormalization?: { profile?: unknown } | null;
      };
      const base = { documentId: doc.id, citationId: doc.citationId };
      const profile = raw.textNormalization?.profile;
      if (!raw.originalText || !isLegalTextNormalizationProfile(profile)) {
        results.push({
          ...base,
          outcome: 'skipped',
          reason:
            'no stored original text and normalization profile (raw_source.originalText / textNormalization.profile) — re-sync the document with force to store them',
        });
        continue;
      }

      const normalized = normalizeLegalText(raw.originalText, profile);
      const before = raw.fullText ?? '';
      const detail = {
        profile,
        lines: {
          before: before ? before.split('\n').length : 0,
          after: normalized.lines.length,
        },
        applied: { ...normalized.applied },
      };
      if (normalized.text === before) {
        results.push({ ...base, outcome: 'unchanged', ...detail });
        continue;
      }
      if (countDieuNodes(parseDocumentBody(normalized.text)) === 0) {
        results.push({
          ...base,
          outcome: 'skipped',
          reason:
            'the re-normalized text parses to 0 Điều nodes (Gate 3 would reject it) — nothing written',
          ...detail,
        });
        continue;
      }
      if (dryRun) {
        results.push({ ...base, outcome: 'would_change', ...detail });
        continue;
      }

      await db
        .update(document)
        .set({
          rawSource: {
            ...raw,
            fullText: normalized.text,
            textNormalization: { profile, applied: normalized.applied },
          },
          updatedAt: new Date(),
        })
        .where(eq(document.id, doc.id));
      const rebuild = await this.rebuildDocumentNodes(doc.id);
      results.push({ ...base, outcome: 'renormalized', ...detail, rebuild });
    }
    return results;
  }
}
