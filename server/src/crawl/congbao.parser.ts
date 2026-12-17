import { extractCitationFromTitle, parseVbplDate } from './vbpl.parser';
import type {
  VbplChangeType,
  VbplReferenceType,
  VbplRelation,
} from './vbpl-document.interface';
import type {
  CongbaoAttributes,
  ParsedCongbaoDocument,
  RawCongbaoAttributeEntry,
  RawCongbaoPage,
  RawCongbaoRelationSection,
} from './congbao-document.interface';

/**
 * Turns congbao-client.service.ts's raw DOM extraction into the domain shape
 * this module persists. Pure, DI-free, mirrors crawl/chinhphu.parser.ts's
 * parseChinhPhuDocument — fails loud on a document missing a field this
 * module cannot persist without (documentType/issuingBody — document.schema.ts
 * has both NOT NULL), rather than guessing.
 */

/**
 * congbao's 11-category "Lược đồ" taxonomy, mapped onto the shared
 * VbplReferenceType/VbplChangeType vocabulary (docs/proposal/
 * congbao-source-evaluation.md's "Relations" section) — confirmed live
 * against two real, mutually-referencing documents (Nghị định 58/2014/NĐ-CP
 * and Nghị định 34/2017/NĐ-CP, the decree that later replaced it), not
 * guessed from label text alone. Coarser than vbpl.vn's 26-label/13-concept
 * map (vbpl.parser.ts's RELATION_LABEL_MAP) — congbao has no "corrects" vs
 * "amends" split (both fold into 'amends'), no "một phần" (partial) variant
 * of change_type (the enum has none to map onto — partial vs. whole is
 * preserved only as changeType null-vs-'replace', a weak signal, not a
 * dedicated value), and "Văn bản dẫn chiếu" (cites) has no inbound
 * counterpart at all in congbao's own UI (confirmed on both sample
 * documents — only 11 cards render, not 13).
 *
 * Direction convention for most pairs matches vbpl.vn's own: unprefixed =
 * outbound (thisDocIsSource: true), "được"/"bị" prefixed = inbound
 * (thisDocIsSource: false). The one confirmed EXCEPTION is the "thay thế"
 * family, where congbao inverts this: "Văn bản BỊ thay thế/bãi bỏ/hủy
 * bỏ/đình chỉ" is the OUTBOUND direction (documents *this* one replaced),
 * and plain "Văn bản thay thế/bãi bỏ/hủy bỏ/đình chỉ" (no "bị") is INBOUND
 * (the document that replaced *this* one) — confirmed by cross-checking
 * both directions live: 58/2014/NĐ-CP's own "bị thay thế" category lists
 * 61/2012/NĐ-CP (58/2014 replaced the older 61/2012), while 34/2017/NĐ-CP's
 * "bị thay thế" category lists 58/2014/NĐ-CP (34/2017 later replaced
 * 58/2014) — and 34/2017's own plain "thay thế" (no bị) category is empty,
 * consistent with nothing having replaced it yet. Chronology (61/2012 <
 * 58/2014 < 34/2017) independently confirms the direction, not just the
 * label grammar.
 */
export const CONGBAO_RELATION_LABEL_MAP: Record<
  string,
  {
    referenceType: VbplReferenceType;
    changeType: VbplChangeType;
    thisDocIsSource: boolean;
  }
> = {
  'Văn bản căn cứ văn bản này': {
    referenceType: 'has_basis',
    changeType: null,
    thisDocIsSource: false,
  },
  'Văn bản căn cứ': {
    referenceType: 'has_basis',
    changeType: null,
    thisDocIsSource: true,
  },

  'Văn bản sửa đổi bổ sung/đính chính': {
    referenceType: 'amends',
    changeType: null,
    thisDocIsSource: true,
  },
  'Văn bản bị sửa đổi bổ xung/được đính chính': {
    referenceType: 'amends',
    changeType: null,
    thisDocIsSource: false,
  },

  'Văn bản hướng dẫn': {
    referenceType: 'guides',
    changeType: null,
    thisDocIsSource: true,
  },
  'Văn bản được hướng dẫn': {
    referenceType: 'guides',
    changeType: null,
    thisDocIsSource: false,
  },

  // One-directional in congbao's own taxonomy — no inbound "được dẫn chiếu"
  // counterpart exists (confirmed: only 11 cards render on both sample
  // documents, not 13).
  'Văn bản dẫn chiếu': {
    referenceType: 'cites',
    changeType: null,
    thisDocIsSource: true,
  },

  // See this file's own doc comment above — "bị" here is OUTBOUND (this
  // document replaced the listed one), not inbound, the one confirmed
  // inversion of the usual được/bị=inbound convention.
  'Văn bản bị thay thế/bãi bỏ/hủy bỏ/đình chỉ': {
    referenceType: 'repeals',
    changeType: 'replace',
    thisDocIsSource: true,
  },
  'Văn bản thay thế/bãi bỏ/hủy bỏ/đình chỉ': {
    referenceType: 'repeals',
    changeType: 'replace',
    thisDocIsSource: false,
  },
  'Văn bản bị thay thế/bãi bỏ/hủy bỏ/đình chỉ một phần': {
    referenceType: 'repeals',
    changeType: null,
    thisDocIsSource: true,
  },
  'Văn bản thay thế/bãi bỏ/hủy bỏ/đình chỉ một phần': {
    referenceType: 'repeals',
    changeType: null,
    thisDocIsSource: false,
  },
};

export function parseCongbaoRelations(
  sections: RawCongbaoRelationSection[],
): VbplRelation[] {
  const relations: VbplRelation[] = [];
  for (const section of sections) {
    const mapping = CONGBAO_RELATION_LABEL_MAP[section.categoryLabel];
    if (!mapping) {
      throw new Error(
        `Unrecognized congbao.chinhphu.vn relation category "${section.categoryLabel}" — CONGBAO_RELATION_LABEL_MAP in congbao.parser.ts needs a new entry (or this is a genuinely new relation type congbao added).`,
      );
    }
    for (const entry of section.entries) {
      relations.push({
        referenceType: mapping.referenceType,
        changeType: mapping.changeType,
        thisDocIsSource: mapping.thisDocIsSource,
        otherDocRawText: entry,
        otherDocCitation: extractCitationFromTitle(entry),
      });
    }
  }
  return relations;
}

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
    attachmentFileUrls: raw.attachmentFileUrls,
    relations: parseCongbaoRelations(raw.relations),
  };
}

// Re-exported so congbao-crawl.service.ts / congbao-document.repository.ts
// don't need a second import path for date parsing — congbao's own
// DD/MM/YYYY convention is identical to vbpl.vn's.
export { parseVbplDate };
