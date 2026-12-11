import { Logger, NotFoundException } from '@nestjs/common';
import { DocumentLevelHealService } from './document-level-heal.service';
import type {
  DanglingReferenceRow,
  DocumentRepository,
} from '../persistence/document.repository';

type Outcome = 'updated' | 'merged';

function row(
  partial: Partial<DanglingReferenceRow> & { id: string },
): DanglingReferenceRow {
  return {
    sourceDocumentId: 'src-1',
    sourceNodeId: 'node-1',
    referenceType: 'has_basis',
    changeType: null,
    rawCitationText: `Căn cứ ${partial.targetCitation ?? '45/2019/QH14'}`,
    targetCitation: '45/2019/QH14',
    ...partial,
  };
}

function buildService() {
  const docRepo = {
    findDocumentIdByCitation: jest.fn<Promise<string | null>, [string]>(),
    findDanglingByTargetCitation: jest.fn<
      Promise<DanglingReferenceRow[]>,
      [string | undefined]
    >(),
    resolveDanglingReferenceTarget: jest.fn<
      Promise<Outcome>,
      [DanglingReferenceRow, string]
    >(),
  };
  const service = new DocumentLevelHealService(
    docRepo as unknown as DocumentRepository,
  );
  return { service, docRepo };
}

describe('DocumentLevelHealService.heal', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('heals rows whose target citation now resolves and skips the rest', async () => {
    const { service, docRepo } = buildService();
    docRepo.findDanglingByTargetCitation.mockResolvedValue([
      row({ id: 'r1', targetCitation: '45/2019/QH14' }),
      row({ id: 'r2', targetCitation: '99/1999/QH10' }),
    ]);
    docRepo.findDocumentIdByCitation.mockImplementation((c) =>
      Promise.resolve(c === '45/2019/QH14' ? 'target-1' : null),
    );
    docRepo.resolveDanglingReferenceTarget.mockResolvedValue('updated');

    const result = await service.heal();

    expect(docRepo.findDanglingByTargetCitation).toHaveBeenCalledWith(
      undefined,
    );
    expect(docRepo.resolveDanglingReferenceTarget).toHaveBeenCalledTimes(1);
    expect(docRepo.resolveDanglingReferenceTarget).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'r1' }),
      'target-1',
    );
    expect(result).toMatchObject({
      scanned: 2,
      healedReferences: 1,
      updated: 1,
      merged: 0,
      affectedSourceDocumentIds: ['src-1'],
    });
    expect(result.healed).toEqual([
      expect.objectContaining({
        refId: 'r1',
        targetDocumentId: 'target-1',
        targetCitation: '45/2019/QH14',
        outcome: 'updated',
      }),
    ]);
  });

  it('looks each distinct citation up once, including misses', async () => {
    const { service, docRepo } = buildService();
    docRepo.findDanglingByTargetCitation.mockResolvedValue([
      row({ id: 'r1', targetCitation: 'A' }),
      row({ id: 'r2', targetCitation: 'A' }),
      row({ id: 'r3', targetCitation: 'missing' }),
      row({ id: 'r4', targetCitation: 'missing' }),
    ]);
    docRepo.findDocumentIdByCitation.mockImplementation((c) =>
      Promise.resolve(c === 'A' ? 'doc-a' : null),
    );
    docRepo.resolveDanglingReferenceTarget.mockResolvedValue('updated');

    const result = await service.heal();

    expect(docRepo.findDocumentIdByCitation).toHaveBeenCalledTimes(2);
    expect(result.healedReferences).toBe(2);
  });

  it('counts merged duplicates separately and de-duplicates affected source documents', async () => {
    const { service, docRepo } = buildService();
    docRepo.findDanglingByTargetCitation.mockResolvedValue([
      row({ id: 'r1', sourceDocumentId: 'src-1' }),
      row({ id: 'r2', sourceDocumentId: 'src-1' }),
      row({ id: 'r3', sourceDocumentId: 'src-2' }),
      row({ id: 'r4', sourceDocumentId: null }),
    ]);
    docRepo.findDocumentIdByCitation.mockResolvedValue('target-1');
    docRepo.resolveDanglingReferenceTarget
      .mockResolvedValueOnce('updated')
      .mockResolvedValueOnce('merged')
      .mockResolvedValueOnce('updated')
      .mockResolvedValueOnce('updated');

    const result = await service.heal();

    expect(result).toMatchObject({
      scanned: 4,
      healedReferences: 4,
      updated: 3,
      merged: 1,
    });
    expect(result.affectedSourceDocumentIds.sort()).toEqual(['src-1', 'src-2']);
  });

  it('scopes the scan to one citation when given', async () => {
    const { service, docRepo } = buildService();
    docRepo.findDocumentIdByCitation.mockResolvedValue('target-1');
    docRepo.findDanglingByTargetCitation.mockResolvedValue([
      row({ id: 'r1', targetCitation: '45/2019/QH14' }),
    ]);
    docRepo.resolveDanglingReferenceTarget.mockResolvedValue('updated');

    const result = await service.heal('45/2019/QH14');

    expect(docRepo.findDanglingByTargetCitation).toHaveBeenCalledWith(
      '45/2019/QH14',
    );
    expect(result.healedReferences).toBe(1);
  });

  it('throws NotFoundException for a citation no document carries, without scanning', async () => {
    const { service, docRepo } = buildService();
    docRepo.findDocumentIdByCitation.mockResolvedValue(null);

    await expect(service.heal('99/1999/QH10')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(docRepo.findDanglingByTargetCitation).not.toHaveBeenCalled();
  });

  it('returns an empty result when nothing is dangling', async () => {
    const { service, docRepo } = buildService();
    docRepo.findDanglingByTargetCitation.mockResolvedValue([]);

    const result = await service.heal();

    expect(result).toEqual({
      scanned: 0,
      healedReferences: 0,
      updated: 0,
      merged: 0,
      affectedSourceDocumentIds: [],
      healed: [],
    });
  });
});
