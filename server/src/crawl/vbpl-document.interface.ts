// Raw shapes extracted straight from the rendered DOM by vbpl-client.service.ts
// (via page.evaluate()) — deliberately dumb, no interpretation yet. vbpl.parser.ts
// turns these into the typed shapes below.
export interface RawAttributeEntry {
  label: string;
  value: string;
}

// RawRelationSection (the "luoc-do" tab's raw DOM shape) removed along with
// the tab fetch itself — see RawVbplPage's own doc comment below.

export type VbplScope = 'trung-uong' | 'dia-phuong' | 'unknown';

/**
 * Everything vbpl-client.service.ts extracts for one document across its 3
 * tab loads (full text, thuoc-tinh, hien-thi-pdf) — down from 4: the
 * "luoc-do" (relations) tab is no longer fetched at all once Stage C
 * (docs/plan/reference-extraction-plan.vi.md) became the sole source of
 * document_reference rows, extracting the same information straight from
 * full text instead.
 */
export interface RawVbplPage {
  sourceUrl: string;
  scope: VbplScope;
  /**
   * The full "Loại văn bản + số + trích yếu" title string, e.g. "Thông tư số
   * 05/2026/TT-BNG Hướng dẫn dịch Quốc hiệu...". vbpl.vn has no separate
   * title field on the attributes ("Thuộc tính") tab — this is read from the
   * breadcrumb's last item, which is also how relation entries render other
   * documents' titles (see vbpl.parser.ts's extractCitationFromTitle).
   */
  title: string;
  /** Null when vbpl.vn has no "Nội dung" tab for this document at all — some
   * (mostly older) documents only offer a scanned original via "Văn bản gốc",
   * no digitized body text (see vbpl-client.service.ts's
   * extractScopeTitleAndFullText). */
  fullText: string | null;
  attributes: RawAttributeEntry[];
  /** Direct download URLs for the "Văn bản gốc" tab's scanned original
   * file(s) — present on every document, not just the no-"Nội dung"-tab
   * ones. Captured straight off the network response (see
   * vbpl-client.service.ts's fetchOriginalDocumentUrls), not reconstructed
   * from a scraped filename — the tab renders in more than one DOM shape
   * and a filename isn't reliably present in all of them. Empty array if
   * vbpl.vn reports zero files. */
  originalDocumentUrls: string[];
}

// ---- Parsed / domain shapes (vbpl.parser.ts output) ----

export interface ParsedVbplAttributes {
  citation: string;
  documentType: string;
  industry: string | null;
  field: string | null;
  issuingBody: string;
  signerTitle: string | null;
  signerName: string | null;
  issuedDateRaw: string | null;
  effectiveDateRaw: string | null;
  expiryDateRaw: string | null;
  /** Null when vbpl.vn's own attributes tab has no "Tình trạng hiệu lực" row
   * at all — confirmed live on some very-recently-issued documents (an
   * upstream data gap, not a scrape failure). */
  validityStatusRaw: string | null;
}

// VbplReferenceType/VbplChangeType/VbplRelation (the shared reference/change-type
// vocabulary vbpl.parser.ts and congbao.parser.ts both mapped their own
// relation taxonomies onto) removed along with the deterministic
// upsertRelations write path they fed (docs/plan/reference-extraction-plan.vi.md
// §4a) — document_reference.reference_type/change_type (persistence/schema/
// document-reference.schema.ts) are the canonical enums now, and Stage C's
// own ExtractedReferenceType/ExtractedChangeType (reference-extraction/
// llm-reference-extractor.ts) is the equivalent for the new write path.

// VbplConsolidation ("hợp nhất" as a document-level flag/FK) removed —
// "consolidates" is now a reference_type (Stage C extracts it from full
// text like every other cross-document reference, docs/plan/reference-extraction-plan.vi.md
// §5/Bối cảnh), not a field on ParsedVbplDocument.

export interface ParsedVbplDocument {
  sourceUrl: string;
  scope: VbplScope;
  title: string;
  /** Null when vbpl.vn has no "Nội dung" tab for this document — see RawVbplPage.fullText. */
  fullText: string | null;
  attributes: ParsedVbplAttributes;
  /** Direct download URLs for the "Văn bản gốc" scanned original file(s) —
   * see RawVbplPage.originalDocumentFilenames and
   * vbpl.parser.ts's buildOriginalDocumentUrl. */
  originalDocumentUrls: string[];
}

// ---- Search (targeted/filtered search against /van-ban/trung-uong) ----

export type VbplSearchScope = 'noi-dung' | 'tieu-de' | 'so-hieu';

/**
 * Sidebar/advanced-panel filter labels are passed through verbatim as the
 * exact strings vbpl.vn's own checkboxes/dropdown render (e.g. "Luật",
 * "Bộ Tư pháp", "Còn hiệu lực") rather than mapped to an enum — the "Cơ quan
 * ban hành" list alone has 90+ entries that change as the site adds
 * agencies. An unrecognized label fails fast with a clear error instead of
 * silently matching nothing (see vbpl-client.service.ts).
 */
export interface VbplSearchFilters {
  keyword?: string;
  searchScope?: VbplSearchScope;
  exactPhrase?: boolean;
  /** "Nhóm văn bản" sidebar checkboxes, e.g. "Văn bản quy phạm pháp luật". */
  documentGroups?: string[];
  /** "Cơ quan ban hành" sidebar checkboxes, e.g. "Bộ Tư pháp". */
  issuingBodies?: string[];
  /** "Hình thức văn bản" sidebar checkboxes, e.g. "Luật", "Nghị định". */
  documentTypes?: string[];
  /** "Tình trạng hiệu lực" advanced-panel dropdown, e.g. "Còn hiệu lực". */
  validityStatus?: string;
  /** dd/mm/yyyy */
  issuedFrom?: string;
  issuedTo?: string;
  effectiveFrom?: string;
  effectiveTo?: string;
  expiredFrom?: string;
  expiredTo?: string;
  page?: number;
  pageSize?: number;
}

/**
 * One item from the search endpoint's underlying JSON payload — a Next.js
 * Server Action response the real browser triggers by submitting the filter
 * form. Read via the resulting network response rather than DOM-scraped:
 * result cards render with no href/id in the DOM, only a client-side click
 * handler (confirmed live — see vbpl-client.service.ts's searchDocuments).
 * Field names/casing match the wire payload as-is.
 */
export interface RawVbplSearchItem {
  id: string;
  title: string;
  docNum: string;
  docType: { name: string } | null;
  issueDate: string | null;
  effFrom: string | null;
  effTo: string | null;
  effStatus: { name: string } | null;
  agencyName: string;
}

export interface RawVbplSearchResponse {
  total: number;
  pageNumber: number;
  pageSize: number;
  items: RawVbplSearchItem[];
}

export interface VbplSearchResultItem {
  sourceUrl: string;
  citation: string;
  title: string;
  documentType: string;
  issuingBody: string;
  issuedDate: string | null;
  effectiveDate: string | null;
  expiryDate: string | null;
  validityStatus: string;
}

export interface VbplSearchResult {
  total: number;
  page: number;
  pageSize: number;
  items: VbplSearchResultItem[];
}
