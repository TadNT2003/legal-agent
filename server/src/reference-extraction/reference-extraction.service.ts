import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { DocumentNodeRepository } from '../persistence/document-node.repository';
import { DocumentRepository } from '../persistence/document.repository';
import { parseReferenceTitle } from '../persistence/title-match';
import { referenceExtractionConfig } from './reference-extraction.config';
import { dedupeCandidates } from './reference-extraction.parser';
import {
  ReferenceExtractionUnit,
  walkDocumentNodes,
} from './reference-extraction.node-walker';
import { LLM_REFERENCE_EXTRACTOR } from './llm-reference-extractor';
import type {
  ExtractedReferenceCandidate,
  LlmReferenceExtractor,
} from './llm-reference-extractor';

export interface ExtractAndPersistResult {
  unitsProcessed: number;
  referencesInserted: number;
}

/** The candidate fields target resolution actually reads — nothing else. */
export type CandidateTargetFields = Pick<
  ExtractedReferenceCandidate,
  'targetCitation' | 'targetTitle' | 'targetNodeLocator'
>;

export interface ResolvedCandidateTarget {
  targetDocumentId: string | null;
  targetNodeId: string | null;
}

/**
 * Stage C's orchestrator (docs/plan/reference-extraction-plan.vi.md §1) —
 * ties together the pieces built in Giai đoạn 2 (node-walker, LLM port) and
 * Giai đoạn 3 (DocumentRepository's target/node resolution + insertLlmReference):
 * read the document's node tree → roll it up into units → call the LLM once
 * per unit → resolve each candidate's source/target → persist.
 *
 * Deliberately built in Giai đoạn 3, not Giai đoạn 2, even though its own
 * file lives in the same module — it depends on DocumentRepository methods
 * (findDocumentIdByTitle, findNodeIdByLocator, insertLlmReference) that
 * didn't exist yet when the rest of this module was written (§8's roadmap
 * note on this file moving phases).
 *
 * No network/browser dependency of its own — reads document_node rows
 * already persisted in Postgres, so this is safe to call from a backfill
 * path (§4) as well as right after a live scrape.
 */
@Injectable()
export class ReferenceExtractionService {
  private readonly logger = new Logger(ReferenceExtractionService.name);

  constructor(
    private readonly nodeRepo: DocumentNodeRepository,
    private readonly docRepo: DocumentRepository,
    @Inject(LLM_REFERENCE_EXTRACTOR)
    private readonly llmExtractor: LlmReferenceExtractor,
    @Inject(referenceExtractionConfig.KEY)
    private readonly config: ConfigType<typeof referenceExtractionConfig>,
  ) {}

