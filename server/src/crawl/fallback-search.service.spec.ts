import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { FallbackSearchService } from './fallback-search.service';

describe('FallbackSearchService', () => {
  let service: FallbackSearchService;
  let mockCrawlService: jest.Mocked<any>;
  let mockChinhPhuSearch: jest.Mocked<any>;
  let mockCongbaoDiscovery: jest.Mocked<any>;

  beforeEach(() => {
    mockCrawlService = { searchDocuments: jest.fn() };
    mockChinhPhuSearch = { search: jest.fn() };
    mockCongbaoDiscovery = { resolveCitationUrl: jest.fn() };
    service = new FallbackSearchService(
      mockCrawlService,
      mockChinhPhuSearch,
      mockCongbaoDiscovery,
    );
  });

  it('returns vbpl.vn results without touching vanban.chinhphu.vn when vbpl.vn has matches', async () => {
    mockCrawlService.searchDocuments.mockResolvedValue({
      total: 1,
      page: 1,
      pageSize: 10,
      items: [{ citation: '51/2024/QH15' }],
    });

    const result = await service.search({ keyword: 'Lao động' });

    expect(result.source).toBe('vbpl.vn');
    expect(mockCrawlService.searchDocuments).toHaveBeenCalledWith({
      keyword: 'Lao động',
    });
    expect(mockChinhPhuSearch.search).not.toHaveBeenCalled();
  });

  it('falls back to vanban.chinhphu.vn when vbpl.vn returns zero matches, deriving keyword/issuingBody/year', async () => {
    mockCrawlService.searchDocuments.mockResolvedValue({
      total: 0,
      page: 1,
      pageSize: 10,
      items: [],
    });
    mockChinhPhuSearch.search.mockResolvedValue({
      total: 1,
      items: [{ citation: '45/2019/QH14' }],
      issuingBodyUnresolved: false,
    });

    const result = await service.search({
      keyword: 'Lao động',
      issuingBodies: ['Quốc hội'],
      issuedFrom: '01/01/2019',
      issuedTo: '31/12/2019',
      pageSize: 20,
    });

    expect(result.source).toBe('vanban.chinhphu.vn');
    expect(mockChinhPhuSearch.search).toHaveBeenCalledWith({
      keyword: 'Lao động',
      issuingBody: 'Quốc hội',
      issuedYear: '2019',
      maxResults: 20,
    });
  });

  it('falls back to congbao.chinhphu.vn when the keyword is citation-shaped and vbpl.vn misses', async () => {
    mockCrawlService.searchDocuments.mockResolvedValue({
      total: 0,
      page: 1,
      pageSize: 10,
      items: [],
    });
    mockCongbaoDiscovery.resolveCitationUrl.mockResolvedValue(
      'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
    );

    const result = await service.search({ keyword: '58/2014/NĐ-CP' });

    expect(result).toEqual({
      source: 'congbao.chinhphu.vn',
      result: {
        total: 1,
        items: [
          {
            sourceUrl:
              'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
            citation: '58/2014/NĐ-CP',
          },
        ],
      },
    });
    expect(mockChinhPhuSearch.search).not.toHaveBeenCalled();
  });

  it('never tries congbao for a non-citation-shaped keyword', async () => {
    mockCrawlService.searchDocuments.mockResolvedValue({
      total: 0,
      page: 1,
      pageSize: 10,
      items: [],
    });
    mockChinhPhuSearch.search.mockResolvedValue({
      total: 0,
      items: [],
      issuingBodyUnresolved: false,
    });

    await service.search({ keyword: 'Lao động' });

    expect(mockCongbaoDiscovery.resolveCitationUrl).not.toHaveBeenCalled();
  });

  it('falls through to vanban.chinhphu.vn when the keyword is citation-shaped but congbao also misses', async () => {
    mockCrawlService.searchDocuments.mockResolvedValue({
      total: 0,
      page: 1,
      pageSize: 10,
      items: [],
    });
    mockCongbaoDiscovery.resolveCitationUrl.mockResolvedValue(null);
    mockChinhPhuSearch.search.mockResolvedValue({
      total: 1,
      items: [{ citation: '58/2014/NĐ-CP' }],
      issuingBodyUnresolved: false,
    });

    const result = await service.search({ keyword: '58/2014/NĐ-CP' });

    expect(result.source).toBe('vanban.chinhphu.vn');
    expect(mockChinhPhuSearch.search).toHaveBeenCalled();
  });

  it('derives issuedYear from issuedFrom alone when issuedTo is not set', async () => {
    mockCrawlService.searchDocuments.mockResolvedValue({
      total: 0,
      page: 1,
      pageSize: 10,
      items: [],
    });
    mockChinhPhuSearch.search.mockResolvedValue({
      total: 0,
      items: [],
      issuingBodyUnresolved: false,
    });

    await service.search({ issuedFrom: '15/06/2021' });

    expect(mockChinhPhuSearch.search).toHaveBeenCalledWith(
      expect.objectContaining({ issuedYear: '2021' }),
    );
  });

  it("prefers issuedFrom's year when issuedFrom/issuedTo span different years", async () => {
    mockCrawlService.searchDocuments.mockResolvedValue({
      total: 0,
      page: 1,
      pageSize: 10,
      items: [],
    });
    mockChinhPhuSearch.search.mockResolvedValue({
      total: 0,
      items: [],
      issuingBodyUnresolved: false,
    });

    await service.search({ issuedFrom: '01/01/2019', issuedTo: '31/12/2020' });

    expect(mockChinhPhuSearch.search).toHaveBeenCalledWith(
      expect.objectContaining({ issuedYear: '2019' }),
    );
  });

  it('uses only the first issuingBody when several were requested', async () => {
    mockCrawlService.searchDocuments.mockResolvedValue({
      total: 0,
      page: 1,
      pageSize: 10,
      items: [],
    });
    mockChinhPhuSearch.search.mockResolvedValue({
      total: 0,
      items: [],
      issuingBodyUnresolved: false,
    });

    await service.search({ issuingBodies: ['Quốc hội', 'Bộ Tư pháp'] });

    expect(mockChinhPhuSearch.search).toHaveBeenCalledWith(
      expect.objectContaining({ issuingBody: 'Quốc hội' }),
    );
  });

  it('falls back to vanban.chinhphu.vn when vbpl.vn rejects the issuingBody filter', async () => {
    mockCrawlService.searchDocuments.mockRejectedValue(
      new BadRequestException(
        '"Không tồn tại" is not a recognized "Cơ quan ban hành" filter option on vbpl.vn.',
      ),
    );
    mockChinhPhuSearch.search.mockResolvedValue({
      total: 1,
      items: [{ citation: '45/2019/QH14' }],
      issuingBodyUnresolved: false,
    });

    const result = await service.search({ issuingBodies: ['Không tồn tại'] });

    expect(result.source).toBe('vanban.chinhphu.vn');
  });

  it('propagates a vbpl.vn outage (BadGatewayException) instead of falling back', async () => {
    mockCrawlService.searchDocuments.mockRejectedValue(
      new BadGatewayException('vbpl.vn unreachable'),
    );

    await expect(service.search({ keyword: 'Lao động' })).rejects.toThrow(
      BadGatewayException,
    );
    expect(mockChinhPhuSearch.search).not.toHaveBeenCalled();
  });
});
