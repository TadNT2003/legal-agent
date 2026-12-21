import { Logger } from '@nestjs/common';
import { ReferenceExtractionService } from './reference-extraction.service';
import type { DocumentNodeRepository } from '../persistence/document-node.repository';
import type { DocumentRepository } from '../persistence/document.repository';
import type { NodeWalkerInputRow } from './reference-extraction.node-walker';
import type {
  ExtractedReferenceCandidate,
  ReferenceExtractionUnitType,
} from './llm-reference-extractor';

const MOCK_CONFIG = {
  llmBaseUrl: '',
  llmApiKey: '',
  llmModel: '',
  chunkChars: 12000,
  maxRetries: 3,
  minConfidence: 0,
};

function row(
  partial: Partial<NodeWalkerInputRow> & { id: string; nodeType: string },
): NodeWalkerInputRow {
  return {
    parentId: null,
    ordinal: '1',
    heading: null,
    textContent: null,
    ...partial,
  };
}

function candidate(
  partial: Partial<ExtractedReferenceCandidate> = {},
): ExtractedReferenceCandidate {
  return {
    rawText: 'Sửa đổi Điều 10 của Luật số 45/2019/QH14',
    sourceLocator: null,
    targetCitation: '45/2019/QH14',
    targetTitle: null,
    targetNodeLocator: null,
    referenceType: 'amends',
    changeType: 'replace',
    confidence: 0.9,
    ...partial,
  };
}

// jest.fn's installed @types/jest signature is the 3-param
// `fn<T, Y extends any[], C>()` form (T = resolved value, Y = args tuple),
// not a single function-type parameter — see
// bifrost-reference-extractor.service.spec.ts's own comment on why passing
// a function type as `T` silently degrades to `Mock<any, any, any>` here.
type Locator = {
  dieu: string | null;
  khoan: string | null;
  diem: string | null;
};

interface MockNodeRepo {
  findAllNodes: jest.Mock<Promise<NodeWalkerInputRow[]>, [string]>;
}

interface MockDocRepo {
  findDocumentIdByCitation: jest.Mock<Promise<string | null>, [string]>;
  findDocumentIdByTitle: jest.Mock<Promise<string | null>, [string]>;
  findNodeIdByLocator: jest.Mock<Promise<string | null>, [string, Locator]>;
  insertLlmReference: jest.Mock<Promise<boolean>, [Record<string, unknown>]>;
}

interface MockLlmExtractor {
  extractCandidates: jest.Mock<
    Promise<ExtractedReferenceCandidate[]>,
    [string, ReferenceExtractionUnitType]
  >;
}

function buildMocks() {
  const nodeRepo: MockNodeRepo = {
    findAllNodes: jest.fn<Promise<NodeWalkerInputRow[]>, [string]>(),
  };
  const docRepo: MockDocRepo = {
    findDocumentIdByCitation: jest.fn<Promise<string | null>, [string]>(),
    findDocumentIdByTitle: jest.fn<Promise<string | null>, [string]>(),
    findNodeIdByLocator: jest.fn<Promise<string | null>, [string, Locator]>(),
    insertLlmReference: jest.fn<Promise<boolean>, [Record<string, unknown>]>(),
  };
  const llmExtractor: MockLlmExtractor = {
    extractCandidates: jest.fn<
      Promise<ExtractedReferenceCandidate[]>,
      [string, ReferenceExtractionUnitType]
    >(),
  };
  return { nodeRepo, docRepo, llmExtractor };
}

function buildService(
  mocks: ReturnType<typeof buildMocks>,
): ReferenceExtractionService {
  return new ReferenceExtractionService(
    mocks.nodeRepo as unknown as DocumentNodeRepository,
    mocks.docRepo as unknown as DocumentRepository,
    mocks.llmExtractor,
    MOCK_CONFIG,
  );
}

