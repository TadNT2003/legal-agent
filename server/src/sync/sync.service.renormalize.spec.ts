import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SyncService } from './sync.service';
import type { DocumentRepository } from '../persistence/document.repository';
import type { DocumentNodeRepository } from '../persistence/document-node.repository';
import type { ReferenceExtractionService } from '../reference-extraction/reference-extraction.service';
import { normalizeLegalText } from '../text-normalization/legal-text-normalizer';

const ORIGINAL = [
  'Căn cứ Luật Tổ chức Chính phủ;',
  'Điều 1. Phạm vi điều chỉnh',
  '1. Nghị định này quy định chi tiết một số điều của',
  'Luật Bảo hiểm y tế.',
].join('\n');
const REFLOWED = normalizeLegalText(ORIGINAL, 'congbao-pdf').text;

function storedDoc(
  id: string,
  rawSource: Record<string, unknown> | null,
): { id: string; citationId: string; rawSource: unknown } {
  return { id, citationId: `${id}/2015/NĐ-CP`, rawSource };
}

function congbaoRawSource(fullText: string, originalText = ORIGINAL) {
  return {
    source: 'congbao.chinhphu.vn',
    fullText,
    originalText,
    textNormalization: { profile: 'congbao-pdf', applied: {} },
  };
}

function buildService(docs: ReturnType<typeof storedDoc>[]) {
  const where = jest.fn().mockResolvedValue(undefined);
  const set = jest.fn().mockReturnValue({ where });
  const db = {
    query: { document: { findMany: jest.fn().mockResolvedValue(docs) } },
    update: jest.fn().mockReturnValue({ set }),
  };
  const service = new SyncService(
    { getDb: () => db } as unknown as DocumentRepository,
    {} as DocumentNodeRepository,
    {} as ReferenceExtractionService,
  );
  const rebuild = jest
    .spyOn(service, 'rebuildDocumentNodes')
    .mockImplementation((documentId) =>
      Promise.resolve({
        documentId,
        citationId: 'x',
        nodeSyncOutcome: 'synced' as const,
        nodeCount: 3,
        unitsProcessed: 1,
        referencesInserted: 2,
      }),
    );
  return { service, db, set, rebuild };
}

describe('SyncService.renormalizeText', () => {
  it('refuses to write without explicit documentIds', async () => {
    const { service } = buildService([]);
    await expect(service.renormalizeText(undefined, false)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('reports a missing document', async () => {
    const { service } = buildService([storedDoc('a', null)]);
    await expect(service.renormalizeText(['a', 'b'], true)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('dry-runs without writing: would_change / unchanged / skipped', async () => {
    const { service, db, rebuild } = buildService([
      storedDoc('stale', congbaoRawSource(ORIGINAL)),
      storedDoc('current', congbaoRawSource(REFLOWED)),
      storedDoc('ocr', { source: 'vanban.chinhphu.vn', fullText: ORIGINAL }),
    ]);

    const results = await service.renormalizeText(undefined, true);

    expect(results.map((r) => [r.documentId, r.outcome])).toEqual([
      ['stale', 'would_change'],
      ['current', 'unchanged'],
      ['ocr', 'skipped'],
    ]);
    expect(results[0]).toMatchObject({
      profile: 'congbao-pdf',
      lines: { before: 4, after: 3 },
      applied: { hardWrapsReflowed: 1 },
    });
    expect(db.update).not.toHaveBeenCalled();
    expect(rebuild).not.toHaveBeenCalled();
  });

  it('replaces fullText (keeping the original) and rebuilds the node tree', async () => {
    const { service, set, rebuild } = buildService([
      storedDoc('stale', congbaoRawSource(ORIGINAL)),
    ]);

    const [result] = await service.renormalizeText(['stale'], false);

    expect(result.outcome).toBe('renormalized');
    expect(result.rebuild).toMatchObject({ referencesInserted: 2 });
    expect(rebuild).toHaveBeenCalledWith('stale');
    const written = (set.mock.calls[0] as [{ rawSource: unknown }])[0]
      .rawSource;
    expect(written).toMatchObject({
      source: 'congbao.chinhphu.vn',
      fullText: REFLOWED,
      originalText: ORIGINAL,
      textNormalization: {
        profile: 'congbao-pdf',
        applied: expect.objectContaining({ hardWrapsReflowed: 1 }) as unknown,
      },
    });
  });

  it('writes nothing when the re-normalized text would fail Gate 3', async () => {
    const original = 'Một đoạn văn bản\nkhông có Điều nào.';
    const { service, db, rebuild } = buildService([
      storedDoc('odd', congbaoRawSource('Văn bản cũ', original)),
    ]);

    const [result] = await service.renormalizeText(['odd'], false);

    expect(result.outcome).toBe('skipped');
    expect(result.reason).toMatch(/0 Điều/);
    expect(db.update).not.toHaveBeenCalled();
    expect(rebuild).not.toHaveBeenCalled();
  });
});
