import * as cheerio from 'cheerio';

// Pure parser for congbao.chinhphu.vn's category-listing pages (plain HTML,
// fetched by CongbaoListingClientService) — a different concern from
// congbao.parser.ts, which parses the document-DETAIL page's already-DOM-
// extracted data. See docs/proposal/congbao-source-evaluation.md's
// "Category listing (discovery)" section for the page shape this targets.
//
// FLAGGED, not silently assumed correct: the recon doc never captured raw
// listing-page HTML (only textual patterns: `Ký hiệu: ...`, `[Ban hành:
// DD/MM/YYYY]`, a `data-url` attribute, a `totalPageSodo` JS variable) — the
// attribute-selector approach below is a best-effort first draft, chosen
// specifically because it's robust to not knowing the exact wrapper markup.
// Before relying on this in production, fetch 2-3 real category pages and
// adjust selectors/regex against the real HTML, same rigor already applied
// to congbao.parser.ts's document-detail extraction in Phase 2.

export interface CongbaoListingItem {
  citation: string;
  /** DD/MM/YYYY. */
  issuedDateRaw: string;
  documentUrl: string;
}

export interface ParsedCongbaoListingPage {
  /** Total page count for this category, read from page 1's own `totalPageSodo` JS variable. 0 if not found. */
  totalPageCount: number;
  /** In-page order (newest-first within the page); pages themselves are sorted strictly newest -> oldest. */
  items: CongbaoListingItem[];
}

const TOTAL_PAGES_RE = /totalPageSodo\s*=\s*(\d+)/;
const CITATION_LABEL_RE = /Ký hiệu:\s*(\S+)/i;
const ISSUED_DATE_RE = /Ban hành:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i;

export function parseCongbaoListingPage(
  html: string,
): ParsedCongbaoListingPage {
  const $ = cheerio.load(html);
  const totalMatch = html.match(TOTAL_PAGES_RE);
  const totalPageCount = totalMatch ? Number(totalMatch[1]) : 0;

  const items: CongbaoListingItem[] = [];
  $('[data-url]').each((_, el) => {
    const documentUrl = $(el).attr('data-url');
    if (!documentUrl) return;
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    const citationMatch = text.match(CITATION_LABEL_RE);
    const dateMatch = text.match(ISSUED_DATE_RE);
    if (!citationMatch || !dateMatch) return;
    items.push({
      citation: citationMatch[1].trim(),
      issuedDateRaw: dateMatch[1],
      documentUrl,
    });
  });

  return { totalPageCount, items };
}
