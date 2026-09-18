import { CongbaoCrawlService } from './congbao-crawl.service';
import type { RawCongbaoPage } from './congbao-document.interface';

const makeRaw = (overrides?: Partial<RawCongbaoPage>): RawCongbaoPage => ({
  sourceUrl:
    'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
  title: 'Nghị định số 58/2014/NĐ-CP quy định...',
  attributes: [
    { label: 'Loại văn bản', value: 'Nghị định' },
    { label: 'Số, ký hiệu', value: '58/2014/NĐ-CP' },
    { label: 'Cơ quan ban hành', value: 'CHÍNH PHỦ' },
    { label: 'Ngày ban hành', value: '16/06/2014' },
  ],
  relations: [],
  fullText: 'Điều 1. Test',
  extractionMethod: 'pdf',
  attachmentFileUrls: [],
  ...overrides,
});

describe('CongbaoCrawlService', () => {
  let service: CongbaoCrawlService;
  let mockClient: jest.Mocked<any>;
  let mockRepo: jest.Mocked<any>;
  let mockDocumentRepo: jest.Mocked<any>;
  let mockNodeRepo: jest.Mocked<any>;
  let mockPipelineLog: jest.Mocked<any>;
  let mockDiscovery: jest.Mocked<any>;
  let mockReferenceExtraction: jest.Mocked<any>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient = { fetchDocumentPage: jest.fn() };
    mockRepo = {
      upsertDocument: jest.fn(),
      getDb: jest.fn(),
      withTx: jest.fn(),
    };
    mockRepo.withTx.mockReturnValue(mockRepo);
    mockRepo.getDb.mockReturnValue({
      transaction: jest.fn((cb: (tx: unknown) => unknown) => cb({})),
    });
    mockDocumentRepo = { upsertRelations: jest.fn(), withTx: jest.fn() };
    mockDocumentRepo.withTx.mockReturnValue(mockDocumentRepo);
    mockNodeRepo = {
      syncNodes: jest
        .fn()
        .mockResolvedValue({ outcome: 'synced', nodeCount: 1 }),
      withTx: jest.fn(),
    };
    mockNodeRepo.withTx.mockReturnValue(mockNodeRepo);
    mockPipelineLog = { log: jest.fn().mockResolvedValue(undefined) };
    mockDiscovery = { resolveCitationUrl: jest.fn() };
    mockReferenceExtraction = {
      extractAndPersist: jest
        .fn()
        .mockResolvedValue({ unitsProcessed: 0, referencesInserted: 0 }),
    };

    service = new CongbaoCrawlService(
      mockClient,
      mockRepo,
      mockDocumentRepo,
      mockNodeRepo,
      mockPipelineLog,
      mockDiscovery,
      mockReferenceExtraction,
    );
  });

  it('syncs a document successfully, upserting relations via DocumentRepository directly', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue(makeRaw());
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });

    const result = await service.syncDocument(
      'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
    );

    expect(mockRepo.upsertDocument).toHaveBeenCalled();
    expect(mockDocumentRepo.upsertRelations).toHaveBeenCalledWith('doc-1', {
      relations: [],
    });
    expect(mockNodeRepo.syncNodes).toHaveBeenCalledWith(
      'doc-1',
      { fullText: 'Điều 1. Test' },
      true,
    );
    expect(result.documentId).toBe('doc-1');
    expect(result.changed).toBe(true);
    expect(result.hasFullText).toBe(true);
    // §4b: Stage C runs after the transaction commits, gated on
    // nodeSyncOutcome === 'synced'.
    expect(mockReferenceExtraction.extractAndPersist).toHaveBeenCalledWith(
      'doc-1',
      '58/2014/NĐ-CP',
    );
  });

  it('returns skippedReason without touching relations/document_node when the repository skips the document', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue(makeRaw());
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: null,
      changed: false,
      skippedReason: 'citation already indexed',
    });

    const result = await service.syncDocument(
      'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
    );

    expect(result.documentId).toBeNull();
    expect(result.skippedReason).toBe('citation already indexed');
    expect(mockDocumentRepo.upsertRelations).not.toHaveBeenCalled();
    expect(mockNodeRepo.syncNodes).not.toHaveBeenCalled();
  });

  it('does not build a document_node tree when fullText is null (metadata_only)', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue(
      makeRaw({ fullText: null, extractionMethod: null }),
    );
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });

    const result = await service.syncDocument(
      'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
    );

    expect(mockNodeRepo.syncNodes).not.toHaveBeenCalled();
    expect(result.hasFullText).toBe(false);
    expect(mockReferenceExtraction.extractAndPersist).not.toHaveBeenCalled();
  });

  it('does not throw if node sync fails for an unrelated reason, and does not call Stage C', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue(makeRaw());
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });
    mockNodeRepo.syncNodes.mockRejectedValue(new Error('Bad body'));

    const result = await service.syncDocument(
      'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
    );

    expect(result.documentId).toBe('doc-1');
    expect(result.hasFullText).toBe(true);
    expect(mockReferenceExtraction.extractAndPersist).not.toHaveBeenCalled();
  });

  it('does not throw and still returns the sync result when Stage C reference extraction itself fails', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue(makeRaw());
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });
    mockReferenceExtraction.extractAndPersist.mockRejectedValue(
      new Error('Bifrost unreachable'),
    );

    const result = await service.syncDocument(
      'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
    );

    expect(result.documentId).toBe('doc-1');
  });

  it('rejects (Gate 3) and reports skippedReason when the tree has zero Điều nodes, logging one pipeline event', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue(makeRaw());
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });
    mockNodeRepo.syncNodes.mockResolvedValue({
      outcome: 'rejected',
      reason: 'cấu trúc lạ: 0 Điều node found after parsing the document body',
    });

    const result = await service.syncDocument(
      'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
    );

    expect(result.documentId).toBeNull();
    expect(result.changed).toBe(false);
    expect(result.skippedReason).toBe(
      'cấu trúc lạ: 0 Điều node found after parsing the document body',
    );
    expect(mockPipelineLog.log).toHaveBeenCalledTimes(1);
    expect(mockPipelineLog.log).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'congbao.chinhphu.vn',
        stage: 'gate3',
        outcome: 'rejected',
      }),
    );
    expect(mockReferenceExtraction.extractAndPersist).not.toHaveBeenCalled();
  });

  it('threads force through to repo.upsertDocument', async () => {
    mockClient.fetchDocumentPage.mockResolvedValue(makeRaw());
    mockRepo.upsertDocument.mockResolvedValue({
      documentId: 'doc-1',
      changed: true,
    });

    await service.syncDocument(
      'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
      true,
    );

    expect(mockRepo.upsertDocument).toHaveBeenCalledWith(
      expect.anything(),
      true,
    );
  });

  describe('syncDocumentByCitation', () => {
    it('resolves via CongbaoDiscoveryService and syncs the resolved URL on a hit', async () => {
      mockDiscovery.resolveCitationUrl.mockResolvedValue(
        'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
      );
      mockClient.fetchDocumentPage.mockResolvedValue(makeRaw());
      mockRepo.upsertDocument.mockResolvedValue({
        documentId: 'doc-1',
        changed: true,
      });

      const result = await service.syncDocumentByCitation({
        citation: '58/2014/NĐ-CP',
        issuingYear: '2014',
      });

      expect(mockDiscovery.resolveCitationUrl).toHaveBeenCalledWith(
        '58/2014/NĐ-CP',
        2014,
      );
      expect(mockClient.fetchDocumentPage).toHaveBeenCalledWith(
        'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
      );
      expect(result).toEqual({
        found: true,
        result: expect.objectContaining({ documentId: 'doc-1' }),
      });
    });

    it('returns found: false when discovery cannot resolve a URL', async () => {
      mockDiscovery.resolveCitationUrl.mockResolvedValue(null);

      const result = await service.syncDocumentByCitation({
        citation: '58/2014/NĐ-CP',
      });

      expect(result).toEqual({ found: false });
      expect(mockClient.fetchDocumentPage).not.toHaveBeenCalled();
    });
  });
});
