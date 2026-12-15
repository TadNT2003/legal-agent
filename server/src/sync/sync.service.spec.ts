import { NotFoundException } from '@nestjs/common';
import { SyncService } from './sync.service';
import type { DocumentRepository } from '../persistence/document.repository';
import type { DocumentNodeRepository } from '../persistence/document-node.repository';
import type { ReferenceExtractionService } from '../reference-extraction/reference-extraction.service';

interface MockDb {
  query: {
    document: {
      findFirst: jest.Mock<Promise<unknown>, [unknown]>;
    };
  };
}

function buildMockDb(): MockDb {
  return {
    query: {
      document: {
        findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      },
    },
  };
}

function buildService(mockDb: MockDb) {
  const nodeRepo = {
    syncNodes: jest.fn<
      Promise<{
        outcome: 'synced' | 'empty' | 'rejected';
        nodeCount?: number;
        anomalies?: string[];
        reason?: string;
      }>,
      [string, { fullText: string | null }, boolean]
    >(),
  };
  const referenceExtraction = {
    extractAndPersist: jest.fn<
      Promise<{ unitsProcessed: number; referencesInserted: number }>,
      [string, string]
    >(),
  };
  const docRepo = {
    getDb: jest.fn().mockReturnValue(mockDb),
  };

  const service = new SyncService(
    docRepo as unknown as DocumentRepository,
    nodeRepo as unknown as DocumentNodeRepository,
    referenceExtraction as unknown as ReferenceExtractionService,
  );

  return { service, nodeRepo, referenceExtraction, docRepo };
}

