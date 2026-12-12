// Domain shapes this module produces from congbao.chinhphu.vn — mirrors
// crawl/chinhphu-document.interface.ts's Raw.../Parsed... split, scoped down
// to what congbao.chinhphu.vn actually exposes on its document detail page.
// See docs/proposal/congbao-source-evaluation.md for the reconnaissance this
// is built against.

/**
 * congbao.chinhphu.vn's own "Thuộc tính" panel. Unlike vanban.chinhphu.vn,
 * congbao DOES expose "Ngày hiệu lực" (effectiveDateRaw) — a real advantage
 * over vanban's permanent gap there. Still no "Tình trạng hiệu lực" field at
 * all (confirmed live) — validityStatusRaw stays null, same as vanban,
 * leaving document.status NULL for congbao-sourced rows. industry/field
 * aren't exposed either (vbpl.vn-only attributes).
 */
import type { LegalTextNormalizationCounts } from '../text-normalization/legal-text-normalizer';

export interface CongbaoAttributes {
  citation: string;
  documentType: string;
  issuingBody: string;
  /** DD/MM/YYYY — "Ngày ban hành". */
  issuedDateRaw: string | null;
  /** DD/MM/YYYY — "Ngày hiệu lực". Confirmed present on congbao (unlike vanban.chinhphu.vn, which has no equivalent field at all). */
  effectiveDateRaw: string | null;
  /** "Người ký". */
  signerName: string | null;
  signerTitle: null;
  industry: null;
  field: null;
  expiryDateRaw: null;
  validityStatusRaw: null;
}

export interface RawCongbaoAttributeEntry {
  label: string;
  value: string;
}

/** Raw shape of one "Lược đồ" relation category card — mirrors vbpl-document.interface.ts's RawRelationSection, kept as congbao's own copy per this module's self-contained-quartet convention (see chinhphu-document.interface.ts's own precedent). */
export interface RawCongbaoRelationSection {
  /** The rendered category label, e.g. "Văn bản căn cứ" — count already stripped (unlike vbpl.vn's "(N)" suffix, congbao renders the count in its own nested `.number` span, not appended to the label text). */
  categoryLabel: string;
  /** Raw title text of each linked document, e.g. "Nghị định số 36/2012/NĐ-CP quy định...". */
  entries: string[];
}

/** Everything congbao-client.service.ts extracts for one document — DOM data plus the already-downloaded-and-decoded full text (congbao's extraction is deterministic PDF/DOCX parsing, not a pluggable OCR/VLM port, so there is no separate later "extraction" step the way vanban.chinhphu.vn's DOCUMENT_TEXT_EXTRACTOR needs). */
export interface RawCongbaoPage {
  sourceUrl: string;
  title: string;
  attributes: RawCongbaoAttributeEntry[];
  relations: RawCongbaoRelationSection[];
  /** Null only if congbao served neither a working DOCX/DOC nor a working PDF download for this document — not expected in practice per the source-evaluation doc's archive-wide finding (a genuine text-layer PDF is confirmed present back to ~Dec 2010), kept nullable defensively rather than assumed. */
  fullText: string | null;
  /** 'docx' | 'pdf' — which download congbao-client.service.ts actually decoded; null alongside a null fullText. */
  extractionMethod: string | null;
  /** What the `congbao-pdf` normalization profile changed in the text (PDF only, else null) — see text-normalization/legal-text-normalizer.ts. */
  textNormalization: LegalTextNormalizationCounts | null;
  /** Every download-gateway URL found on the page (PDF and, when present, DOCX/DOC), not just whichever one extraction used — same "keep every attachment URL" posture as ParsedChinhPhuDocument.attachmentFileUrls. */
  attachmentFileUrls: string[];
}

export interface ParsedCongbaoDocument {
  sourceUrl: string;
  title: string;
  attributes: CongbaoAttributes;
  fullText: string | null;
  extractionMethod: string | null;
  textNormalization: LegalTextNormalizationCounts | null;
  attachmentFileUrls: string[];
  // relations (CONGBAO_RELATION_LABEL_MAP-mapped) removed here — Stage C
  // (docs/plan/reference-extraction-plan.vi.md) now extracts document_reference
  // rows straight from full text instead. RawCongbaoPage.relations below is
  // deliberately left as-is: congbao's relations render in the same page
  // load as attributes/downloads (no separate throttled fetch to cut, unlike
  // vbpl.vn's "luoc-do" tab), so dropping the raw DOM extraction too would be
  // pure code churn with zero scrape-cost benefit — see that plan's §4a.
}
