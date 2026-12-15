import { CrawlService, SyncDocumentResult, SyncSummary } from './crawl.service';
import type {
  RawVbplPage,
  VbplSearchFilters,
  VbplSearchResult,
  VbplScope,
} from './vbpl-document.interface';
import type { ParsedVbplDocument } from './vbpl-document.interface';

jest.mock('./vbpl.parser', () => ({
  parseVbplPage: jest.fn(),
  parseVbplSearchPage: jest.fn(),
}));

import { parseVbplPage, parseVbplSearchPage } from './vbpl.parser';

const mockParseVbplPage = parseVbplPage as jest.MockedFunction<
  typeof parseVbplPage
>;
const mockParseVbplSearchPage = parseVbplSearchPage as jest.MockedFunction<
  typeof parseVbplSearchPage
>;

const makeParsedDoc = (
  scope: VbplScope = 'trung-uong',
): ParsedVbplDocument => ({
  sourceUrl: 'https://vbpl.vn/GetLawDetail?tempLawsId=123',
  scope,
  title: 'Luật Test',
  fullText: 'Full text content',
  attributes: {
    citation: '01/2025/QH15',
    documentType: 'Luật',
    industry: null,
    field: null,
    issuingBody: 'Quốc hội',
    signerTitle: null,
    signerName: null,
    issuedDateRaw: '01/01/2025',
    effectiveDateRaw: '01/06/2025',
    expiryDateRaw: null,
    validityStatusRaw: 'còn hiệu lực',
  },
  relations: [],
  consolidation: {
    consolidatesRawTitles: [],
    consolidatedIntoRawTitles: [],
  },
  originalDocumentUrls: [],
});

