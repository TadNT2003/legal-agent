import type { SourceLocator } from './llm-reference-extractor';

/**
 * The minimal shape this pure function needs from a document_node row —
 * deliberately narrower than persistence's own FlatNodeRow (no
 * contentHash/status/validFrom/... fields this file never reads), same
 * "any source's own shape satisfies this structurally" posture as
 * document-node.parser.ts's DocumentTextSource. A row returned by
 * DocumentNodeRepository.findAllNodes(documentId) already matches this.
 */
export interface NodeWalkerInputRow {
  id: string;
  parentId: string | null;
  nodeType: string;
  ordinal: string;
  heading: string | null;
  textContent: string | null;
}

/**
 * One Điều (rolled up with its Khoản/Điểm children) or one can_cu node,
 * ready to send to the LLM — the node-walker's whole output shape (§1/§2).
 */
export interface ReferenceExtractionUnit {
  /** The dieu/can_cu node's own id — the anchor for resolveSourceNodeId
   * below, and the row this unit's candidates ultimately get persisted
   * against when sourceLocator can't resolve more precisely. */
  nodeId: string;
  nodeType: 'dieu' | 'can_cu';
  /** The [ĐIỀU]/[KHOẢN]/[ĐIỂM]-labeled text block sent to the LLM (§2). */
  labeledText: string;
  /**
   * Resolves a candidate's sourceLocator to a real document_node id —
   * in-memory, no DB query (§3). Never returns null: a null locator, or one
   * that doesn't match any real Khoản/Điểm actually under this Điều (LLM
   * hallucination), both fall back to this unit's own `nodeId` rather than
   * dropping the candidate.
   */
  resolveSourceNodeId(locator: SourceLocator | null): string;
}

function locatorKey(khoan: string, diem: string | null): string {
  return diem !== null ? `${khoan}:${diem}` : khoan;
}

/**
 * Walks a document's full flat node list (ordered by ltree path — the
 * shape DocumentNodeRepository.findAllNodes already returns, §1) and
 * produces one ReferenceExtractionUnit per `dieu`/`can_cu` node found at
 * ANY depth. `phan/chuong/muc/tieu_muc/phu_luc` are skipped entirely (§2 —
 * phu_luc deliberately: it's never where this document cites another one,
 * per the plan's Bối cảnh); standalone `khoan`/`diem` rows are never
 * visited directly — their content is folded into their ancestor Điều's
 * one unit instead.
 *
 * `maxBlockChars`, when given, hard-truncates an over-length Điều block
 * before it's returned (§2's "bỏ hẳn cơ chế chunk-fallback tạm thời, thay
 * bằng giới hạn ký tự cứng" decision) — no chunking, no overlap, accepted
 * data loss past the cut for the rare oversized Điều. Left undefined (no
 * truncation) by default so callers that don't care about the limit (most
 * unit tests) don't have to think about it.
 */
export function walkDocumentNodes(
  rows: NodeWalkerInputRow[],
  options?: { maxBlockChars?: number },
): ReferenceExtractionUnit[] {
  const childrenByParentId = new Map<string, NodeWalkerInputRow[]>();
  for (const row of rows) {
    if (row.parentId === null) continue;
    const siblings = childrenByParentId.get(row.parentId) ?? [];
    siblings.push(row);
    childrenByParentId.set(row.parentId, siblings);
  }

  const units: ReferenceExtractionUnit[] = [];

  for (const row of rows) {
    if (row.nodeType === 'can_cu') {
      units.push(buildCanCuUnit(row, options?.maxBlockChars));
    } else if (row.nodeType === 'dieu') {
      units.push(
        buildDieuUnit(row, childrenByParentId, options?.maxBlockChars),
      );
    }
  }

  return units;
}

function truncate(text: string, maxChars?: number): string {
  if (maxChars === undefined || text.length <= maxChars) return text;
  return text.slice(0, maxChars);
}

function buildCanCuUnit(
  row: NodeWalkerInputRow,
  maxBlockChars?: number,
): ReferenceExtractionUnit {
  const labeledText = truncate(row.textContent ?? '', maxBlockChars);
  return {
    nodeId: row.id,
    nodeType: 'can_cu',
    labeledText,
    // can_cu has no Khoản/Điểm children to resolve against — every
    // candidate anchors to the can_cu node itself, matching §2's hard-null
    // sourceLocator convention for this branch.
    resolveSourceNodeId: () => row.id,
  };
}

function buildDieuUnit(
  dieuRow: NodeWalkerInputRow,
  childrenByParentId: Map<string, NodeWalkerInputRow[]>,
  maxBlockChars: number | undefined,
): ReferenceExtractionUnit {
  const lines: string[] = [];
  const dieuLabel = dieuRow.heading
    ? `[ĐIỀU ${dieuRow.ordinal}] ${dieuRow.heading}`
    : `[ĐIỀU ${dieuRow.ordinal}]`;
  lines.push(dieuLabel);
  if (dieuRow.textContent) lines.push(dieuRow.textContent);

  const lookup = new Map<string, string>();
  const khoanRows = childrenByParentId.get(dieuRow.id) ?? [];
  for (const khoanRow of khoanRows) {
    if (khoanRow.nodeType !== 'khoan') continue;
    lines.push(''); // blank-line separator before each Khoản group (§2's example)
    lines.push(`[KHOẢN ${khoanRow.ordinal}]`);
    if (khoanRow.textContent) lines.push(khoanRow.textContent);
    lookup.set(locatorKey(khoanRow.ordinal, null), khoanRow.id);

    const diemRows = childrenByParentId.get(khoanRow.id) ?? [];
    for (const diemRow of diemRows) {
      if (diemRow.nodeType !== 'diem') continue;
      lines.push(`[ĐIỂM ${diemRow.ordinal}]`);
      if (diemRow.textContent) lines.push(diemRow.textContent);
      lookup.set(locatorKey(khoanRow.ordinal, diemRow.ordinal), diemRow.id);
    }
  }

  const labeledText = truncate(lines.join('\n'), maxBlockChars);

  return {
    nodeId: dieuRow.id,
    nodeType: 'dieu',
    labeledText,
    resolveSourceNodeId: (locator) => {
      if (locator === null) return dieuRow.id;
      const key = locatorKey(locator.khoan, locator.diem);
      return lookup.get(key) ?? dieuRow.id;
    },
  };
}
