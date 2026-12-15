import { BadGatewayException } from '@nestjs/common';
import type { ParsedLawDocument } from '../download/parsed-law-document.interface';
import { ChinhPhuCrawlService } from './chinhphu-crawl.service';

jest.mock('../download/vanban-chinh-phu.parser', () => ({
  parseDocumentDetailPage: jest.fn(),
}));

import { parseDocumentDetailPage } from '../download/vanban-chinh-phu.parser';

const mockParseDocumentDetailPage =
  parseDocumentDetailPage as jest.MockedFunction<
    typeof parseDocumentDetailPage
  >;

const makeRaw = (
  overrides?: Partial<ParsedLawDocument>,
): ParsedLawDocument => ({
  citation: '51/2024/QH15',
  title: 'Luật Test',
  date: '18/01/2024',
  docType: 'Luật',
  issuingBody: 'Quốc hội',
  signerName: 'Nguyễn Thị Kim Ngân',
  signerTitle: null,
  sourceUrl: 'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
  fileUrls: ['https://cdn.chinhphu.vn/files/51-2024-qh15.pdf'],
  ...overrides,
});

describe('ChinhPhuCrawlService', () => {
  let service: ChinhPhuCrawlService;
  let mockClient: jest.Mocked<any>;
  let mockTextExtractor: jest.Mocked<any>;
  let mockRepo: jest.Mocked<any>;
  let mockNodeRepo: jest.Mocked<any>;
  let mockPipelineLog: jest.Mocked<any>;
  let mockChinhPhuSearch: jest.Mocked<any>;
  let mockDownloadService: jest.Mocked<any>;
  let mockReferenceExtraction: jest.Mocked<any>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient = { fetchDocumentPage: jest.fn() };
    mockTextExtractor = { extractText: jest.fn() };
    mockRepo = {
      upsertDocument: jest.fn(),
      getDb: jest.fn(),
      withTx: jest.fn(),
    };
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
    mockChinhPhuSearch = { search: jest.fn() };
    mockDownloadService = {
      downloadAll: jest.fn().mockResolvedValue(['/tmp/51-2024-qh15.pdf']),
    };
    mockReferenceExtraction = {
      extractAndPersist: jest
        .fn()
        .mockResolvedValue({ unitsProcessed: 0, referencesInserted: 0 }),
    };

    service = new ChinhPhuCrawlService(
      mockClient,
      mockTextExtractor,
      mockRepo,
      mockNodeRepo,
      mockPipelineLog,
      mockChinhPhuSearch,
      mockDownloadService,
      mockReferenceExtraction,
    );
  });

  it('syncs a document as metadata_only when no text extractor result is available', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue('<html></html>');
    mockParseDocumentDetailPage.mockReturnValue(makeRaw());
    mockTextExtractor.extractText.mockResolvedValue({
      fullText: null,
      extractionMethod: null,
      status: 'ok',
      reason: null,
      pageProvenance: [],
    });
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });

    const result = await service.syncDocument(
      'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
    );

    expect(mockClient.fetchDocumentPage).toHaveBeenCalledWith(
      'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
    );
    expect(mockDownloadService.downloadAll).toHaveBeenCalledWith(
      '51/2024/QH15',
      'Luật Test',
      ['https://cdn.chinhphu.vn/files/51-2024-qh15.pdf'],
      mockClient,
    );
    expect(mockTextExtractor.extractText).toHaveBeenCalledWith({
      citation: '51/2024/QH15',
      title: 'Luật Test',
      sourceUrl: 'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
      localFilePaths: ['/tmp/51-2024-qh15.pdf'],
    });
    expect(result.documentId).toBe('doc-1');
    expect(result.changed).toBe(true);
    expect(result.hasFullText).toBe(false);
    expect(mockNodeRepo.syncNodes).not.toHaveBeenCalled();
    expect(mockReferenceExtraction.extractAndPersist).not.toHaveBeenCalled();
  });

  it('does not download or call the extractor when there are no attachment file URLs', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue('<html></html>');
    mockParseDocumentDetailPage.mockReturnValue(makeRaw({ fileUrls: [] }));
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });

    const result = await service.syncDocument(
      'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
    );

    expect(mockDownloadService.downloadAll).not.toHaveBeenCalled();
    expect(mockTextExtractor.extractText).not.toHaveBeenCalled();
    expect(result.hasFullText).toBe(false);
    expect(mockReferenceExtraction.extractAndPersist).not.toHaveBeenCalled();
  });

  it('stays metadata_only and logs a document-processor event when the extractor rejects the document', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue('<html></html>');
    mockParseDocumentDetailPage.mockReturnValue(makeRaw());
    mockTextExtractor.extractText.mockResolvedValue({
      fullText: null,
      extractionMethod: null,
      status: 'rejected',
      reason: 'RTF không được hỗ trợ',
      pageProvenance: [],
    });
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });

    const result = await service.syncDocument(
      'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
    );

    expect(result.hasFullText).toBe(false);
    expect(mockPipelineLog.log).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'vanban.chinhphu.vn',
        stage: 'document-processor',
        outcome: 'rejected',
        reason: 'RTF không được hỗ trợ',
      }),
    );
  });

  it('catches a download failure, reports it as an error, and logs a document-processor event', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue('<html></html>');
    mockParseDocumentDetailPage.mockReturnValue(makeRaw());
    mockDownloadService.downloadAll.mockRejectedValue(
      new Error('network unreachable'),
    );
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });

    const result = await service.syncDocument(
      'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
    );

    expect(mockTextExtractor.extractText).not.toHaveBeenCalled();
    expect(result.hasFullText).toBe(false);
    expect(mockPipelineLog.log).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'vanban.chinhphu.vn',
        stage: 'document-processor',
        outcome: 'error',
        reason: 'network unreachable',
      }),
    );
  });

  it('builds the document_node tree once fullText is available', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue('<html></html>');
    mockParseDocumentDetailPage.mockReturnValue(makeRaw());
    mockTextExtractor.extractText.mockResolvedValue({
      fullText: 'Điều 1. Phạm vi điều chỉnh...',
      extractionMethod: 'docling-vlm',
      status: 'ok',
      reason: null,
      pageProvenance: [],
    });
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });

    const result = await service.syncDocument(
      'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
    );

    expect(mockNodeRepo.syncNodes).toHaveBeenCalledWith(
      'doc-1',
      { fullText: 'Điều 1. Phạm vi điều chỉnh...' },
      true,
    );
    expect(result.hasFullText).toBe(true);
    // §4b: Stage C runs after the transaction commits, gated on
    // nodeSyncOutcome === 'synced'.
    expect(mockReferenceExtraction.extractAndPersist).toHaveBeenCalledWith(
      'doc-1',
      '51/2024/QH15',
    );
  });

  it('does not throw and still returns the sync result when Stage C reference extraction itself fails', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue('<html></html>');
    mockParseDocumentDetailPage.mockReturnValue(makeRaw());
    mockTextExtractor.extractText.mockResolvedValue({
      fullText: 'Điều 1. Phạm vi điều chỉnh...',
      extractionMethod: 'docling-vlm',
      status: 'ok',
      reason: null,
      pageProvenance: [],
    });
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });
    mockReferenceExtraction.extractAndPersist.mockRejectedValue(
      new Error('Bifrost unreachable'),
    );

    const result = await service.syncDocument(
      'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
    );

    expect(result.documentId).toBe('doc-1');
  });

  it('throws BadGatewayException when the page has no recognizable citation', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue('<html></html>');
    mockParseDocumentDetailPage.mockReturnValue(null);

    await expect(
      service.syncDocument('https://vanban.chinhphu.vn/?pageid=1&docid=2'),
    ).rejects.toThrow(BadGatewayException);
    expect(mockRepo.upsertDocument).not.toHaveBeenCalled();
  });

  it('returns skippedReason without touching document_node when the repository skips the document', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue('<html></html>');
    mockParseDocumentDetailPage.mockReturnValue(makeRaw());
    mockTextExtractor.extractText.mockResolvedValue({
      fullText: null,
      extractionMethod: null,
      status: 'ok',
      reason: null,
      pageProvenance: [],
    });
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: null,
      changed: false,
      skippedReason: 'citation already indexed',
    });

    const result = await service.syncDocument(
      'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
    );

    expect(result.documentId).toBeNull();
    expect(result.skippedReason).toBe('citation already indexed');
    expect(mockNodeRepo.syncNodes).not.toHaveBeenCalled();
  });

  it('does not throw if node sync fails', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue('<html></html>');
    mockParseDocumentDetailPage.mockReturnValue(makeRaw());
    mockTextExtractor.extractText.mockResolvedValue({
      fullText: 'Điều 1. Phạm vi điều chỉnh...',
      extractionMethod: 'docling-vlm',
      status: 'ok',
      reason: null,
      pageProvenance: [],
    });
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });
    mockNodeRepo.syncNodes.mockRejectedValue(new Error('Bad body'));

    const result = await service.syncDocument(
      'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
    );

    expect(result.documentId).toBe('doc-1');
    expect(result.hasFullText).toBe(true);
    expect(mockReferenceExtraction.extractAndPersist).not.toHaveBeenCalled();
  });

  it('rejects (Gate 3) and reports skippedReason when the tree has zero Điều nodes, logging one pipeline event', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue('<html></html>');
    mockParseDocumentDetailPage.mockReturnValue(makeRaw());
    mockTextExtractor.extractText.mockResolvedValue({
      fullText: 'nội dung không có Điều nào cả',
      extractionMethod: 'docling-vlm',
      status: 'ok',
      reason: null,
      pageProvenance: [],
    });
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });
    mockNodeRepo.syncNodes.mockResolvedValue({
      outcome: 'rejected',
      reason: 'cấu trúc lạ: 0 Điều node found after parsing the document body',
    });

    const result = await service.syncDocument(
      'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
    );

    expect(result.documentId).toBeNull();
    expect(result.changed).toBe(false);
    expect(result.skippedReason).toBe(
      'cấu trúc lạ: 0 Điều node found after parsing the document body',
    );
    expect(mockPipelineLog.log).toHaveBeenCalledTimes(1);
    expect(mockPipelineLog.log).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'vanban.chinhphu.vn',
        stage: 'gate3',
        outcome: 'rejected',
      }),
    );
    expect(mockReferenceExtraction.extractAndPersist).not.toHaveBeenCalled();
  });

  it('threads force through to repo.upsertDocument', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue('<html></html>');
    mockParseDocumentDetailPage.mockReturnValue(makeRaw());
    mockTextExtractor.extractText.mockResolvedValue({
      fullText: null,
      extractionMethod: null,
      status: 'ok',
      reason: null,
      pageProvenance: [],
    });
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });

    await service.syncDocument(
      'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
      true,
    );

    expect(mockRepo.upsertDocument).toHaveBeenCalledWith(
      expect.anything(),
      true,
    );
  });

  describe('syncDocumentByCitation', () => {
    it('does an exact citation match and syncs the match on a hit', async () => {
      mockChinhPhuSearch.search.mockResolvedValue({
        total: 1,
        items: [
          {
            sourceUrl: 'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
            citation: '51/2024/QH15',
            title: 'Luật Test',
            issuedDate: '18/01/2024',
          },
        ],
        issuingBodyUnresolved: false,
      });
      mockClient.fetchDocumentPage.mockResolvedValue('<html></html>');
      mockParseDocumentDetailPage.mockReturnValue(makeRaw());
      mockTextExtractor.extractText.mockResolvedValue({
        fullText: null,
        extractionMethod: null,
        status: 'ok',
        reason: null,
        pageProvenance: [],
      });
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });

      const result = await service.syncDocumentByCitation({
        citation: '51/2024/QH15',
      });

      expect(mockChinhPhuSearch.search).toHaveBeenCalledWith(
        expect.objectContaining({ keyword: '51/2024/QH15' }),
      );
      expect(mockClient.fetchDocumentPage).toHaveBeenCalledWith(
        'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
      );
      expect(result).toEqual({
        found: true,
        result: expect.objectContaining({ documentId: 'doc-1' }),
      });
    });

    it('returns found: false when no item exactly matches the citation', async () => {
      mockChinhPhuSearch.search.mockResolvedValue({
        total: 1,
        items: [
          {
            sourceUrl: 'https://vanban.chinhphu.vn/?pageid=1&docid=2',
            citation: 'some other citation',
            title: 'Unrelated',
            issuedDate: null,
          },
        ],
        issuingBodyUnresolved: false,
      });

      const result = await service.syncDocumentByCitation({
        citation: '51/2024/QH15',
      });

      expect(result).toEqual({ found: false });
      expect(mockClient.fetchDocumentPage).not.toHaveBeenCalled();
    });

    it('filters out matches with a null sourceUrl', async () => {
      mockChinhPhuSearch.search.mockResolvedValue({
        total: 1,
        items: [
          {
            sourceUrl: null,
            citation: '51/2024/QH15',
            title: 'Luật Test',
            issuedDate: null,
          },
        ],
        issuingBodyUnresolved: false,
      });

      const result = await service.syncDocumentByCitation({
        citation: '51/2024/QH15',
      });

      expect(result).toEqual({ found: false });
    });
  });
});
