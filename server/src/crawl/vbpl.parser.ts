import { VBPL_HOST } from './constants';
import type {
  ParsedVbplAttributes,
  ParsedVbplDocument,
  RawAttributeEntry,
  RawVbplPage,
  RawVbplSearchItem,
  RawVbplSearchResponse,
  VbplSearchResult,
  VbplSearchResultItem,
} from './vbpl-document.interface';

// RELATION_LABEL_MAP/CONSOLIDATION_LABELS/parseRelations (which mapped every
// vbpl.vn relation-card heading to a document_reference row) were removed
// here once Stage C (docs/plan/reference-extraction-plan.vi.md) became the
// sole source of document_reference rows, extracting the same information
// (plus "consolidates", reintroduced as a reference_type) straight from full
// text instead of vbpl.vn's separate "Lược đồ" tab — see that plan's §4a for
// the full removal list and vbpl-client.service.ts's fetchDocument for the
// tab fetch itself being dropped alongside this.

const EMPTY_RELATION_PLACEHOLDER = '--';

/**
 * Best-effort extraction of a citation ("45/2019/QH14", "78/2025/NĐ-CP",
 * "216-NQ-QHK4", ...) from a relation entry's raw title text. Relation
 * entries carry no href/id (confirmed — they're React click handlers, not
 * real links), so this text match is the only way to resolve a target;
 * unmatched entries stay unresolved (document_reference.target_document_id
 * left null) rather than guessing, per the forward-reference-healing design.
 */
export function extractCitationFromTitle(title: string): string | null {
  const match = title.match(/số\s+([\dA-ZĐ][\dA-ZĐ/-]*[\dA-ZĐ])/i);
  return match ? match[1] : null;
}

/** "DD/MM/YYYY" -> "YYYY-MM-DD"; "--" (vbpl.vn's empty-value placeholder) -> null. */
export function parseVbplDate(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed === EMPTY_RELATION_PLACEHOLDER) return null;
  const match = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  const [, day, month, year] = match;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

/**
 * vbpl.vn's own "Số hiệu" attribute value is normally already just the bare
 * citation (e.g. "51/2024/QH15"), but it sometimes carries a redundant
 * "<Loại văn bản> số " / "số: " / "Số hiệu: " prefix (the field's own label,
 * duplicated into its value), or even a doubled "số số " typo — confirmed
 * live on vbpl.vn itself (not introduced by scraping): the exact same law
 * appears twice in search results, once with a clean citation and once with
 * one of these dirty variants. Left unstripped, that would fracture one real
 * document into two rows under document.citation_id's uniqueness
 * constraint. Old (pre-1960s) documents citationed as "Không số" ("no
 * number") are deliberately left as-is — those don't start with "số" so
 * this pattern doesn't touch them, and their citation collisions are a
 * separate, accepted issue (see law-index plan).
 */
export function normalizeCitation(raw: string): string {
  const prefixPattern =
    /^(?:(?:bộ\s+)?luật|nghị\s+định|nghị\s+quyết|thông\s+tư(?:\s+liên\s+tịch)?|pháp\s+lệnh|quyết\s+định|chỉ\s+thị|lệnh)?\s*số(?:\s+hiệu)?\s*:?\s*/i;

  let value = raw.trim();
  for (;;) {
    const stripped = value.replace(prefixPattern, '').trim();
    if (stripped === value) break;
    value = stripped;
  }
  return value || raw.trim();
}

const QUOC_HOI_NAME = 'Quốc hội';
// Exact spelling vbpl.vn itself uses ("Uỷ", not "Ủy") — must match byte-for-byte
// or resolveOrCreateIssuingBody (exact-string lookup) would create a second,
// duplicate issuing_body row instead of resolving to the existing one.
const UBTVQH_NAME = 'Uỷ ban Thường vụ Quốc hội';

/**
 * Matches citations issued under Quốc hội's own numbering scheme: modern
 * "<n>/<năm>/QH<khóa>" (e.g. "51/2024/QH15") and older batch-era
 * "<n>-<loại>/QHK<khóa>" forms (e.g. "216-NQ/QHK4"). Anchored to the end of
 * the string so it doesn't false-positive on citations that merely contain
 * "QH" elsewhere, and excludes any citation ending in "UBTVQH<khóa>" (a
 * negative lookbehind for a preceding letter) — "11/2016/UBTVQH13" ends in
 * "QH13" too, but belongs to Ủy ban Thường vụ Quốc hội, not Quốc hội itself.
 */
const QUOC_HOI_CITATION_PATTERN = /(?<![A-ZĐ])QHK?\d+$/i;

