import * as cheerio from 'cheerio';

// Pure parser for congbao.chinhphu.vn's category-listing pages (plain HTML,
// fetched by CongbaoListingClientService) — a different concern from
// congbao.parser.ts, which parses the document-DETAIL page's already-DOM-
// extracted data. See docs/proposal/congbao-source-evaluation.md's
// "Category listing (discovery)" section for the page shape this targets.
//
// Two layouts are handled:
// - Current (verified against live pages 2026-12-12): each item is a
//   `div.item--vb` whose text holds `Ký hiệu: …` and `Ban hành: DD/MM/YYYY`;
//   its document URL sits on a descendant's `data-url` (the share/copy-link
//   buttons) and on `a[href*="/van-ban/"]` links. `data-url` elements' OWN
//   text no longer contains the citation, which is what silently broke the
//   first-draft parser below (law-index-flagged-documents.md §30).
// - Legacy first draft: an element carrying `data-url` whose own text holds
//   both labels. Kept as a fallback, used only when no `.item--vb` exists.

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

const CONGBAO_ORIGIN = 'https://congbao.chinhphu.vn';

function absoluteDocumentUrl(href: string | undefined): string | undefined {
  if (!href) return undefined;
  const path = href.split('#')[0];
  return path.startsWith('http') ? path : `${CONGBAO_ORIGIN}${path}`;
}

function parseItemText(
  rawText: string,
  documentUrl: string | undefined,
): CongbaoListingItem | null {
  if (!documentUrl) return null;
  const text = rawText.replace(/\s+/g, ' ').trim();
  const citationMatch = text.match(CITATION_LABEL_RE);
  const dateMatch = text.match(ISSUED_DATE_RE);
  if (!citationMatch || !dateMatch) return null;
  return {
    citation: citationMatch[1].trim().normalize('NFC'),
    issuedDateRaw: dateMatch[1],
    documentUrl,
  };
}

export function parseCongbaoListingPage(
  html: string,
): ParsedCongbaoListingPage {
  const $ = cheerio.load(html);
  const totalMatch = html.match(TOTAL_PAGES_RE);
  const totalPageCount = totalMatch ? Number(totalMatch[1]) : 0;

  const items: CongbaoListingItem[] = [];
  const containers = $('.item--vb');
  if (containers.length > 0) {
    containers.each((_, el) => {
      const item = $(el);
      const documentUrl =
        item.find('[data-url]').first().attr('data-url') ??
        absoluteDocumentUrl(
          item.find('a[href*="/van-ban/"]').first().attr('href'),
        );
      const parsed = parseItemText(item.text(), documentUrl);
      if (parsed) items.push(parsed);
    });
  } else {
    $('[data-url]').each((_, el) => {
      const parsed = parseItemText($(el).text(), $(el).attr('data-url'));
      if (parsed) items.push(parsed);
    });
  }

  return { totalPageCount, items };
}
