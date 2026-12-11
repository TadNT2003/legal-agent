import { DanglingReferenceAuditService } from './dangling-reference-audit.service';
import type { DocumentRepository } from '../persistence/document.repository';

describe('DanglingReferenceAuditService.list', () => {
  it('echoes the bucket and page, and serialises createdAt to ISO for both Date and string driver values', async () => {
    const docRepo = {
      listDanglingReferences: jest.fn().mockResolvedValue({
        total: 2,
        items: [
          { id: 'a', createdAt: new Date('2026-01-02T03:04:05Z') },
          // better-sqlite3 hands back text, not a Date
          { id: 'b', createdAt: '2026-01-01T00:00:00Z' },
        ],
      }),
    };
    const service = new DanglingReferenceAuditService(
      docRepo as unknown as DocumentRepository,
    );
    const filters = {
      taxonomy: 'document' as const,
      limit: 2,
      offset: 4,
    };

    const result = await service.list(filters);

    expect(docRepo.listDanglingReferences).toHaveBeenCalledWith(filters);
    expect(result).toMatchObject({
      taxonomy: 'document',
      total: 2,
      limit: 2,
      offset: 4,
    });
    expect(result.items.map((i) => i.createdAt)).toEqual([
      '2026-01-02T03:04:05.000Z',
      '2026-01-01T00:00:00.000Z',
    ]);
  });
});
