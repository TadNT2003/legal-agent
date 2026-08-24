import { Injectable, Logger } from '@nestjs/common';
import { CongbaoListingClientService } from './congbao-listing-client.service';
import {
  parseCongbaoListingPage,
  type ParsedCongbaoListingPage,
} from './congbao-listing.parser';
import {
  extractCitationYear,
  resolveCongbaoTypeCandidates,
} from './congbao-citation-type.util';
import { parseVbplDate } from './vbpl.parser';

// Recon doc validated a fixed +/-2-page confirm window against exactly one
// worked example (58/2014/NĐ-CP, converged to page 211 of 265). A very
// high-volume category/year could in theory spill past it — starting with
// this simple fixed window rather than a more expensive adaptive-expansion
// version, per that doc's own "not yet validated at scale" caveat. Widen
// only if testing against a real high-volume year actually shows a miss.
const LINEAR_SCAN_WINDOW = 2;

/**
 * Resolves a bare citation to a congbao.chinhphu.vn document URL via binary
 * search over date-sorted category-listing pages — the discovery mechanism
 * docs/proposal/congbao-source-evaluation.md validated live (a 2014
 * citation resolved among 265 pages via 8 binary-search requests + 1
 * confirm, 9 plain HTTP GETs total, no browser). The congbao leg of
 * DocumentSyncCascadeService.syncByCitation.
 */
@Injectable()
export class CongbaoDiscoveryService {
  private readonly logger = new Logger(CongbaoDiscoveryService.name);

  constructor(private readonly listingClient: CongbaoListingClientService) {}

  async resolveCitationUrl(
    citation: string,
    issuingYear?: number,
  ): Promise<string | null> {
    const candidates = resolveCongbaoTypeCandidates(citation);
    if (candidates.length === 0) return null;

    const targetYear = extractCitationYear(citation) ?? issuingYear ?? null;
    if (targetYear === null) {
      this.logger.warn(
        `"${citation}" has no embedded year and no issuingYear was supplied — the binary search needs a year to converge on; skipping congbao.`,
      );
      return null;
    }

    for (const candidate of candidates) {
      const url = await this.resolveWithinCategory(
        citation,
        candidate.slug,
        targetYear,
      );
      if (url) return url;
    }
    return null;
  }

  private async fetchPage(
    typeSlug: string,
    page: number,
    page1Cache: ParsedCongbaoListingPage,
  ): Promise<ParsedCongbaoListingPage> {
    if (page === 1) return page1Cache;
    return parseCongbaoListingPage(
      await this.listingClient.fetchCategoryPage(typeSlug, page),
    );
  }

  private itemYear(item: { issuedDateRaw: string }): number | null {
    const iso = parseVbplDate(item.issuedDateRaw);
    return iso ? Number(iso.slice(0, 4)) : null;
  }

  private async resolveWithinCategory(
    citation: string,
    typeSlug: string,
    targetYear: number,
  ): Promise<string | null> {
    const page1 = parseCongbaoListingPage(
      await this.listingClient.fetchCategoryPage(typeSlug, 1),
    );
    const totalPages = page1.totalPageCount;
    if (totalPages <= 0 || page1.items.length === 0) return null;

    // Pages are sorted strictly newest -> oldest (page 1 newest). Binary
    // search on each probed page's FIRST item's year against targetYear.
    let lo = 1;
    let hi = totalPages;
    let convergedPage = totalPages;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const page = await this.fetchPage(typeSlug, mid, page1);
      const pageYear = page.items.length ? this.itemYear(page.items[0]) : null;
      if (pageYear === null) {
        hi = mid - 1;
        continue;
      }
      if (pageYear === targetYear) {
        convergedPage = mid;
        break;
      }
      if (pageYear > targetYear) {
        // Page still newer than target -> target is further toward higher
        // (older) page numbers.
        lo = mid + 1;
        convergedPage = mid;
      } else {
        // Page already older than target -> target is toward lower (newer)
        // page numbers.
        hi = mid - 1;
        convergedPage = mid;
      }
    }

    // Linear-scan +/-2 pages for the exact citation string, reading its
    // data-url — same-day publication volume can spill across a page
    // boundary (per the recon doc), so the confirm step isn't a single-page
    // check even after convergence.
    const from = Math.max(1, convergedPage - LINEAR_SCAN_WINDOW);
    const to = Math.min(totalPages, convergedPage + LINEAR_SCAN_WINDOW);
    for (let p = from; p <= to; p++) {
      const page = await this.fetchPage(typeSlug, p, page1);
      const hit = page.items.find((item) => item.citation === citation);
      if (hit) return hit.documentUrl;
    }
    return null;
  }
}