/** Matches citations issued under UBTVQH's own numbering scheme: modern
 * "<n>/<năm>/UBTVQH<khóa>" (e.g. "11/2016/UBTVQH13") and "<n>/PL-UBTVQH<khóa>"
 * (e.g. "15/2004/PL-UBTVQH11"). */
const UBTVQH_CITATION_PATTERN = /UBTVQH\d+$/i;

/**
 * Điều 4 khoản 2–3, Luật 64/2025/QH15 restricts "Luật"/"Bộ luật" to Quốc hội
 * and "Pháp lệnh" to Ủy ban Thường vụ Quốc hội exclusively — no other body
 * can issue those document types, regardless of what vbpl.vn's "Cơ quan ban
 * hành" attribute says. That attribute has been observed, on the live site
 * itself, to sometimes carry the drafting ministry instead (e.g. "Bộ Xây
 * dựng" on Luật Xây dựng số 135/2025/QH15, "Bộ Nông nghiệp và Môi trường" on
 * Pháp lệnh Giống cây trồng số 15/2004/PL-UBTVQH11) or the wrong chamber
 * (e.g. "Quốc hội" on Pháp lệnh số 11/2016/UBTVQH13) — a vbpl.vn source-data
 * defect, not a scrape bug (see docs/monitoring/law-index-flagged-documents.md).
 * "Nghị quyết" is ambiguous by itself (Chính phủ/Quốc hội/UBTVQH/HĐTP/HĐND
 * all issue nghị quyết too), so it's only corrected when the citation also
 * carries the matching chamber's own numbering — the same double signal
 * (tier + citation) used to spot the mismatch in the first place.
 */
export function correctQuocHoiIssuingBody(
  documentType: string,
  citation: string,
  issuingBodyRaw: string,
): string {
  const type = documentType.trim().toLowerCase();
  const current = issuingBodyRaw.trim();

  const isLawType = type === 'luật' || type === 'bộ luật';
  if (isLawType) return QUOC_HOI_NAME;
  if (type === 'pháp lệnh') return UBTVQH_NAME;

  if (type === 'nghị quyết') {
    if (current === QUOC_HOI_NAME || current === UBTVQH_NAME)
      return issuingBodyRaw;
    if (UBTVQH_CITATION_PATTERN.test(citation)) return UBTVQH_NAME;
    if (QUOC_HOI_CITATION_PATTERN.test(citation)) return QUOC_HOI_NAME;
  }

  return issuingBodyRaw;
}

export function parseAttributes(
  raw: RawAttributeEntry[],
): ParsedVbplAttributes {
  const byLabel = new Map(raw.map((e) => [e.label.trim(), e.value.trim()]));
  const get = (label: string) => byLabel.get(label) ?? null;

  const citation = get('Số hiệu');
  const documentType = get('Loại văn bản');
  const issuingBody = get('Cơ quan ban hành');
  if (!citation || !documentType || !issuingBody) {
    throw new Error(
      `vbpl.vn attributes tab missing a required field (citation/documentType/issuingBody) — got labels: ${raw.map((e) => e.label).join(', ')}`,
    );
  }

  const normalizedCitation = normalizeCitation(citation);

  return {
    citation: normalizedCitation,
    documentType,
    industry: get('Ngành'),
    field: get('Lĩnh vực'),
    issuingBody: correctQuocHoiIssuingBody(
      documentType,
      normalizedCitation,
      issuingBody,
    ),
    signerTitle: get('Chức danh'),
    signerName: get('Người ký'),
    // "Văn bản hợp nhất" (consolidated-text) documents have no "Ngày ban
    // hành" row at all — confirmed live on 52/VBHN-VPQH (the consolidated
    // Hiến pháp) — since they're compiled by an office, not promulgated.
    // vbpl.vn's own attributes tab uses "Ngày ký xác thực" (certification
    // date) in that slot instead; falling back to it keeps enactedDate
    // (document.schema.ts, NOT NULL) populated instead of throwing.
    issuedDateRaw: get('Ngày ban hành') ?? get('Ngày ký xác thực'),
    effectiveDateRaw: get('Ngày có hiệu lực'),
    expiryDateRaw: get('Ngày hết hiệu lực'),
    validityStatusRaw: get('Tình trạng hiệu lực'),
  };
}

export function parseVbplPage(raw: RawVbplPage): ParsedVbplDocument {
  const attributes = parseAttributes(raw.attributes);

  return {
    sourceUrl: raw.sourceUrl,
    scope: raw.scope,
    title: raw.title,
    fullText: raw.fullText,
    attributes,
    // Already real, absolute download URLs by this point — captured
    // directly off the network response in
    // vbpl-client.service.ts's fetchOriginalDocumentUrls, not reconstructed
    // here from a scraped filename (see that method's comment for why).
    originalDocumentUrls: raw.originalDocumentUrls,
  };
}