describe('ReferenceExtractionService.extractAndPersist', () => {
  it('returns zero units/references for a document with no document_node rows (not yet index_scope: full) — no explicit gate needed', async () => {
    const mocks = buildMocks();
    mocks.nodeRepo.findAllNodes.mockResolvedValue([]);
    const service = buildService(mocks);

    const result = await service.extractAndPersist('doc-1', '01/2025/QH15');

    expect(result).toEqual({ unitsProcessed: 0, referencesInserted: 0 });
    expect(mocks.llmExtractor.extractCandidates).not.toHaveBeenCalled();
  });

  it('resolves target by citation when targetCitation is present, never falling through to title lookup', async () => {
    const mocks = buildMocks();
    mocks.nodeRepo.findAllNodes.mockResolvedValue([
      row({ id: 'dieu-1', nodeType: 'dieu' }),
    ]);
    mocks.llmExtractor.extractCandidates.mockResolvedValue([candidate()]);
    mocks.docRepo.findDocumentIdByCitation.mockResolvedValue('target-doc-1');
    mocks.docRepo.insertLlmReference.mockResolvedValue(true);
    const service = buildService(mocks);

    const result = await service.extractAndPersist('doc-1', '01/2025/QH15');

    expect(mocks.docRepo.findDocumentIdByCitation).toHaveBeenCalledWith(
      '45/2019/QH14',
    );
    expect(mocks.docRepo.findDocumentIdByTitle).not.toHaveBeenCalled();
    expect(result).toEqual({ unitsProcessed: 1, referencesInserted: 1 });
  });

  it('falls back to title resolution only when targetCitation is null (§3)', async () => {
    const mocks = buildMocks();
    mocks.nodeRepo.findAllNodes.mockResolvedValue([
      row({ id: 'dieu-1', nodeType: 'dieu' }),
    ]);
    mocks.llmExtractor.extractCandidates.mockResolvedValue([
      candidate({ targetCitation: null, targetTitle: 'Bộ luật Dân sự' }),
    ]);
    mocks.docRepo.findDocumentIdByTitle.mockResolvedValue('target-doc-2');
    mocks.docRepo.insertLlmReference.mockResolvedValue(true);
    const service = buildService(mocks);

    await service.extractAndPersist('doc-1', '01/2025/QH15');

    expect(mocks.docRepo.findDocumentIdByCitation).not.toHaveBeenCalled();
    expect(mocks.docRepo.findDocumentIdByTitle).toHaveBeenCalledWith(
      'Bộ luật Dân sự',
    );
  });

  it('drops a self-reference ("Nghị định này") without resolving or storing it (§40)', async () => {
    const mocks = buildMocks();
    mocks.nodeRepo.findAllNodes.mockResolvedValue([
      row({ id: 'dieu-1', nodeType: 'dieu' }),
    ]);
    mocks.llmExtractor.extractCandidates.mockResolvedValue([
      candidate({ targetCitation: null, targetTitle: 'Nghị định này' }),
      candidate({
        targetCitation: null,
        targetTitle: 'Luật Thi hành án dân sự',
      }),
    ]);
    mocks.docRepo.findDocumentIdByTitle.mockResolvedValue(null);
    mocks.docRepo.insertLlmReference.mockResolvedValue(true);
    const service = buildService(mocks);

    const result = await service.extractAndPersist('doc-1', '01/2025/QH15');

    expect(mocks.docRepo.findDocumentIdByTitle).toHaveBeenCalledTimes(1);
    expect(mocks.docRepo.findDocumentIdByTitle).toHaveBeenCalledWith(
      'Luật Thi hành án dân sự',
    );
    expect(mocks.docRepo.insertLlmReference).toHaveBeenCalledTimes(1);
    expect(result.referencesInserted).toBe(1);
  });

  it('resolves neither citation nor title when both are null — targetDocumentId stays null, findNodeIdByLocator never called', async () => {
    const mocks = buildMocks();
    mocks.nodeRepo.findAllNodes.mockResolvedValue([
      row({ id: 'dieu-1', nodeType: 'dieu' }),
    ]);
    mocks.llmExtractor.extractCandidates.mockResolvedValue([
      candidate({ targetCitation: null, targetTitle: null }),
    ]);
    mocks.docRepo.insertLlmReference.mockResolvedValue(true);
    const service = buildService(mocks);

    await service.extractAndPersist('doc-1', '01/2025/QH15');

    expect(mocks.docRepo.findNodeIdByLocator).not.toHaveBeenCalled();
    expect(mocks.docRepo.insertLlmReference).toHaveBeenCalledWith(
      expect.objectContaining({ targetDocumentId: null, targetNodeId: null }),
    );
  });

  it('resolves target node only after targetDocumentId is known, and only when targetNodeLocator is set (§3)', async () => {
    const mocks = buildMocks();
    mocks.nodeRepo.findAllNodes.mockResolvedValue([
      row({ id: 'dieu-1', nodeType: 'dieu' }),
    ]);
    mocks.llmExtractor.extractCandidates.mockResolvedValue([
      candidate({
        targetNodeLocator: { dieu: '10', khoan: null, diem: null },
      }),
    ]);
    mocks.docRepo.findDocumentIdByCitation.mockResolvedValue('target-doc-1');
    mocks.docRepo.findNodeIdByLocator.mockResolvedValue('target-node-1');
    mocks.docRepo.insertLlmReference.mockResolvedValue(true);
    const service = buildService(mocks);

    await service.extractAndPersist('doc-1', '01/2025/QH15');

    expect(mocks.docRepo.findNodeIdByLocator).toHaveBeenCalledWith(
      'target-doc-1',
      { dieu: '10', khoan: null, diem: null },
    );
    expect(mocks.docRepo.insertLlmReference).toHaveBeenCalledWith(
      expect.objectContaining({ targetNodeId: 'target-node-1' }),
    );
  });

  it('never calls findNodeIdByLocator when targetDocumentId could not be resolved, even if targetNodeLocator is set (node-level dangling stays null, not a lookup against nothing)', async () => {
    const mocks = buildMocks();
    mocks.nodeRepo.findAllNodes.mockResolvedValue([
      row({ id: 'dieu-1', nodeType: 'dieu' }),
    ]);
    mocks.llmExtractor.extractCandidates.mockResolvedValue([
      candidate({
        targetNodeLocator: { dieu: '10', khoan: null, diem: null },
      }),
    ]);
    mocks.docRepo.findDocumentIdByCitation.mockResolvedValue(null);
    mocks.docRepo.insertLlmReference.mockResolvedValue(true);
    const service = buildService(mocks);

    await service.extractAndPersist('doc-1', '01/2025/QH15');

    expect(mocks.docRepo.findNodeIdByLocator).not.toHaveBeenCalled();
    expect(mocks.docRepo.insertLlmReference).toHaveBeenCalledWith(
      expect.objectContaining({ targetDocumentId: null, targetNodeId: null }),
    );
  });

  it("resolves sourceNodeId via the unit's own resolveSourceNodeId (in-memory, §3) and passes extractionMethod=llm data through to insertLlmReference", async () => {
    const mocks = buildMocks();
    mocks.nodeRepo.findAllNodes.mockResolvedValue([
      row({ id: 'dieu-5', nodeType: 'dieu', ordinal: '5' }),
      row({
        id: 'khoan-5-2',
        nodeType: 'khoan',
        ordinal: '2',
        parentId: 'dieu-5',
      }),
    ]);
    mocks.llmExtractor.extractCandidates.mockResolvedValue([
      candidate({ sourceLocator: { khoan: '2', diem: null } }),
    ]);
    mocks.docRepo.findDocumentIdByCitation.mockResolvedValue('target-doc-1');
    mocks.docRepo.insertLlmReference.mockResolvedValue(true);
    const service = buildService(mocks);

    await service.extractAndPersist('doc-1', '01/2025/QH15');

    expect(mocks.docRepo.insertLlmReference).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceDocumentId: 'doc-1',
        sourceNodeId: 'khoan-5-2',
        sourceCitation: '01/2025/QH15',
        targetCitation: '45/2019/QH14',
        referenceType: 'amends',
        changeType: 'replace',
        confidence: 0.9,
      }),
    );
  });

  it('applies dedupeCandidates before persisting — an exact duplicate from one LLM response inserts only once', async () => {
    const mocks = buildMocks();
    mocks.nodeRepo.findAllNodes.mockResolvedValue([
      row({ id: 'dieu-1', nodeType: 'dieu' }),
    ]);
    const c = candidate();
    mocks.llmExtractor.extractCandidates.mockResolvedValue([c, { ...c }]);
    mocks.docRepo.findDocumentIdByCitation.mockResolvedValue('target-doc-1');
    mocks.docRepo.insertLlmReference.mockResolvedValue(true);
    const service = buildService(mocks);

    const result = await service.extractAndPersist('doc-1', '01/2025/QH15');

    expect(mocks.docRepo.insertLlmReference).toHaveBeenCalledTimes(1);
    expect(result.referencesInserted).toBe(1);
  });

  it('logs and skips a unit whose LLM call fails entirely, but still processes the remaining units in the same document', async () => {
    const mocks = buildMocks();
    mocks.nodeRepo.findAllNodes.mockResolvedValue([
      row({ id: 'dieu-1', nodeType: 'dieu' }),
      row({ id: 'dieu-2', nodeType: 'dieu', ordinal: '2' }),
    ]);
    mocks.llmExtractor.extractCandidates
      .mockRejectedValueOnce(new Error('LLM exhausted retries'))
      .mockResolvedValueOnce([candidate()]);
    mocks.docRepo.findDocumentIdByCitation.mockResolvedValue('target-doc-1');
    mocks.docRepo.insertLlmReference.mockResolvedValue(true);
    const service = buildService(mocks);

    const result = await service.extractAndPersist('doc-1', '01/2025/QH15');

    expect(result).toEqual({ unitsProcessed: 2, referencesInserted: 1 });
  });

  it("logs and skips a candidate whose persistence throws, without losing the rest of the unit's candidates", async () => {
    const mocks = buildMocks();
    mocks.nodeRepo.findAllNodes.mockResolvedValue([
      row({ id: 'dieu-1', nodeType: 'dieu' }),
    ]);
    mocks.llmExtractor.extractCandidates.mockResolvedValue([
      candidate({ rawText: 'ref A' }),
      candidate({ rawText: 'ref B' }),
    ]);
    mocks.docRepo.findDocumentIdByCitation.mockResolvedValue('target-doc-1');
    mocks.docRepo.insertLlmReference
      .mockRejectedValueOnce(new Error('DB error'))
      .mockResolvedValueOnce(true);
    const service = buildService(mocks);

    const result = await service.extractAndPersist('doc-1', '01/2025/QH15');

    expect(result).toEqual({ unitsProcessed: 1, referencesInserted: 1 });
  });

  it('logs a warning (but still persists) when a can_cu candidate carries a non-null targetNodeLocator — a hard convention violation, near-certain hallucination (§2/§7)', async () => {
    const mocks = buildMocks();
    mocks.nodeRepo.findAllNodes.mockResolvedValue([
      row({ id: 'cancu-1', nodeType: 'can_cu', ordinal: '0' }),
    ]);
    mocks.llmExtractor.extractCandidates.mockResolvedValue([
      candidate({
        targetNodeLocator: { dieu: '10', khoan: null, diem: null },
      }),
    ]);
    mocks.docRepo.findDocumentIdByCitation.mockResolvedValue('target-doc-1');
    mocks.docRepo.findNodeIdByLocator.mockResolvedValue('target-node-1');
    mocks.docRepo.insertLlmReference.mockResolvedValue(true);
    const warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const service = buildService(mocks);

    const result = await service.extractAndPersist('doc-1', '01/2025/QH15');

    // Still resolves/persists normally — the anomaly is logged, not rejected.
    expect(result).toEqual({ unitsProcessed: 1, referencesInserted: 1 });
    expect(mocks.docRepo.insertLlmReference).toHaveBeenCalledWith(
      expect.objectContaining({ targetNodeId: 'target-node-1' }),
    );
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        'can_cu candidate has a non-null targetNodeLocator',
      ),
    );
    warnSpy.mockRestore();
  });

  it('does NOT warn when a dieu-branch candidate carries a targetNodeLocator — expected shape for that branch (§2)', async () => {
    const mocks = buildMocks();
    mocks.nodeRepo.findAllNodes.mockResolvedValue([
      row({ id: 'dieu-1', nodeType: 'dieu' }),
    ]);
    mocks.llmExtractor.extractCandidates.mockResolvedValue([
      candidate({
        targetNodeLocator: { dieu: '10', khoan: null, diem: null },
      }),
    ]);
    mocks.docRepo.findDocumentIdByCitation.mockResolvedValue('target-doc-1');
    mocks.docRepo.findNodeIdByLocator.mockResolvedValue('target-node-1');
    mocks.docRepo.insertLlmReference.mockResolvedValue(true);
    const warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const service = buildService(mocks);

    const result = await service.extractAndPersist('doc-1', '01/2025/QH15');

    expect(result).toEqual({ unitsProcessed: 1, referencesInserted: 1 });
    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});