  /**
   * `ownCitationId` is passed in rather than looked up here — every caller
   * (the 4 sync points in §4b, the backfill endpoint in §4) already has the
   * document's own citation in hand from the sync/backfill flow it's
   * already running, so re-fetching it would be a redundant query on every
   * single call.
   *
   * A document with no document_node rows (not yet synced to `index_scope:
   * 'full'`) simply produces zero units and returns `{unitsProcessed: 0,
   * referencesInserted: 0}` — no explicit gate needed here, since
   * `walkDocumentNodes([])` is already a well-defined no-op; the actual
   * gate (`nodeSyncOutcome === 'synced'`) lives at each call site (§4b), not
   * duplicated in this method.
   */
  async extractAndPersist(
    documentId: string,
    ownCitationId: string,
  ): Promise<ExtractAndPersistResult> {
    const rows = await this.nodeRepo.findAllNodes(documentId);
    const units = walkDocumentNodes(rows, {
      maxBlockChars: this.config.chunkChars,
    });

    let referencesInserted = 0;
    for (const unit of units) {
      let candidates: ExtractedReferenceCandidate[];
      try {
        candidates = await this.llmExtractor.extractCandidates(
          unit.labeledText,
          unit.nodeType,
        );
      } catch (error) {
        // §4 — every call site already wraps extractAndPersist itself in
        // try/catch for the whole document; this inner one keeps ONE bad
        // unit (a stubborn parse failure after all retries, a mid-document
        // LLM outage) from aborting every other unit in the same document.
        this.logger.warn(
          `Reference extraction failed for ${unit.nodeType} node ${unit.nodeId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        continue;
      }

      for (const candidate of dedupeCandidates(candidates)) {
        try {
          const inserted = await this.persistCandidate(
            documentId,
            ownCitationId,
            unit,
            candidate,
          );
          if (inserted) referencesInserted += 1;
        } catch (error) {
          this.logger.warn(
            `Failed to persist a reference candidate from ${unit.nodeType} node ${unit.nodeId}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
    }

    return { unitsProcessed: units.length, referencesInserted };
  }

  /**
   * Target resolution order per §3: citation first (findDocumentIdByCitation,
   * unchanged from the deterministic path), title only as a fallback when no
   * citation was extracted — never both. Node-level resolution
   * (findNodeIdByLocator) only runs once a targetDocumentId is already
   * known, and only when the candidate actually named a target node — a
   * document-level-only reference (targetNodeLocator: null) leaves
   * targetNodeId null without ever touching the ltree query.
   *
   * Public so Stage D's node-level heal
   * (docs/plan/stage-d-implementation-plan.md, D2) resolves a freshly
   * re-extracted candidate with exactly the same rules as the original
   * extraction, instead of keeping a second copy of this ordering in sync.
   * Read-only: never writes.
   */
  async resolveCandidateTarget(
    candidate: CandidateTargetFields,
  ): Promise<ResolvedCandidateTarget> {
    const targetDocumentId = candidate.targetCitation
      ? await this.docRepo.findDocumentIdByCitation(candidate.targetCitation)
      : candidate.targetTitle
        ? await this.docRepo.findDocumentIdByTitle(candidate.targetTitle)
        : null;

    const targetNodeId =
      targetDocumentId && candidate.targetNodeLocator
        ? await this.docRepo.findNodeIdByLocator(
            targetDocumentId,
            candidate.targetNodeLocator,
          )
        : null;

    return { targetDocumentId, targetNodeId };
  }

  private async persistCandidate(
    sourceDocumentId: string,
    ownCitationId: string,
    unit: ReferenceExtractionUnit,
    candidate: ExtractedReferenceCandidate,
  ): Promise<boolean> {
    // §2/§7: a can_cu candidate naming a specific target node is a hard
    // convention violation ("Căn cứ Luật X" never points at one Khoản of
    // Luật X) — near-certainly a hallucination. Logged, not rejected: the
    // candidate itself (targetCitation/targetType) is still probably
    // correct, only targetNodeLocator is suspect, and resolution below
    // already only ever uses it to look up targetNodeId, never anything
    // that would corrupt the row if wrong.
    if (unit.nodeType === 'can_cu' && candidate.targetNodeLocator !== null) {
      this.logger.warn(
        `can_cu candidate has a non-null targetNodeLocator (node ${unit.nodeId}) — a "Căn cứ" reference should never target a specific node of its target document; likely hallucination: ${JSON.stringify(candidate.targetNodeLocator)}`,
      );
    }

    // §40: "Điều 10 Nghị định này" names the document being read. The prompt
    // already asks for references to other documents only; one that slips
    // through has no target to find and used to be linked to whichever
    // stored title looked closest, so it isn't stored at all.
    if (
      !candidate.targetCitation &&
      candidate.targetTitle &&
      parseReferenceTitle(candidate.targetTitle).kind === 'self'
    ) {
      this.logger.debug(
        `Skipping a self-reference from ${unit.nodeType} node ${unit.nodeId}: ${candidate.targetTitle}`,
      );
      return false;
    }

    const sourceNodeId = unit.resolveSourceNodeId(candidate.sourceLocator);
    const { targetDocumentId, targetNodeId } =
      await this.resolveCandidateTarget(candidate);

    return this.docRepo.insertLlmReference({
      sourceDocumentId,
      sourceNodeId,
      targetDocumentId,
      targetNodeId,
      referenceType: candidate.referenceType,
      changeType: candidate.changeType,
      rawCitationText: candidate.rawText,
      sourceCitation: ownCitationId,
      targetCitation: candidate.targetCitation,
      confidence: candidate.confidence,
    });
  }
}