describe('CrawlService', () => {
  let service: CrawlService;
  let mockSitemap: jest.Mocked<any>;
  let mockClient: jest.Mocked<any>;
  let mockRepo: jest.Mocked<any>;
  let mockNodeRepo: jest.Mocked<any>;
  let mockPipelineLog: jest.Mocked<any>;
  let mockTextExtractor: jest.Mocked<any>;
  let mockDownloadService: jest.Mocked<any>;
  let mockReferenceExtraction: jest.Mocked<any>;
  let mockDocumentLevelHeal: jest.Mocked<any>;
  // DocumentLevelHealService.heal's result, reduced to what CrawlService reads.
  const healed = (healedReferences: number) => ({ healedReferences });

  beforeEach(() => {
    jest.clearAllMocks();
    mockSitemap = {
      fetchTrungUongSitemapUrls: jest.fn(),
      fetchDocumentUrls: jest.fn(),
    };
    mockClient = {
      fetchDocument: jest.fn(),
      searchDocuments: jest.fn(),
    };
    mockRepo = {
      upsertDocument: jest.fn(),
      updateDocument: jest.fn(),
      searchLocalDocuments: jest.fn(),
      getDb: jest.fn(),
      withTx: jest.fn(),
    };
    // withTx returns the same mock — the transaction wrapper's `tx`-bound
    // repo is indistinguishable from the pool-bound one for these tests,
    // which only assert on what got called with what.
    mockRepo.withTx.mockReturnValue(mockRepo);
    mockRepo.getDb.mockReturnValue({
      transaction: jest.fn((cb: (tx: unknown) => unknown) => cb({})),
    });
    mockNodeRepo = {
      syncNodes: jest
        .fn()
        .mockResolvedValue({ outcome: 'synced', nodeCount: 1, anomalies: [] }),
      withTx: jest.fn(),
    };
    mockNodeRepo.withTx.mockReturnValue(mockNodeRepo);
    mockPipelineLog = { log: jest.fn().mockResolvedValue(undefined) };
    mockTextExtractor = { extractText: jest.fn() };
    mockDownloadService = { downloadAll: jest.fn() };
    mockReferenceExtraction = {
      extractAndPersist: jest
        .fn()
        .mockResolvedValue({ unitsProcessed: 0, referencesInserted: 0 }),
    };

    mockDocumentLevelHeal = {
      heal: jest.fn().mockResolvedValue(healed(0)),
    };

    service = new CrawlService(
      mockSitemap,
      mockClient,
      mockRepo,
      mockNodeRepo,
      mockPipelineLog,
      mockTextExtractor,
      mockDownloadService,
      mockReferenceExtraction,
      mockDocumentLevelHeal,
    );
  });

  describe('syncDocument', () => {
    it('syncs a trung uong document successfully', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });

      const result: SyncDocumentResult = await service.syncDocument(
        'https://vbpl.vn/doc/123',
      );

      expect(mockClient.fetchDocument).toHaveBeenCalledWith(
        'https://vbpl.vn/doc/123',
      );
      expect(mockParseVbplPage).toHaveBeenCalledWith(raw);
      expect(mockRepo.upsertDocument).toHaveBeenCalledWith(parsed, false);
      expect(mockNodeRepo.syncNodes).toHaveBeenCalledWith(
        'doc-1',
        parsed,
        true,
      );
      expect(result.documentId).toBe('doc-1');
      expect(result.changed).toBe(true);
      // §4b: Stage C runs after the transaction commits, gated on
      // nodeSyncOutcome === 'synced' (the default mockNodeRepo.syncNodes
      // resolution above).
      expect(mockReferenceExtraction.extractAndPersist).toHaveBeenCalledWith(
        'doc-1',
        '01/2025/QH15',
      );
    });

    it('does not call Stage C reference extraction when syncNodes reports "empty" (no full text to walk)', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });
      mockNodeRepo.syncNodes.mockResolvedValue({ outcome: 'empty' });

      await service.syncDocument('https://vbpl.vn/doc/123');

      expect(mockReferenceExtraction.extractAndPersist).not.toHaveBeenCalled();
    });

    it('does not call Stage C reference extraction when the node-tree build failed (no reliable tree to walk)', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });
      mockNodeRepo.syncNodes.mockRejectedValue(new Error('Bad body'));

      await service.syncDocument('https://vbpl.vn/doc/123');

      expect(mockReferenceExtraction.extractAndPersist).not.toHaveBeenCalled();
    });

    it('does not throw and still returns the sync result when Stage C reference extraction itself fails', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });
      mockReferenceExtraction.extractAndPersist.mockRejectedValue(
        new Error('Bifrost unreachable'),
      );

      const result = await service.syncDocument('https://vbpl.vn/doc/123');

      expect(result.documentId).toBe('doc-1');
    });

    it('skips document with dia-phuong scope', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(makeParsedDoc('dia-phuong'));

      const result = await service.syncDocument('https://vbpl.vn/doc/456');

      expect(result.documentId).toBeNull();
      expect(result.changed).toBe(false);
      expect(result.skippedReason).toBe('scope=dia-phuong');
      expect(mockRepo.upsertDocument).not.toHaveBeenCalled();
    });

    it('skips document with unknown scope', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(makeParsedDoc('unknown'));

      const result = await service.syncDocument('https://vbpl.vn/doc/789');

      expect(result.skippedReason).toBe('scope=unknown');
    });

    it('returns early when content unchanged', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: false,
      });

      const result = await service.syncDocument('https://vbpl.vn/doc/123');

      expect(result.changed).toBe(false);
      expect(mockNodeRepo.syncNodes).toHaveBeenCalledWith(
        'doc-1',
        parsed,
        false,
      );
    });

    it('does not throw if node sync fails', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });
      mockNodeRepo.syncNodes.mockRejectedValue(new Error('Bad body'));

      const result = await service.syncDocument('https://vbpl.vn/doc/123');

      expect(result.documentId).toBe('doc-1');
      expect(result.changed).toBe(true);
    });

    it('no longer heals dangling references per document (see scraper-resilience-plan.md 5.1)', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });

      const result = await service.syncDocument('https://vbpl.vn/doc/123');

      expect(result.healedReferences).toBe(0);
      expect(mockDocumentLevelHeal.heal).not.toHaveBeenCalled();
    });

    it('rejects (Gate 3) and reports skippedReason when the tree has zero Điều nodes, logging one pipeline event', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });
      mockNodeRepo.syncNodes.mockResolvedValue({
        outcome: 'rejected',
        reason:
          'cấu trúc lạ: 0 Điều node found after parsing the document body',
      });

      const result = await service.syncDocument('https://vbpl.vn/doc/123');

      expect(result.documentId).toBeNull();
      expect(result.changed).toBe(false);
      expect(result.skippedReason).toBe(
        'cấu trúc lạ: 0 Điều node found after parsing the document body',
      );
      expect(mockPipelineLog.log).toHaveBeenCalledTimes(1);
      expect(mockPipelineLog.log).toHaveBeenCalledWith(
        expect.objectContaining({
          citation: parsed.attributes.citation,
          title: parsed.title,
          source: 'vbpl.vn',
          stage: 'gate3',
          outcome: 'rejected',
          reason:
            'cấu trúc lạ: 0 Điều node found after parsing the document body',
        }),
      );
      expect(mockReferenceExtraction.extractAndPersist).not.toHaveBeenCalled();
    });

    it('threads force through to repo.upsertDocument', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });

      await service.syncDocument('https://vbpl.vn/doc/123', true);

      expect(mockRepo.upsertDocument).toHaveBeenCalledWith(parsed, true);
    });

    describe('Gate 2 (document-processor fallback)', () => {
      it('does not trigger when fullText is present and well-formed', async () => {
        const raw: RawVbplPage = {} as RawVbplPage;
        const parsed = {
          ...makeParsedDoc('trung-uong'),
          originalDocumentUrls: ['https://moj.gov.vn/original.pdf'],
        };
        mockClient.fetchDocument.mockResolvedValue(raw);
        mockParseVbplPage.mockReturnValue(parsed);
        mockRepo.upsertDocument.mockResolvedValue({
          documentId: 'doc-1',
          changed: true,
        });

        await service.syncDocument('https://vbpl.vn/doc/123');

        expect(mockDownloadService.downloadAll).not.toHaveBeenCalled();
        expect(mockTextExtractor.extractText).not.toHaveBeenCalled();
        expect(mockRepo.upsertDocument).toHaveBeenCalledWith(parsed, false);
      });

      it('does not trigger on a null fullText when there is no original document to fall back to', async () => {
        const raw: RawVbplPage = {} as RawVbplPage;
        const parsed = {
          ...makeParsedDoc('trung-uong'),
          fullText: null,
          originalDocumentUrls: [],
        };
        mockClient.fetchDocument.mockResolvedValue(raw);
        mockParseVbplPage.mockReturnValue(parsed);
        mockRepo.upsertDocument.mockResolvedValue({
          documentId: 'doc-1',
          changed: true,
        });

        await service.syncDocument('https://vbpl.vn/doc/123');

        expect(mockDownloadService.downloadAll).not.toHaveBeenCalled();
        expect(mockTextExtractor.extractText).not.toHaveBeenCalled();
        expect(mockRepo.upsertDocument).toHaveBeenCalledWith(parsed, false);
      });

      it('falls back to document-processor when fullText is null and an original document is available', async () => {
        const raw: RawVbplPage = {} as RawVbplPage;
        const parsed = {
          ...makeParsedDoc('trung-uong'),
          fullText: null,
          originalDocumentUrls: ['https://moj.gov.vn/original.pdf'],
        };
        mockClient.fetchDocument.mockResolvedValue(raw);
        mockParseVbplPage.mockReturnValue(parsed);
        mockDownloadService.downloadAll.mockResolvedValue([
          '/tmp/original.pdf',
        ]);
        mockTextExtractor.extractText.mockResolvedValue({
          fullText: 'Điều 1. Nội dung phục hồi từ document-processor.',
          extractionMethod: 'docling-vlm',
          status: 'ok',
          reason: null,
          pageProvenance: [],
        });
        mockRepo.upsertDocument.mockResolvedValue({
          documentId: 'doc-1',
          changed: true,
        });

        await service.syncDocument('https://vbpl.vn/doc/123');

        expect(mockDownloadService.downloadAll).toHaveBeenCalledWith(
          parsed.attributes.citation,
          parsed.title,
          ['https://moj.gov.vn/original.pdf'],
          mockClient,
        );
        expect(mockTextExtractor.extractText).toHaveBeenCalledWith({
          citation: parsed.attributes.citation,
          title: parsed.title,
          sourceUrl: parsed.sourceUrl,
          localFilePaths: ['/tmp/original.pdf'],
        });
        expect(mockRepo.upsertDocument).toHaveBeenCalledWith(
          expect.objectContaining({
            fullText: 'Điều 1. Nội dung phục hồi từ document-processor.',
          }),
          false,
        );
        expect(mockPipelineLog.log).toHaveBeenCalledWith(
          expect.objectContaining({
            stage: 'gate2',
            outcome: 'fallback_triggered',
          }),
        );
      });

      it('falls back to document-processor when a trial parse reveals duplicate Điều/Khoản ordinals', async () => {
        const raw: RawVbplPage = {} as RawVbplPage;
        const corruptedText = [
          'Điều 1. Test',
          '1. Khoản một.',
          '2. Khoản hai.',
          '1. Khoản một lặp lại do lỗi cào.',
        ].join('\n');
        const parsed = {
          ...makeParsedDoc('trung-uong'),
          fullText: corruptedText,
          originalDocumentUrls: ['https://moj.gov.vn/original.pdf'],
        };
        mockClient.fetchDocument.mockResolvedValue(raw);
        mockParseVbplPage.mockReturnValue(parsed);
        mockDownloadService.downloadAll.mockResolvedValue([
          '/tmp/original.pdf',
        ]);
        mockTextExtractor.extractText.mockResolvedValue({
          fullText: 'Điều 1. Nội dung phục hồi từ document-processor.',
          extractionMethod: 'docling-vlm',
          status: 'ok',
          reason: null,
          pageProvenance: [],
        });
        mockRepo.upsertDocument.mockResolvedValue({
          documentId: 'doc-1',
          changed: true,
        });

        await service.syncDocument('https://vbpl.vn/doc/123');

        expect(mockTextExtractor.extractText).toHaveBeenCalled();
        expect(mockRepo.upsertDocument).toHaveBeenCalledWith(
          expect.objectContaining({
            fullText: 'Điều 1. Nội dung phục hồi từ document-processor.',
          }),
          false,
        );
      });

      it('discards the original text (stays metadata_only) when document-processor rejects it, and logs the reject', async () => {
        const raw: RawVbplPage = {} as RawVbplPage;
        const parsed = {
          ...makeParsedDoc('trung-uong'),
          fullText: null,
          originalDocumentUrls: ['https://moj.gov.vn/original.pdf'],
        };
        mockClient.fetchDocument.mockResolvedValue(raw);
        mockParseVbplPage.mockReturnValue(parsed);
        mockDownloadService.downloadAll.mockResolvedValue([
          '/tmp/original.pdf',
        ]);
        mockTextExtractor.extractText.mockResolvedValue({
          fullText: null,
          extractionMethod: null,
          status: 'rejected',
          reason: 'con dấu che nội dung',
          pageProvenance: [],
        });
        mockRepo.upsertDocument.mockResolvedValue({
          documentId: 'doc-1',
          changed: true,
        });

        await service.syncDocument('https://vbpl.vn/doc/123');

        expect(mockRepo.upsertDocument).toHaveBeenCalledWith(
          expect.objectContaining({ fullText: null }),
          false,
        );
        expect(mockPipelineLog.log).toHaveBeenCalledWith(
          expect.objectContaining({
            stage: 'document-processor',
            outcome: 'rejected',
            reason: 'con dấu che nội dung',
          }),
        );
      });

      it('treats a thrown download/extraction failure as an error and stays metadata_only', async () => {
        const raw: RawVbplPage = {} as RawVbplPage;
        const parsed = {
          ...makeParsedDoc('trung-uong'),
          fullText: null,
          originalDocumentUrls: ['https://moj.gov.vn/original.pdf'],
        };
        mockClient.fetchDocument.mockResolvedValue(raw);
        mockParseVbplPage.mockReturnValue(parsed);
        mockDownloadService.downloadAll.mockRejectedValue(
          new Error('download failed'),
        );
        mockRepo.upsertDocument.mockResolvedValue({
          documentId: 'doc-1',
          changed: true,
        });

        await service.syncDocument('https://vbpl.vn/doc/123');

        expect(mockTextExtractor.extractText).not.toHaveBeenCalled();
        expect(mockRepo.upsertDocument).toHaveBeenCalledWith(
          expect.objectContaining({ fullText: null }),
          false,
        );
        expect(mockPipelineLog.log).toHaveBeenCalledWith(
          expect.objectContaining({
            stage: 'document-processor',
            outcome: 'error',
            reason: 'download failed',
          }),
        );
      });
    });

    it('defaults force to false when omitted', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });

      await service.syncDocument('https://vbpl.vn/doc/123');

      expect(mockRepo.upsertDocument).toHaveBeenCalledWith(parsed, false);
    });
  });

  describe('updateDocumentByUrl', () => {
    it('returns a not-found error when no matching document exists', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.updateDocument.mockResolvedValue({
        notFound: true,
        citationId: '01/2025/QH15',
      });

      const result = await service.updateDocumentByUrl(
        'https://vbpl.vn/doc/123',
      );

      expect('message' in result).toBe(true);
      expect(mockDocumentLevelHeal.heal).not.toHaveBeenCalled();
    });

    it('returns unchanged with healedReferences 0 when content_version matches', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.updateDocument.mockResolvedValue({
        documentId: 'doc-1',
        citationId: '01/2025/QH15',
        unchanged: true,
      });

      const result = await service.updateDocumentByUrl(
        'https://vbpl.vn/doc/123',
      );

      expect(result).toEqual({
        documentId: 'doc-1',
        citationId: '01/2025/QH15',
        changed: false,
        healedReferences: 0,
      });
      expect(mockDocumentLevelHeal.heal).not.toHaveBeenCalled();
    });

    it('updates the document without healing references per call (see scraper-resilience-plan.md 5.1)', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.updateDocument.mockResolvedValue({
        documentId: 'doc-1',
        citationId: '01/2025/QH15',
        unchanged: false,
      });

      const result = await service.updateDocumentByUrl(
        'https://vbpl.vn/doc/123',
      );

      expect(result).toEqual({
        documentId: 'doc-1',
        citationId: '01/2025/QH15',
        changed: true,
        healedReferences: 0,
        nodeSyncOutcome: 'synced',
      });
      expect(mockDocumentLevelHeal.heal).not.toHaveBeenCalled();
      // §4b: same post-transaction Stage C wiring as syncDocument.
      expect(mockReferenceExtraction.extractAndPersist).toHaveBeenCalledWith(
        'doc-1',
        '01/2025/QH15',
      );
    });

    it('does not call Stage C reference extraction when the update was a no-op (unchanged content_version)', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.updateDocument.mockResolvedValue({
        documentId: 'doc-1',
        citationId: '01/2025/QH15',
        unchanged: true,
      });

      await service.updateDocumentByUrl('https://vbpl.vn/doc/123');

      expect(mockReferenceExtraction.extractAndPersist).not.toHaveBeenCalled();
    });

    it('rejects (Gate 3) and reports it via the message/citationId error shape, leaving the existing row untouched', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.updateDocument.mockResolvedValue({
        documentId: 'doc-1',
        citationId: '01/2025/QH15',
        unchanged: false,
      });
      mockNodeRepo.syncNodes.mockResolvedValue({
        outcome: 'rejected',
        reason:
          'cấu trúc lạ: 0 Điều node found after parsing the document body',
      });

      const result = await service.updateDocumentByUrl(
        'https://vbpl.vn/doc/123',
      );

      expect('message' in result).toBe(true);
      expect((result as { citationId: string }).citationId).toBe(
        '01/2025/QH15',
      );
      expect(mockPipelineLog.log).toHaveBeenCalledTimes(1);
      expect(mockPipelineLog.log).toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'gate3', outcome: 'rejected' }),
      );
      expect(mockReferenceExtraction.extractAndPersist).not.toHaveBeenCalled();
    });
  });

  describe('syncDocumentsBatch', () => {
    it('syncs multiple urls and returns summary', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(makeParsedDoc('trung-uong'));
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });
      mockDocumentLevelHeal.heal.mockResolvedValue(healed(2));

      const summary: SyncSummary = await service.syncDocumentsBatch([
        'https://vbpl.vn/doc/1',
        'https://vbpl.vn/doc/2',
      ]);

      expect(summary.totalUrls).toBe(2);
      expect(summary.synced).toBe(2);
      expect(summary.skipped).toBe(0);
      expect(summary.errors).toHaveLength(0);
      expect(summary.healedReferences).toBe(2);
    });

    it('collects per-url errors without aborting', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      mockClient.fetchDocument
        .mockResolvedValueOnce(raw)
        .mockRejectedValueOnce(new Error('Network error'));
      mockParseVbplPage.mockReturnValue(makeParsedDoc('trung-uong'));
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });
      mockDocumentLevelHeal.heal.mockResolvedValue(healed(0));

      const summary = await service.syncDocumentsBatch([
        'https://vbpl.vn/doc/1',
        'https://vbpl.vn/doc/2',
      ]);

      expect(summary.synced).toBe(1);
      expect(summary.errors).toHaveLength(1);
      expect(summary.errors[0].url).toBe('https://vbpl.vn/doc/2');
      expect(summary.errors[0].error).toBe('Network error');
    });

    it('counts skipped documents', async () => {
      const raw: RawVbplPage = {} as RawVbplPage;
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(makeParsedDoc('dia-phuong'));
      mockDocumentLevelHeal.heal.mockResolvedValue(healed(0));

      const summary = await service.syncDocumentsBatch([
        'https://vbpl.vn/doc/1',
      ]);

      expect(summary.skipped).toBe(1);
      expect(summary.synced).toBe(0);
    });
  });

  describe('syncAll', () => {
    it('crawls sitemap and syncs documents', async () => {
      mockSitemap.fetchTrungUongSitemapUrls.mockResolvedValue([
        'https://vbpl.vn/sitemap1.xml',
      ]);
      mockSitemap.fetchDocumentUrls.mockResolvedValue([
        'https://vbpl.vn/doc/1',
        'https://vbpl.vn/doc/2',
      ]);
      const raw: RawVbplPage = {} as RawVbplPage;
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(makeParsedDoc('trung-uong'));
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });
      mockDocumentLevelHeal.heal.mockResolvedValue(healed(1));

      const summary = await service.syncAll();

      expect(summary.totalUrls).toBe(2);
      expect(summary.synced).toBe(2);
      expect(summary.healedReferences).toBe(1);
    });

    it('respects limit parameter', async () => {
      mockSitemap.fetchTrungUongSitemapUrls.mockResolvedValue([
        'https://vbpl.vn/sitemap1.xml',
      ]);
      mockSitemap.fetchDocumentUrls.mockResolvedValue([
        'https://vbpl.vn/doc/1',
        'https://vbpl.vn/doc/2',
        'https://vbpl.vn/doc/3',
      ]);
      const raw: RawVbplPage = {} as RawVbplPage;
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(makeParsedDoc('trung-uong'));
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });
      mockDocumentLevelHeal.heal.mockResolvedValue(healed(0));

      const summary = await service.syncAll({ limit: 2 });

      expect(summary.totalUrls).toBe(2);
      expect(summary.synced).toBe(2);
    });

    it('collects errors during full crawl', async () => {
      mockSitemap.fetchTrungUongSitemapUrls.mockResolvedValue([
        'https://vbpl.vn/sitemap1.xml',
      ]);
      mockSitemap.fetchDocumentUrls.mockResolvedValue([
        'https://vbpl.vn/doc/1',
        'https://vbpl.vn/doc/2',
      ]);
      const raw: RawVbplPage = {} as RawVbplPage;
      mockClient.fetchDocument
        .mockResolvedValueOnce(raw)
        .mockRejectedValueOnce(new Error('Timeout'));
      mockParseVbplPage.mockReturnValue(makeParsedDoc('trung-uong'));
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });
      mockDocumentLevelHeal.heal.mockResolvedValue(healed(0));

      const summary = await service.syncAll();

      expect(summary.synced).toBe(1);
      expect(summary.errors).toHaveLength(1);
      expect(summary.errors[0].error).toBe('Timeout');
    });
  });

  describe('searchDocuments', () => {
    it('delegates to client and parses result', async () => {
      const rawResponse = { total: 10, pageNumber: 1, pageSize: 10, items: [] };
      const result: VbplSearchResult = {
        total: 10,
        page: 1,
        pageSize: 10,
        items: [],
      };
      mockClient.searchDocuments.mockResolvedValue(rawResponse);
      mockParseVbplSearchPage.mockReturnValue(result);

      const filters: VbplSearchFilters = { keyword: 'test' };
      const res = await service.searchDocuments(filters);

      expect(mockClient.searchDocuments).toHaveBeenCalledWith(filters);
      expect(mockParseVbplSearchPage).toHaveBeenCalledWith(rawResponse);
      expect(res).toBe(result);
    });
  });

  describe('syncDocumentByCitation', () => {
    it('searches by "so-hieu" scope and syncs the first match', async () => {
      mockClient.searchDocuments.mockResolvedValue({});
      mockParseVbplSearchPage.mockReturnValue({
        total: 1,
        page: 1,
        pageSize: 10,
        items: [{ sourceUrl: 'https://vbpl.vn/doc/123', citation: 'x' }],
      });
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });

      const result = await service.syncDocumentByCitation({
        citation: '01/2025/QH15',
      });

      expect(mockClient.searchDocuments).toHaveBeenCalledWith(
        expect.objectContaining({
          keyword: '01/2025/QH15',
          searchScope: 'so-hieu',
        }),
      );
      expect(mockClient.fetchDocument).toHaveBeenCalledWith(
        'https://vbpl.vn/doc/123',
      );
      expect(result).toEqual({
        found: true,
        result: expect.objectContaining({ documentId: 'doc-1' }),
      });
    });

    it('returns found: false when the search has zero matches', async () => {
      mockClient.searchDocuments.mockResolvedValue({});
      mockParseVbplSearchPage.mockReturnValue({
        total: 0,
        page: 1,
        pageSize: 10,
        items: [],
      });

      const result = await service.syncDocumentByCitation({
        citation: '01/2025/QH15',
      });

      expect(result).toEqual({ found: false });
      expect(mockClient.fetchDocument).not.toHaveBeenCalled();
    });

    it('derives issuedFrom/issuedTo from issuingYear and passes issuingBody through', async () => {
      mockClient.searchDocuments.mockResolvedValue({});
      mockParseVbplSearchPage.mockReturnValue({
        total: 0,
        page: 1,
        pageSize: 10,
        items: [],
      });

      await service.syncDocumentByCitation({
        citation: '01/2025/QH15',
        issuingYear: '2025',
        issuingBody: 'Quốc hội',
      });

      expect(mockClient.searchDocuments).toHaveBeenCalledWith(
        expect.objectContaining({
          issuedFrom: '01/01/2025',
          issuedTo: '31/12/2025',
          issuingBodies: ['Quốc hội'],
        }),
      );
    });

    it('threads force/runId through to syncDocument on a hit', async () => {
      mockClient.searchDocuments.mockResolvedValue({});
      mockParseVbplSearchPage.mockReturnValue({
        total: 1,
        page: 1,
        pageSize: 10,
        items: [{ sourceUrl: 'https://vbpl.vn/doc/123', citation: 'x' }],
      });
      const raw: RawVbplPage = {} as RawVbplPage;
      const parsed = makeParsedDoc('trung-uong');
      mockClient.fetchDocument.mockResolvedValue(raw);
      mockParseVbplPage.mockReturnValue(parsed);
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });

      await service.syncDocumentByCitation(
        { citation: '01/2025/QH15' },
        true,
        'run-1',
      );

      expect(mockRepo.upsertDocument).toHaveBeenCalledWith(parsed, true);
      expect(mockPipelineLog.log).not.toHaveBeenCalled();
    });
  });
});
