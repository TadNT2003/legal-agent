jest.mock('./congbao-listing.parser', () => ({
  parseCongbaoListingPage: jest.fn(),
}));

import { CongbaoDiscoveryService } from './congbao-discovery.service';
import { parseCongbaoListingPage } from './congbao-listing.parser';
import type { ParsedCongbaoListingPage } from './congbao-listing.parser';

const mockParseCongbaoListingPage =
  parseCongbaoListingPage as jest.MockedFunction<
    typeof parseCongbaoListingPage
  >;

describe('CongbaoDiscoveryService', () => {
  let service: CongbaoDiscoveryService;
  let mockListingClient: jest.Mocked<any>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockListingClient = {
      fetchCategoryPage: jest.fn(
        async (slug: string, page: number) => `${slug}|${page}`,
      ),
    };
    service = new CongbaoDiscoveryService(mockListingClient);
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
});
