/**
 * The 10 reference_type values Stage C's prompt asks for
 * (reference-extraction-plan.vi.md §2) — deliberately narrower than the
 * full `reference_type` enum (persistence/schema/document-reference.schema.ts,
 * 11 values): excludes `defines_term`, reserved there for a future
 * definition-extraction feature this extractor never produces.
 */
export type ExtractedReferenceType =
  | 'cites'
  | 'amends'
  | 'repeals'
  | 'corrects'
  | 'implements'
  | 'guides'
  | 'has_basis'
  | 'explains'
  | 'promulgates'
  | 'consolidates';

/** Only ever non-null when referenceType is 'amends' (§2). */
export type ExtractedChangeType =
  'replace' | 'suspend_execution' | 'suspend_effect';

/**
 * Which Khoản/Điểm inside the SAME labeled block (§2) a candidate's rawText
 * came from — null means the [ĐIỀU]/can_cu block itself, outside any
 * Khoản/Điểm. Resolved against the node-walker's in-memory lookup table
 * (reference-extraction.node-walker.ts) to a real sourceNodeId, never a DB
 * query (§3).
 */
export interface SourceLocator {
  khoan: string;
  diem: string | null;
}

/**
 * Which Điều/Khoản/Điểm of the TARGET document a candidate points at — null
 * means the reference targets the whole target document, not a specific
 * node. Resolved against the target document's document_node tree (ltree,
 * §3) once targetDocumentId is known. A hard-null convention for every
 * candidate from a `can_cu` unit (§2) — never expected from that branch.
 */
export interface TargetNodeLocator {
  dieu: string | null;
  khoan: string | null;
  diem: string | null;
}

/**
 * A unit of input the LLM extractor processes in one call — either one
 * Điều's rolled-up block (its own text plus every Khoản/Điểm child's, §2)
 * or one `can_cu` node's own text. The node-walker
 * (reference-extraction.node-walker.ts) is the only producer of this type.
 */
export type ReferenceExtractionUnitType = 'dieu' | 'can_cu';

/**
 * One extracted cross-reference candidate — exactly the JSON shape the
 * prompt (reference-extraction.prompt.ts) asks the LLM to return per
 * candidate (§2).
 */
export interface ExtractedReferenceCandidate {
  rawText: string;
  sourceLocator: SourceLocator | null;
  targetCitation: string | null;
  targetTitle: string | null;
  targetNodeLocator: TargetNodeLocator | null;
  referenceType: ExtractedReferenceType;
  changeType: ExtractedChangeType | null;
  confidence: number | null;
}

/**
 * The LLM port Stage C calls once per unit (§2) — one call does both
 * extraction AND classification, no separate step. `labeledText` is the
 * node-walker's output for that unit; `unitType` tells the prompt which
 * intro/expectations apply (§2's "can_cu và dieu là 2 lệnh gọi LLM tách
 * biệt, dùng chung 1 prompt/cơ chế").
 */
export interface LlmReferenceExtractor {
  extractCandidates(
    labeledText: string,
    unitType: ReferenceExtractionUnitType,
  ): Promise<ExtractedReferenceCandidate[]>;
}

export const LLM_REFERENCE_EXTRACTOR = Symbol('LLM_REFERENCE_EXTRACTOR');
