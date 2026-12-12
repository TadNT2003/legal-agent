import { parseVbplDate } from './vbpl.parser';
import type {
  CongbaoAttributes,
  ParsedCongbaoDocument,
  RawCongbaoAttributeEntry,
  RawCongbaoPage,
} from './congbao-document.interface';

/**
 * Turns congbao-client.service.ts's raw DOM extraction into the domain shape
 * this module persists. Pure, DI-free, mirrors crawl/chinhphu.parser.ts's
 * parseChinhPhuDocument — fails loud on a document missing a field this
 * module cannot persist without (documentType/issuingBody — document.schema.ts
 * has both NOT NULL), rather than guessing.
 */

// CONGBAO_RELATION_LABEL_MAP/parseCongbaoRelations (congbao's 11-category
// "Lược đồ" taxonomy, mapped onto the shared VbplReferenceType/VbplChangeType
// vocabulary) removed here once Stage C
// (docs/plan/reference-extraction-plan.vi.md) became the sole source of
// document_reference rows — see that plan's §4a for the removal list. Unlike
// vbpl.vn, congbao's relations render in the SAME page load as
// attributes/downloads (congbao-client.service.ts's fetchDocumentPage), not
// a separate throttled tab fetch, so removing this had no scrape-cost
// benefit — it was pure dead-code cleanup, not an optimization.

function parseCongbaoAttributes(
  raw: RawCongbaoAttributeEntry[],
): CongbaoAttributes {
  const get = (label: string): string | null => {
    const entry = raw.find((e) => e.label === label);
    return entry && entry.value ? entry.value : null;
  };

  const citation = get('Số, ký hiệu');
  const documentType = get('Loại văn bản');
  const issuingBody = get('Cơ quan ban hành');
  if (!citation || !documentType || !issuingBody) {
    throw new Error(
      `congbao.chinhphu.vn attributes panel missing a required field (citation/documentType/issuingBody) — got labels: ${raw.map((e) => e.label).join(', ')}`,
    );
  }

  return {
    citation,
    documentType,
    issuingBody,
    issuedDateRaw: get('Ngày ban hành'),
    effectiveDateRaw: get('Ngày hiệu lực'),
    signerName: get('Người ký'),
    signerTitle: null,
    industry: null,
    field: null,
    expiryDateRaw: null,
    validityStatusRaw: null,
  };
}

export function parseCongbaoDocument(
  raw: RawCongbaoPage,
): ParsedCongbaoDocument {
  return {
    sourceUrl: raw.sourceUrl,
    title: raw.title,
    attributes: parseCongbaoAttributes(raw.attributes),
    fullText: raw.fullText,
    extractionMethod: raw.extractionMethod,
    textNormalization: raw.textNormalization,
    attachmentFileUrls: raw.attachmentFileUrls,
  };
}

// Re-exported so congbao-crawl.service.ts / congbao-document.repository.ts
// don't need a second import path for date parsing — congbao's own
// DD/MM/YYYY convention is identical to vbpl.vn's.
export { parseVbplDate };