// ---- Search (targeted/filtered search against /van-ban/trung-uong) ----

/**
 * vbpl.vn's search POST responses are Next.js RSC ("React Server Components")
 * Flight-protocol streams, not plain JSON: each line is `<id>:<payload>`, and
 * exactly one line's payload is the JSON object carrying the actual search
 * result (the other lines carry framework-internal references). This just
 * extracts and parses that one line — it is not a reimplementation of the
 * Server Action wire protocol (see constants.ts's DISALLOWED_PATH_PREFIXES
 * comment on why that's deliberately avoided elsewhere in this module): the
 * real browser still performs the actual request, this only reads the body
 * it already produced.
 */
export function extractRscJsonPayload(body: string): unknown {
  for (const line of body.split('\n')) {
    const colonIndex = line.indexOf(':');
    if (colonIndex === -1) continue;
    const payload = line.slice(colonIndex + 1).trim();
    if (!payload.startsWith('{')) continue;
    try {
      return JSON.parse(payload);
    } catch {
      continue;
    }
  }
  throw new Error(
    'vbpl.vn search response had no parseable JSON object line — the RSC payload shape may have changed.',
  );
}

/**
 * Search result cards carry no href/id in the DOM (confirmed live — title
 * clicks are a React handler, not a real link), so the detail URL is built
 * from the item's id rather than read off the page. The human-readable slug
 * segment vbpl.vn puts before "--<id>" is purely cosmetic — confirmed live
 * that any placeholder slug resolves the same document — so a fixed segment
 * is used instead of replicating vbpl.vn's exact slugify rules.
 */
export function buildSearchResultUrl(id: string): string {
  return `https://${VBPL_HOST}/van-ban/chi-tiet/van-ban--${id}`;
}

/**
 * Pulls vbpl.vn's own internal document id back out of a document detail
 * URL. Used by document.repository.ts to disambiguate a citation that
 * collides with a different already-stored document (see
 * docs/monitoring/law-index-flagged-documents.md §4 — "Không số" and reused
 * pre-1998 batch citations are not unique on vbpl.vn, but this id always is).
 *
 * Takes the text after the *last* "--" in the URL's final path segment —
 * not a literal "van-ban--" prefix match. Two real shapes both need to work:
 * buildSearchResultUrl's own synthetic placeholder slug
 * (".../van-ban--101890") and vbpl.vn's real human-readable slugs from
 * sitemap-discovered URLs (".../thong-tu-so-05-2026-tt-bgddt-...--101890").
 * A prefix match on "van-ban--" only ever matched the former — confirmed
 * live this silently broke id extraction for every sitemap-sourced document
 * (~7% of the corpus at time of fix), all resolving to `null`, not just
 * documents with vbpl.vn's newer UUID-style ids (e.g.
 * "4978cbd0-6aee-11f1-980c-d3fdbd60ea75", which this also now handles — the
 * id itself is opaque, taking whatever text follows the final "--"
 * regardless of its shape).
 */
export function extractVbplInternalId(url: string): string | null {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  const lastSegment = pathname.split('/').filter(Boolean).pop();
  if (!lastSegment) return null;
  const parts = lastSegment.split('--');
  if (parts.length < 2) return null;
  return parts[parts.length - 1] || null;
}

/** "2024-01-18T00:00:00" -> "2024-01-18"; null/empty -> null. */
function toDateOnly(raw: string | null | undefined): string | null {
  return raw ? raw.slice(0, 10) : null;
}

function parseSearchItem(raw: RawVbplSearchItem): VbplSearchResultItem {
  return {
    sourceUrl: buildSearchResultUrl(raw.id),
    citation: raw.docNum,
    title: raw.title,
    documentType: raw.docType?.name ?? '',
    issuingBody: raw.agencyName,
    issuedDate: toDateOnly(raw.issueDate),
    effectiveDate: toDateOnly(raw.effFrom),
    expiryDate: toDateOnly(raw.effTo),
    validityStatus: raw.effStatus?.name ?? '',
  };
}

export function parseVbplSearchResponse(
  raw: RawVbplSearchResponse,
): VbplSearchResult {
  return {
    total: raw.total,
    page: raw.pageNumber,
    pageSize: raw.pageSize,
    items: raw.items.map(parseSearchItem),
  };
}

/** Combines extractRscJsonPayload + parseVbplSearchResponse — the one entry
 * point vbpl-client.service.ts's raw response body is turned into by
 * crawl.service.ts. */
export function parseVbplSearchPage(body: string): VbplSearchResult {
  const payload = extractRscJsonPayload(body) as RawVbplSearchResponse;
  return parseVbplSearchResponse(payload);
}
