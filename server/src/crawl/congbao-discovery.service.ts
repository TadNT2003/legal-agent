import { Injectable, Logger } from '@nestjs/common';
import { CongbaoListingClientService } from './congbao-listing-client.service';
import {
  parseCongbaoListingPage,
  type ParsedCongbaoListingPage,
} from './congbao-listing.parser';
import {
  type CitationKey,
  citationsMatch,
  extractCitationYear,
  parseCitationKey,
  parseListingCitationKey,
  resolveCongbaoTypeCandidates,
} from './congbao-citation-type.util';
import { parseVbplDate } from './vbpl.parser';

// Pages either side of the converged page that are scanned for the exact
// citation: numbering is only roughly date-ordered (e.g. 424 listed before
// 426 on the same day), and same-day volume can spill across a page boundary.
const LINEAR_SCAN_WINDOW = 2;

// How many neighbours of an undecidable page (target year, but no item to
// compare numbers with — common in mixed-issuer categories like
// quyet-dinh-l2) are probed before giving up and converging there.
const UNDECIDED_NEIGHBOUR_PROBES = 4;

/**
 * Where the target lies relative to one listing page. Pages run newest ->
 * oldest, so `older` means a higher page number.
 */
type PageDirection = 'newer' | 'older' | 'here' | 'undecided';

/**
 * Resolves a bare citation to a congbao.chinhphu.vn document URL via binary
 * search over date-sorted category-listing pages
 * (docs/proposal/congbao-source-evaluation.md). The congbao leg of
 * DocumentSyncCascadeService.syncByCitation.
 *
 * The search orders pages by the target's (year, number) among items of the
 * same citation suffix, not by year alone. A year-only search stops on any
 * page of the target year — at 10 items per page a year of Nghị định spans
 * ~40 pages — and its ±2-page confirm window then missed most documents
 * (law-index-flagged-documents.md §30).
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

  private itemYear(item: { issuedDateRaw: string }): number | null {
    const iso = parseVbplDate(item.issuedDateRaw);
    return iso ? Number(iso.slice(0, 4)) : null;
  }

  /**
   * Compares the target against one page. Prefers (year, number) of items
   * with the target's own `{number}/{year}/{suffix}` shape and suffix —
   * a category can mix issuers (QĐ-TTg, QĐ-BTC, …) and year-less
   * individual decisions, each on its own number sequence, so only
   * same-suffix items are comparable. Falls back to the items' issue-date
   * years. A target with no key (a year-less citation, searched by
   * issuingYear) converges on any page of its year, as before.
   */
  private direction(
    page: ParsedCongbaoListingPage,
    targetKey: CitationKey | null,
    targetYear: number,
  ): PageDirection {
    if (targetKey) {
      const target = targetKey.year * 1_000_000 + targetKey.number;
      const keys = page.items
        .map((item) =>
          parseListingCitationKey(item.citation, this.itemYear(item)),
        )
        .filter(
          (key): key is CitationKey =>
            key !== null && key.suffix === targetKey.suffix,
        )
        .map((key) => key.year * 1_000_000 + key.number);
      if (keys.length > 0) {
        if (Math.min(...keys) > target) return 'older';
        if (Math.max(...keys) < target) return 'newer';
        return 'here';
      }
    }

    const years = page.items
      .map((item) => this.itemYear(item))
      .filter((year): year is number => year !== null);
    if (years.length === 0) return 'undecided';
    if (Math.min(...years) > targetYear) return 'older';
    if (Math.max(...years) < targetYear) return 'newer';
    return targetKey ? 'undecided' : 'here';
  }

  /** Exact-document confirm for the final scan, tolerant of congbao's spellings. */
  private isTarget(
    item: ParsedCongbaoListingPage['items'][number],
    citation: string,
    targetKey: CitationKey | null,
  ): boolean {
    if (citationsMatch(item.citation, citation)) return true;
    const itemKey = parseListingCitationKey(item.citation, this.itemYear(item));
    return (
      targetKey !== null &&
      itemKey !== null &&
      itemKey.number === targetKey.number &&
      itemKey.year === targetKey.year &&
      itemKey.suffix === targetKey.suffix
    );
  }

  private async resolveWithinCategory(
    citation: string,
    typeSlug: string,
    targetYear: number,
  ): Promise<string | null> {
    const pages = new Map<number, ParsedCongbaoListingPage>();
    const fetchPage = async (n: number): Promise<ParsedCongbaoListingPage> => {
      let page = pages.get(n);
      if (!page) {
        page = parseCongbaoListingPage(
          await this.listingClient.fetchCategoryPage(typeSlug, n),
        );
        pages.set(n, page);
      }
      return page;
    };

    const page1 = await fetchPage(1);
    const totalPages = page1.totalPageCount;
    if (totalPages <= 0 || page1.items.length === 0) return null;

    const targetKey = parseCitationKey(citation);

    // Binary search, newest (page 1) -> oldest. An undecided page probes its
    // nearest neighbours inside [lo, hi] and steers by the first decided one.
    let lo = 1;
    let hi = totalPages;
    let converged: number | null = null;
    while (lo <= hi && converged === null) {
      const mid = Math.floor((lo + hi) / 2);
      let decidedPage = mid;
      let direction = this.direction(
        await fetchPage(mid),
        targetKey,
        targetYear,
      );
      for (
        let step = 1;
        direction === 'undecided' && step <= UNDECIDED_NEIGHBOUR_PROBES;
        step++
      ) {
        const neighbour = mid + (step % 2 === 1 ? 1 : -1) * Math.ceil(step / 2);
        if (neighbour < lo || neighbour > hi) continue;
        decidedPage = neighbour;
        direction = this.direction(
          await fetchPage(neighbour),
          targetKey,
          targetYear,
        );
      }

      if (direction === 'undecided') converged = mid;
      else if (direction === 'here') converged = decidedPage;
      else if (direction === 'older') lo = decidedPage + 1;
      else hi = decidedPage - 1;
    }

    // Without a 'here', the target (if listed) sits at the lo/hi crossing.
    const from = Math.max(1, (converged ?? hi) - LINEAR_SCAN_WINDOW);
    const to = Math.min(totalPages, (converged ?? lo) + LINEAR_SCAN_WINDOW);
    for (let p = from; p <= to; p++) {
      const hit = (await fetchPage(p)).items.find((item) =>
        this.isTarget(item, citation, targetKey),
      );
      if (hit) return hit.documentUrl;
    }
    return null;
  }
}