describe('SyncService.reExtractLlmRefs', () => {
  it('throws NotFoundException when the document does not exist', async () => {
    const mockDb = buildMockDb();
    mockDb.query.document.findFirst.mockResolvedValue(undefined);
    const { service } = buildService(mockDb);

    await expect(service.reExtractLlmRefs('doc-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it("calls extractAndPersist with the document's own citationId and returns the merged result", async () => {
    const mockDb = buildMockDb();
    mockDb.query.document.findFirst.mockResolvedValue({
      citationId: '01/2025/QH15',
    });
    const { service, referenceExtraction } = buildService(mockDb);
    referenceExtraction.extractAndPersist.mockResolvedValue({
      unitsProcessed: 3,
      referencesInserted: 2,
    });

    const result = await service.reExtractLlmRefs('doc-1');

    expect(referenceExtraction.extractAndPersist).toHaveBeenCalledWith(
      'doc-1',
      '01/2025/QH15',
    );
    expect(result).toEqual({
      documentId: 'doc-1',
      citationId: '01/2025/QH15',
      unitsProcessed: 3,
      referencesInserted: 2,
    });
  });
});

describe('SyncService.rebuildDocumentNodes', () => {
  it('throws NotFoundException when the document does not exist', async () => {
    const mockDb = buildMockDb();
    mockDb.query.document.findFirst.mockResolvedValue(undefined);
    const { service } = buildService(mockDb);

    await expect(service.rebuildDocumentNodes('doc-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('passes contentChanged=true unconditionally, and the stored rawSource.fullText, to syncNodes', async () => {
    const mockDb = buildMockDb();
    mockDb.query.document.findFirst.mockResolvedValue({
      citationId: '01/2025/QH15',
      rawSource: { fullText: 'Điều 1. Test' },
    });
    const { service, nodeRepo, referenceExtraction } = buildService(mockDb);
    nodeRepo.syncNodes.mockResolvedValue({
      outcome: 'synced',
      nodeCount: 1,
      anomalies: [],
    });
    referenceExtraction.extractAndPersist.mockResolvedValue({
      unitsProcessed: 1,
      referencesInserted: 0,
    });

    await service.rebuildDocumentNodes('doc-1');

    expect(nodeRepo.syncNodes).toHaveBeenCalledWith(
      'doc-1',
      { fullText: 'Điều 1. Test' },
      true,
    );
  });

  it('treats a null rawSource as fullText: null rather than throwing', async () => {
    const mockDb = buildMockDb();
    mockDb.query.document.findFirst.mockResolvedValue({
      citationId: '01/2025/QH15',
      rawSource: null,
    });
    const { service, nodeRepo } = buildService(mockDb);
    nodeRepo.syncNodes.mockResolvedValue({ outcome: 'empty' });

    await service.rebuildDocumentNodes('doc-1');

    expect(nodeRepo.syncNodes).toHaveBeenCalledWith(
      'doc-1',
      { fullText: null },
      true,
    );
  });

  it('chains Stage C in the same call when the rebuild is "synced", and returns both results merged', async () => {
    const mockDb = buildMockDb();
    mockDb.query.document.findFirst.mockResolvedValue({
      citationId: '01/2025/QH15',
      rawSource: { fullText: 'Điều 1. Test' },
    });
    const { service, nodeRepo, referenceExtraction } = buildService(mockDb);
    nodeRepo.syncNodes.mockResolvedValue({
      outcome: 'synced',
      nodeCount: 5,
      anomalies: [],
    });
    referenceExtraction.extractAndPersist.mockResolvedValue({
      unitsProcessed: 2,
      referencesInserted: 1,
    });

    const result = await service.rebuildDocumentNodes('doc-1');

    expect(referenceExtraction.extractAndPersist).toHaveBeenCalledWith(
      'doc-1',
      '01/2025/QH15',
    );
    expect(result).toEqual({
      documentId: 'doc-1',
      citationId: '01/2025/QH15',
      nodeSyncOutcome: 'synced',
      nodeCount: 5,
      structureAnomalies: [],
      unitsProcessed: 2,
      referencesInserted: 1,
    });
  });

  it('does not call Stage C when the rebuild outcome is "empty"', async () => {
    const mockDb = buildMockDb();
    mockDb.query.document.findFirst.mockResolvedValue({
      citationId: '01/2025/QH15',
      rawSource: { fullText: null },
    });
    const { service, nodeRepo, referenceExtraction } = buildService(mockDb);
    nodeRepo.syncNodes.mockResolvedValue({ outcome: 'empty' });

    const result = await service.rebuildDocumentNodes('doc-1');

    expect(referenceExtraction.extractAndPersist).not.toHaveBeenCalled();
    expect(result).toEqual({
      documentId: 'doc-1',
      citationId: '01/2025/QH15',
      nodeSyncOutcome: 'empty',
    });
  });

  it('does not call Stage C when the rebuild is "rejected" (Gate 3), and surfaces the reject reason', async () => {
    const mockDb = buildMockDb();
    mockDb.query.document.findFirst.mockResolvedValue({
      citationId: '01/2025/QH15',
      rawSource: { fullText: 'nội dung không có Điều nào cả' },
    });
    const { service, nodeRepo, referenceExtraction } = buildService(mockDb);
    nodeRepo.syncNodes.mockResolvedValue({
      outcome: 'rejected',
      reason: 'cấu trúc lạ: 0 Điều node found after parsing the document body',
    });

    const result = await service.rebuildDocumentNodes('doc-1');

    expect(referenceExtraction.extractAndPersist).not.toHaveBeenCalled();
    expect(result).toEqual({
      documentId: 'doc-1',
      citationId: '01/2025/QH15',
      nodeSyncOutcome: 'rejected',
      rejectReason:
        'cấu trúc lạ: 0 Điều node found after parsing the document body',
    });
  });

  it('does not throw and still returns the rebuild result when Stage C itself fails after a successful rebuild', async () => {
    const mockDb = buildMockDb();
    mockDb.query.document.findFirst.mockResolvedValue({
      citationId: '01/2025/QH15',
      rawSource: { fullText: 'Điều 1. Test' },
    });
    const { service, nodeRepo, referenceExtraction } = buildService(mockDb);
    nodeRepo.syncNodes.mockResolvedValue({
      outcome: 'synced',
      nodeCount: 3,
      anomalies: [],
    });
    referenceExtraction.extractAndPersist.mockRejectedValue(
      new Error('Bifrost unreachable'),
    );

    const result = await service.rebuildDocumentNodes('doc-1');

    expect(result).toEqual({
      documentId: 'doc-1',
      citationId: '01/2025/QH15',
      nodeSyncOutcome: 'synced',
      nodeCount: 3,
      structureAnomalies: [],
      unitsProcessed: undefined,
      referencesInserted: undefined,
    });
  });
});
