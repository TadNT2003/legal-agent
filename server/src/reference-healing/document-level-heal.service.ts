import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DocumentRepository } from '../persistence/document.repository';
import type { DanglingReferenceRow } from '../persistence/document.repository';

export interface HealedReferenceItem {
  refId: string;
  sourceDocumentId: string | null;
  targetDocumentId: string;
  targetCitation: string;
  referenceType: string;
  rawCitationText: string;
  /**
   * 'updated': target_document_id filled in place. 'merged': an equivalent
   * resolved row already existed, so this dangling duplicate was deleted.
   */
  outcome: 'updated' | 'merged';
}

export interface DocumentLevelHealResult {
  /** Dangling rows with a target_citation that were examined. */
  scanned: number;
  /** Rows no longer dangling afterwards (updated + merged). */
  healedReferences: number;
  updated: number;
  merged: number;
  /**
   * Distinct source documents whose references changed — exactly the set a
   * follow-up node-level heal (D2) needs to re-check, since a row healed
   * here still has target_node_id null.
   */
  affectedSourceDocumentIds: string[];
  healed: HealedReferenceItem[];
}

/**
 * Stage D, phase D1 (docs/plan/stage-d-implementation-plan.md): heals
 * document-level dangling references from the target_citation column
 * Stage C fills in, not by regex-parsing raw_citation_text the way
 * sync/'s three older implementations still do. No LLM, no network —
 * one indexed scan plus one lookup per distinct target citation.
 *
 * Rows without a target_citation (title-only) are out of reach here and
 * are left for D2.
 */
@Injectable()
export class DocumentLevelHealService {
  private readonly logger = new Logger(DocumentLevelHealService.name);

  constructor(private readonly docRepo: DocumentRepository) {}

  /**
   * With `citation`, heals only references whose target_citation is that
   * citation or an equivalent spelling of it ("04/2023/NĐ-CP" for a stored
   * "4/2023/NĐ-CP" — citation-equivalence.ts), and 404s if no document
   * carries it — the same matching Stage C uses to resolve a target.
   * Without it, sweeps every healable dangling row.
   */
  async heal(citation?: string): Promise<DocumentLevelHealResult> {
    if (citation) {
      const targetId = await this.docRepo.findDocumentIdByCitation(citation);
      if (!targetId) {
        throw new NotFoundException(
          `No document found with citation "${citation}"`,
        );
      }
    }

    const dangling = await this.docRepo.findDanglingByTargetCitation(citation);

    // Many rows share one target (every document "Căn cứ" the same law), so
    // resolve each distinct citation once, including the misses.
    const targetByCitation = new Map<string, string | null>();
    const healed: HealedReferenceItem[] = [];
    const affected = new Set<string>();

    for (const row of dangling) {
      const targetDocumentId = await this.lookupTarget(
        row.targetCitation,
        targetByCitation,
      );
      if (!targetDocumentId) continue;

      const outcome = await this.docRepo.resolveDanglingReferenceTarget(
        row,
        targetDocumentId,
      );
      healed.push(this.toItem(row, targetDocumentId, outcome));
      if (row.sourceDocumentId) affected.add(row.sourceDocumentId);
    }

    const merged = healed.filter((h) => h.outcome === 'merged').length;
    const result: DocumentLevelHealResult = {
      scanned: dangling.length,
      healedReferences: healed.length,
      updated: healed.length - merged,
      merged,
      affectedSourceDocumentIds: [...affected],
      healed,
    };

    this.logger.log(
      `Document-level heal${citation ? ` for ${citation}` : ''}: ` +
        `${result.healedReferences}/${result.scanned} healed ` +
        `(${result.updated} updated, ${result.merged} merged duplicates)`,
    );
    return result;
  }

  private async lookupTarget(
    citation: string,
    cache: Map<string, string | null>,
  ): Promise<string | null> {
    if (cache.has(citation)) return cache.get(citation) ?? null;
    const id = await this.docRepo.findDocumentIdByCitation(citation);
    cache.set(citation, id);
    return id;
  }

  private toItem(
    row: DanglingReferenceRow,
    targetDocumentId: string,
    outcome: 'updated' | 'merged',
  ): HealedReferenceItem {
    return {
      refId: row.id,
      sourceDocumentId: row.sourceDocumentId,
      targetDocumentId,
      targetCitation: row.targetCitation,
      referenceType: row.referenceType,
      rawCitationText: row.rawCitationText,
      outcome,
    };
  }
}
