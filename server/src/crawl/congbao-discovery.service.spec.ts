jest.mock('./congbao-listing.parser', () => ({
  parseCongbaoListingPage: jest.fn(),
}));

import { CongbaoDiscoveryService } from './congbao-discovery.service';
import { parseCongbaoListingPage } from './congbao-listing.parser';
import type { ParsedCongbaoListingPage } from './congbao-listing.parser';
import type { CongbaoListingClientService } from './congbao-listing-client.service';

const mockParseCongbaoListingPage =
  parseCongbaoListingPage as jest.MockedFunction<
    typeof parseCongbaoListingPage
  >;

describe('CongbaoDiscoveryService', () => {
  let service: CongbaoDiscoveryService;
  let mockListingClient: {
    fetchCategoryPage: jest.Mock<Promise<string>, [string, number]>;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockListingClient = {
      fetchCategoryPage: jest.fn((slug: string, page: number) =>
        Promise.resolve(`${slug}|${page}`),
      ),
    };
    service = new CongbaoDiscoveryService(
      mockListingClient as unknown as CongbaoListingClientService,
    );
  });

  /** Decodes the `${slug}|${page}` marker fetchCategoryPage above returns, and looks up that page's synthetic item(s) from `pagesBySlug`. */
  function setUpCategories(
    pagesBySlug: Record<
      string,
      {
        totalPageCount: number;
        pageItem: (page: number) => ParsedCongbaoListingPage['items'][number];
      }
    >,
  ) {
    mockParseCongbaoListingPage.mockImplementation((marker: string) => {
      const [slug, pageStr] = marker.split('|');
      const page = Number(pageStr);
      const category = pagesBySlug[slug];
      if (!category) return { totalPageCount: 0, items: [] };
      return {
        totalPageCount: category.totalPageCount,
        items: [category.pageItem(page)],
      };
    });
  }

  it("resolves the recon doc's validated worked example (58/2014/NĐ-CP among 265 pages)", async () => {
    // Pages sorted newest -> oldest; page 211 is the single page in the
    // target year, surrounded by newer (<=210) and older (>211) pages —
    // mirrors docs/proposal/congbao-source-evaluation.md's live-tested
    // convergence sequence (133->199->232->215->207->211).
    setUpCategories({
      'nghi-dinh-l1': {
        totalPageCount: 265,
        pageItem: (page) => {
          const year = page <= 210 ? 2016 : page === 211 ? 2014 : 2012;
          const citation =
            page === 211 ? '58/2014/NĐ-CP' : `${page}/${year}/NĐ-CP`;
          return {
            citation,
            issuedDateRaw: `01/01/${year}`,
            documentUrl: `https://congbao.chinhphu.vn/van-ban/doc-page-${page}.htm`,
          };
        },
      },
    });

    const url = await service.resolveCitationUrl('58/2014/NĐ-CP');

    expect(url).toBe('https://congbao.chinhphu.vn/van-ban/doc-page-211.htm');
    // O(log N) — nowhere near a 265-page linear walk.
    expect(mockListingClient.fetchCategoryPage.mock.calls.length).toBeLessThan(
      20,
    );
  });

  it('returns null immediately (no HTTP calls) when the citation has no embedded year and no issuingYear was supplied', async () => {
    const url = await service.resolveCitationUrl('93/QĐ-BCĐPTCNBD');

    expect(url).toBeNull();
    expect(mockListingClient.fetchCategoryPage).not.toHaveBeenCalled();
  });

  it('uses the issuingYear fallback when the citation has no embedded year', async () => {
    setUpCategories({
      'quyet-dinh-l2': {
        totalPageCount: 200,
        pageItem: (page) => {
          const year = page <= 149 ? 2021 : page === 150 ? 2019 : 2017;
          const citation =
            page === 150 ? '93/QĐ-BCĐPTCNBD' : `${page}/${year}/QĐ-X`;
          return {
            citation,
            issuedDateRaw: `01/01/${year}`,
            documentUrl: `https://congbao.chinhphu.vn/van-ban/doc-page-${page}.htm`,
          };
        },
      },
    });

    const url = await service.resolveCitationUrl('93/QĐ-BCĐPTCNBD', 2019);

    expect(url).toBe('https://congbao.chinhphu.vn/van-ban/doc-page-150.htm');
  });

  it('tries the next ambiguous QH-suffix candidate (luat-l13 -> nghi-quyet-l6) when the first misses', async () => {
    setUpCategories({
      'luat-l13': {
        totalPageCount: 10,
        // Every page reports a year far from the target -> converges but
        // the linear-scan confirm never finds an exact citation match.
        pageItem: (page) => ({
          citation: `${page}/9999/QH15`,
          issuedDateRaw: '01/01/9999',
          documentUrl: 'unused',
        }),
      },
      'nghi-quyet-l6': {
        totalPageCount: 10,
        pageItem: (page) => ({
          citation: page === 5 ? '01/2025/QH15' : `${page}/2025/QH15`,
          issuedDateRaw: '01/01/2025',
          documentUrl: `https://congbao.chinhphu.vn/van-ban/nq-page-${page}.htm`,
        }),
      },
    });

    const url = await service.resolveCitationUrl('01/2025/QH15');

    expect(url).toBe('https://congbao.chinhphu.vn/van-ban/nq-page-5.htm');
  });

  it('returns null when the type is entirely unrecognized', async () => {
    const url = await service.resolveCitationUrl('completely unrecognized');

    expect(url).toBeNull();
    expect(mockListingClient.fetchCategoryPage).not.toHaveBeenCalled();
  });

  it('returns null when the category has zero pages/items', async () => {
    setUpCategories({
      'nghi-dinh-l1': {
        totalPageCount: 0,
        pageItem: (page) => ({
          citation: `${page}/2014/NĐ-CP`,
          issuedDateRaw: '01/01/2014',
          documentUrl: 'unused',
        }),
      },
    });

    const url = await service.resolveCitationUrl('58/2014/NĐ-CP');

    expect(url).toBeNull();
  });

  /** Like setUpCategories, but a page may carry any number of items. */
  function setUpPages(
    slug: string,
    totalPageCount: number,
    itemsForPage: (page: number) => ParsedCongbaoListingPage['items'],
  ) {
    mockParseCongbaoListingPage.mockImplementation((marker: string) => {
      const [markerSlug, pageStr] = marker.split('|');
      if (markerSlug !== slug) return { totalPageCount: 0, items: [] };
      return { totalPageCount, items: itemsForPage(Number(pageStr)) };
    });
  }

  const item = (citation: string, issuedDateRaw: string, page: number) => ({
    citation,
    issuedDateRaw,
    documentUrl: `https://congbao.chinhphu.vn/van-ban/${encodeURIComponent(citation)}-p${page}.htm`,
  });

  /** 400 Nghị định a year, 10 per page, newest first: 2026 is pages 1–40, 2025 pages 41–80, … */
  function nghiDinhPages(page: number) {
    return Array.from({ length: 10 }, (_, i) => {
      const rank = (page - 1) * 10 + i;
      const year = 2026 - Math.floor(rank / 400);
      return item(`${400 - (rank % 400)}/${year}/NĐ-CP`, `01/06/${year}`, page);
    });
  }

  it('finds a citation far from wherever the search first meets its year (regression: §30 missed a page-1 citation)', async () => {
    setUpPages('nghi-dinh-l1', 277, nghiDinhPages);

    expect(await service.resolveCitationUrl('398/2026/NĐ-CP')).toBe(
      'https://congbao.chinhphu.vn/van-ban/398%2F2026%2FN%C4%90-CP-p1.htm',
    );
    expect(await service.resolveCitationUrl('172/2026/NĐ-CP')).toBe(
      'https://congbao.chinhphu.vn/van-ban/172%2F2026%2FN%C4%90-CP-p23.htm',
    );
    expect(await service.resolveCitationUrl('395/2025/NĐ-CP')).toBe(
      'https://congbao.chinhphu.vn/van-ban/395%2F2025%2FN%C4%90-CP-p41.htm',
    );
  });

  it('stays logarithmic: well under 20 GETs for a 277-page category', async () => {
    setUpPages('nghi-dinh-l1', 277, nghiDinhPages);

    await service.resolveCitationUrl('172/2026/NĐ-CP');

    expect(mockListingClient.fetchCategoryPage.mock.calls.length).toBeLessThan(
      20,
    );
  });

  it('fetches each page at most once per lookup', async () => {
    setUpPages('nghi-dinh-l1', 277, nghiDinhPages);

    await service.resolveCitationUrl('172/2026/NĐ-CP');

    const pagesFetched = mockListingClient.fetchCategoryPage.mock.calls.map(
      (call) => call[1],
    );
    expect(new Set(pagesFetched).size).toBe(pagesFetched.length);
  });

  it('compares only same-suffix numbers in a mixed-issuer category, probing past pages with none', async () => {
    // quyet-dinh-l2 interleaves year-less QĐ-TTg, other issuers' QĐ and the
    // sparse year-bearing QĐ-TTg; only the last share a number sequence
    // with the target. Every 3rd page has one, numbered 60 down to 1.
    setUpPages('quyet-dinh-l2', 180, (page) => {
      const items = [
        item(`${3000 - page}/QĐ-TTg`, '01/06/2025', page),
        item(`${500 - page}/2025/QĐ-BTC`, '01/06/2025', page),
      ];
      if (page % 3 === 0) {
        items.push(item(`${61 - page / 3}/2025/QĐ-TTg`, '01/06/2025', page));
      }
      return items;
    });

    expect(await service.resolveCitationUrl('16/2025/QĐ-TTg')).toBe(
      'https://congbao.chinhphu.vn/van-ban/16%2F2025%2FQ%C4%90-TTg-p135.htm',
    );
  });

  it('matches the citation regardless of case and Unicode normalization', async () => {
    setUpPages('nghi-dinh-l1', 277, nghiDinhPages);

    expect(
      await service.resolveCitationUrl('398/2026/nđ-cp'.normalize('NFD')),
    ).not.toBeNull();
  });

  it('returns null, without walking the whole category, for a citation that is not listed', async () => {
    setUpPages('nghi-dinh-l1', 277, nghiDinhPages);

    expect(await service.resolveCitationUrl('999/2026/NĐ-CP')).toBeNull();
    expect(mockListingClient.fetchCategoryPage.mock.calls.length).toBeLessThan(
      20,
    );
  });

  it("matches congbao's own spelling: no leading zero, no PL- prefix", async () => {
    setUpPages('nghi-dinh-l1', 277, (page) =>
      nghiDinhPages(page).map((entry) => ({
        ...entry,
        citation: entry.citation.replace(/^0+(\d)/, '$1'),
      })),
    );
    expect(await service.resolveCitationUrl('09/2026/NĐ-CP')).not.toBeNull();

    setUpPages('phap-lenh-l14', 3, (page) =>
      page === 3
        ? [
            item('16/2011/UBTVQH12', '30/06/2011', 3),
            item('15/2011/UBTVQH12', '19/02/2011', 3),
          ]
        : [item(`0${page}/2022/UBTVQH15`, '24/03/2022', page)],
    );
    expect(await service.resolveCitationUrl('15/2011/PL-UBTVQH12')).toBe(
      'https://congbao.chinhphu.vn/van-ban/15%2F2011%2FUBTVQH12-p3.htm',
    );
  });

  it('finds a UBTVQH resolution that congbao lists year-less as N/NQ-UBTVQH{term}', async () => {
    // 50 numbers a page, numbered through the term: 900 down to 401 (2019),
    // interleaved with year-less NQ-CP that must be ignored.
    setUpPages('nghi-quyet-l6', 10, (page) =>
      Array.from({ length: 50 }, (_, i) => {
        const n = 900 - (page - 1) * 50 - i;
        return i % 5 === 4
          ? item(`${n}/NQ-CP`, '01/06/2019', page)
          : item(`${n}/NQ-UBTVQH14`, '01/06/2019', page);
      }),
    );

    expect(await service.resolveCitationUrl('653/2019/UBTVQH14')).toBe(
      'https://congbao.chinhphu.vn/van-ban/653%2FNQ-UBTVQH14-p5.htm',
    );
  });
});