// Called directly by Stage D's node-level heal
// (docs/plan/stage-d-implementation-plan.md, D2), outside extractAndPersist —
// so its contract is pinned here on its own, not only indirectly through
// insertLlmReference's arguments above.
describe('ReferenceExtractionService.resolveCandidateTarget', () => {
  const LOCATOR = { dieu: '10', khoan: '2', diem: null };

  it('resolves document then node by citation, and never writes', async () => {
    const mocks = buildMocks();
    mocks.docRepo.findDocumentIdByCitation.mockResolvedValue('target-doc');
    mocks.docRepo.findNodeIdByLocator.mockResolvedValue('target-node');
    const service = buildService(mocks);

    const result = await service.resolveCandidateTarget({
      targetCitation: '45/2019/QH14',
      targetTitle: 'Bộ luật Lao động',
      targetNodeLocator: LOCATOR,
    });

    expect(result).toEqual({
      targetDocumentId: 'target-doc',
      targetNodeId: 'target-node',
    });
    expect(mocks.docRepo.findDocumentIdByCitation).toHaveBeenCalledWith(
      '45/2019/QH14',
    );
    expect(mocks.docRepo.findDocumentIdByTitle).not.toHaveBeenCalled();
    expect(mocks.docRepo.findNodeIdByLocator).toHaveBeenCalledWith(
      'target-doc',
      LOCATOR,
    );
    expect(mocks.docRepo.insertLlmReference).not.toHaveBeenCalled();
  });

  it('falls back to title only when targetCitation is null', async () => {
    const mocks = buildMocks();
    mocks.docRepo.findDocumentIdByTitle.mockResolvedValue('title-doc');
    const service = buildService(mocks);

    const result = await service.resolveCandidateTarget({
      targetCitation: null,
      targetTitle: 'Bộ luật Lao động',
      targetNodeLocator: null,
    });

    expect(result).toEqual({
      targetDocumentId: 'title-doc',
      targetNodeId: null,
    });
    expect(mocks.docRepo.findDocumentIdByCitation).not.toHaveBeenCalled();
    expect(mocks.docRepo.findNodeIdByLocator).not.toHaveBeenCalled();
  });

  it('returns both null without a node lookup when the target document is not in the corpus', async () => {
    const mocks = buildMocks();
    mocks.docRepo.findDocumentIdByCitation.mockResolvedValue(null);
    const service = buildService(mocks);

    const result = await service.resolveCandidateTarget({
      targetCitation: '99/1999/QH10',
      targetTitle: null,
      targetNodeLocator: LOCATOR,
    });

    expect(result).toEqual({ targetDocumentId: null, targetNodeId: null });
    expect(mocks.docRepo.findNodeIdByLocator).not.toHaveBeenCalled();
  });

  it('returns targetDocumentId with a null targetNodeId when the locator names a node that does not exist (node-level dangling)', async () => {
    const mocks = buildMocks();
    mocks.docRepo.findDocumentIdByCitation.mockResolvedValue('target-doc');
    mocks.docRepo.findNodeIdByLocator.mockResolvedValue(null);
    const service = buildService(mocks);

    const result = await service.resolveCandidateTarget({
      targetCitation: '45/2019/QH14',
      targetTitle: null,
      targetNodeLocator: LOCATOR,
    });

    expect(result).toEqual({
      targetDocumentId: 'target-doc',
      targetNodeId: null,
    });
  });
});
