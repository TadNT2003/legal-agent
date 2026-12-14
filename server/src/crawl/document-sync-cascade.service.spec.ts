import { DocumentSyncCascadeService } from './document-sync-cascade.service';

describe('DocumentSyncCascadeService', () => {
  let service: DocumentSyncCascadeService;
  let mockVbplCrawl: jest.Mocked<any>;
  let mockCongbaoCrawl: jest.Mocked<any>;
  let mockChinhPhuCrawl: jest.Mocked<any>;
  let mockDocumentRepo: jest.Mocked<any>;
  let mockPipelineLog: jest.Mocked<any>;
  let mockDocumentLevelHeal: jest.Mocked<any>;

  beforeEach(() => {
    mockVbplCrawl = { syncDocumentByCitation: jest.fn() };
    mockCongbaoCrawl = { syncDocumentByCitation: jest.fn() };
    mockChinhPhuCrawl = { syncDocumentByCitation: jest.fn() };
    mockDocumentRepo = {
      checkCitationGate: jest.fn().mockResolvedValue({ blocked: false }),
    };
    mockPipelineLog = { log: jest.fn().mockResolvedValue(undefined) };
    mockDocumentLevelHeal = {
      heal: jest.fn().mockResolvedValue({ healedReferences: 0 }),
    };

    service = new DocumentSyncCascadeService(
      mockVbplCrawl,
      mockCongbaoCrawl,
      mockChinhPhuCrawl,
      mockDocumentRepo,
      mockPipelineLog,
      mockDocumentLevelHeal,
    );
  });

  describe('syncByCitation', () => {
    it('short-circuits on Gate 0 before any source is tried', async () => {
      mockDocumentRepo.checkCitationGate.mockResolvedValue({
        blocked: true,
        reason: 'already resolved, settled status',
      });

      const result = await service.syncByCitation({ citation: '01/2025/QH15' });

      expect(result).toEqual({
        source: null,
        outcome: 'blocked_by_gate0',
        reason: 'already resolved, settled status',
      });
      expect(mockVbplCrawl.syncDocumentByCitation).not.toHaveBeenCalled();
      expect(mockCongbaoCrawl.syncDocumentByCitation).not.toHaveBeenCalled();
      expect(mockChinhPhuCrawl.syncDocumentByCitation).not.toHaveBeenCalled();
    });

    it('stops at vbpl.vn when it hits, never trying congbao or vanban', async () => {
      mockVbplCrawl.syncDocumentByCitation.mockResolvedValue({
        found: true,
        result: { documentId: 'doc-1', changed: true, healedReferences: 0 },
      });

      const result = await service.syncByCitation({ citation: '01/2025/QH15' });

      expect(result).toEqual({
        source: 'vbpl.vn',
        result: { documentId: 'doc-1', changed: true, healedReferences: 0 },
      });
      expect(mockCongbaoCrawl.syncDocumentByCitation).not.toHaveBeenCalled();
      expect(mockChinhPhuCrawl.syncDocumentByCitation).not.toHaveBeenCalled();
    });

    it('falls through to congbao when vbpl.vn misses, then stops', async () => {
      mockVbplCrawl.syncDocumentByCitation.mockResolvedValue({ found: false });
      mockCongbaoCrawl.syncDocumentByCitation.mockResolvedValue({
        found: true,
        result: { documentId: 'doc-2', changed: true, hasFullText: true },
      });

      const result = await service.syncByCitation({
        citation: '58/2014/NĐ-CP',
      });

      expect(result).toEqual({
        source: 'congbao.chinhphu.vn',
        result: { documentId: 'doc-2', changed: true, hasFullText: true },
      });
      expect(mockChinhPhuCrawl.syncDocumentByCitation).not.toHaveBeenCalled();
    });

    it('falls through to vanban.chinhphu.vn as the last resort when both other sources miss', async () => {
      mockVbplCrawl.syncDocumentByCitation.mockResolvedValue({ found: false });
      mockCongbaoCrawl.syncDocumentByCitation.mockResolvedValue({
        found: false,
      });
      mockChinhPhuCrawl.syncDocumentByCitation.mockResolvedValue({
        found: true,
        result: { documentId: 'doc-3', changed: true, hasFullText: false },
      });

      const result = await service.syncByCitation({ citation: 'Không số' });

      expect(result).toEqual({
        source: 'vanban.chinhphu.vn',
        result: { documentId: 'doc-3', changed: true, hasFullText: false },
      });
    });

    it("returns a hit's own skippedReason as-is rather than falling through", async () => {
      mockVbplCrawl.syncDocumentByCitation.mockResolvedValue({
        found: true,
        result: {
          documentId: null,
          changed: false,
          skippedReason: 'cấu trúc lạ: 0 Điều node',
          healedReferences: 0,
        },
      });

      const result = await service.syncByCitation({ citation: '01/2025/QH15' });

      expect(result).toEqual({
        source: 'vbpl.vn',
        result: expect.objectContaining({
          skippedReason: 'cấu trúc lạ: 0 Điều node',
        }),
      });
      expect(mockCongbaoCrawl.syncDocumentByCitation).not.toHaveBeenCalled();
    });

    it("still tries vanban.chinhphu.vn when congbao's text is rejected at Gate 3 (105/2023/QH15)", async () => {
      const rejected = {
        documentId: null,
        changed: false,
        skippedReason: 'cấu trúc lạ: 0 Điều node',
        hasFullText: false,
        rejectedAtGate3: true,
      };
      mockVbplCrawl.syncDocumentByCitation.mockResolvedValue({ found: false });
      mockCongbaoCrawl.syncDocumentByCitation.mockResolvedValue({
        found: true,
        result: rejected,
      });
      mockChinhPhuCrawl.syncDocumentByCitation.mockResolvedValue({
        found: true,
        result: { documentId: 'doc-3', changed: true, hasFullText: true },
      });

      const result = await service.syncByCitation({
        citation: '105/2023/QH15',
      });

      expect(result).toEqual({
        source: 'vanban.chinhphu.vn',
        result: { documentId: 'doc-3', changed: true, hasFullText: true },
      });
      expect(mockPipelineLog.log).toHaveBeenCalledWith(
        expect.objectContaining({
          source: 'congbao.chinhphu.vn',
          outcome: 'fallback_triggered',
          reason: expect.stringContaining('rejected at Gate 3'),
        }),
      );
    });

    it("returns congbao's Gate 3 reject, not not_found, when vanban.chinhphu.vn misses too", async () => {
      const rejected = {
        documentId: null,
        changed: false,
        skippedReason: 'cấu trúc lạ: 0 Điều node',
        hasFullText: false,
        rejectedAtGate3: true,
      };
      mockVbplCrawl.syncDocumentByCitation.mockResolvedValue({ found: false });
      mockCongbaoCrawl.syncDocumentByCitation.mockResolvedValue({
        found: true,
        result: rejected,
      });
      mockChinhPhuCrawl.syncDocumentByCitation.mockResolvedValue({
        found: false,
      });

      const result = await service.syncByCitation({
        citation: '105/2023/QH15',
      });

      expect(result).toEqual({
        source: 'congbao.chinhphu.vn',
        result: rejected,
      });
    });

    it('returns terminal not_found with all 3 attempted sources when every source misses', async () => {
      mockVbplCrawl.syncDocumentByCitation.mockResolvedValue({ found: false });
      mockCongbaoCrawl.syncDocumentByCitation.mockResolvedValue({
        found: false,
      });
      mockChinhPhuCrawl.syncDocumentByCitation.mockResolvedValue({
        found: false,
      });

      const result = await service.syncByCitation({ citation: 'nonexistent' });

      expect(result).toEqual({
        source: null,
        outcome: 'not_found',
        attemptedSources: [
          'vbpl.vn',
          'congbao.chinhphu.vn',
          'vanban.chinhphu.vn',
        ],
        errors: [],
      });
    });

    it('catches a source that throws, logs it, falls through, and surfaces it in errors', async () => {
      mockVbplCrawl.syncDocumentByCitation.mockRejectedValue(
        new Error('vbpl.vn unreachable'),
      );
      mockCongbaoCrawl.syncDocumentByCitation.mockResolvedValue({
        found: true,
        result: { documentId: 'doc-2', changed: true, hasFullText: true },
      });

      const result = await service.syncByCitation({
        citation: '58/2014/NĐ-CP',
      });

      expect(result).toEqual({
        source: 'congbao.chinhphu.vn',
        result: { documentId: 'doc-2', changed: true, hasFullText: true },
      });
      expect(mockPipelineLog.log).toHaveBeenCalledWith(
        expect.objectContaining({
          source: 'vbpl.vn',
          outcome: 'error',
          reason: 'vbpl.vn unreachable',
        }),
      );
    });

    it("surfaces every source's error in the terminal not_found result when all 3 throw", async () => {
      mockVbplCrawl.syncDocumentByCitation.mockRejectedValue(
        new Error('vbpl.vn down'),
      );
      mockCongbaoCrawl.syncDocumentByCitation.mockRejectedValue(
        new Error('congbao down'),
      );
      mockChinhPhuCrawl.syncDocumentByCitation.mockRejectedValue(
        new Error('vanban down'),
      );

      const result = await service.syncByCitation({ citation: 'x' });

      expect(result).toEqual({
        source: null,
        outcome: 'not_found',
        attemptedSources: [
          'vbpl.vn',
          'congbao.chinhphu.vn',
          'vanban.chinhphu.vn',
        ],
        errors: [
          { source: 'vbpl.vn', error: 'vbpl.vn down' },
          { source: 'congbao.chinhphu.vn', error: 'congbao down' },
          { source: 'vanban.chinhphu.vn', error: 'vanban down' },
        ],
      });
    });

    it('threads force and a single shared runId to every source call', async () => {
      mockVbplCrawl.syncDocumentByCitation.mockResolvedValue({ found: false });
      mockCongbaoCrawl.syncDocumentByCitation.mockResolvedValue({
        found: false,
      });
      mockChinhPhuCrawl.syncDocumentByCitation.mockResolvedValue({
        found: false,
      });

      const input = { citation: 'x', force: true };
      await service.syncByCitation(input, 'shared-run-id');

      expect(mockVbplCrawl.syncDocumentByCitation).toHaveBeenCalledWith(
        input,
        true,
        'shared-run-id',
      );
      expect(mockCongbaoCrawl.syncDocumentByCitation).toHaveBeenCalledWith(
        input,
        true,
        'shared-run-id',
      );
      expect(mockChinhPhuCrawl.syncDocumentByCitation).toHaveBeenCalledWith(
        input,
        true,
        'shared-run-id',
      );
    });
  });

  describe('syncByCitationsBatch', () => {
    it('aggregates synced/skipped/notFound counts and calls onProgress per item', async () => {
      mockVbplCrawl.syncDocumentByCitation
        .mockResolvedValueOnce({
          found: true,
          result: { documentId: 'doc-1', changed: true, healedReferences: 0 },
        })
        .mockResolvedValueOnce({
          found: true,
          result: {
            documentId: null,
            changed: false,
            skippedReason: 'unchanged',
            healedReferences: 0,
          },
        })
        .mockResolvedValueOnce({ found: false });
      mockCongbaoCrawl.syncDocumentByCitation.mockResolvedValue({
        found: false,
      });
      mockChinhPhuCrawl.syncDocumentByCitation.mockResolvedValue({
        found: false,
      });
      mockDocumentLevelHeal.heal.mockResolvedValue({ healedReferences: 3 });
      const onProgress = jest.fn();

      const summary = await service.syncByCitationsBatch(
        [{ citation: 'a' }, { citation: 'b' }, { citation: 'c' }],
        { onProgress },
      );

      expect(summary).toEqual({
        totalCitations: 3,
        synced: 1,
        skipped: 1,
        notFound: 1,
        healedReferences: 3,
        errors: [],
      });
      expect(onProgress).toHaveBeenCalledTimes(3);
      expect(onProgress).toHaveBeenNthCalledWith(3, 3, 3);
    });

    it('collects a per-citation exception into errors rather than aborting the batch', async () => {
      mockDocumentRepo.checkCitationGate.mockRejectedValueOnce(
        new Error('db down'),
      );
      mockDocumentRepo.checkCitationGate.mockResolvedValue({ blocked: false });
      mockVbplCrawl.syncDocumentByCitation.mockResolvedValue({
        found: true,
        result: { documentId: 'doc-2', changed: true, healedReferences: 0 },
      });

      const summary = await service.syncByCitationsBatch([
        { citation: 'a' },
        { citation: 'b' },
      ]);

      expect(summary.errors).toEqual([{ citation: 'a', error: 'db down' }]);
      expect(summary.synced).toBe(1);
    });
  });
});
