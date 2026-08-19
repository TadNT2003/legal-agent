import {
  CONGBAO_RELATION_LABEL_MAP,
  parseCongbaoDocument,
  parseCongbaoRelations,
} from './congbao.parser';
import type {
  RawCongbaoAttributeEntry,
  RawCongbaoPage,
  RawCongbaoRelationSection,
} from './congbao-document.interface';

const makeAttributes = (
  overrides?: Partial<Record<string, string>>,
): RawCongbaoAttributeEntry[] => {
  const values: Record<string, string> = {
    'Loại văn bản': 'Nghị định',
    'Số, ký hiệu': '58/2014/NĐ-CP',
    'Cơ quan ban hành': 'CHÍNH PHỦ',
    'Ngày ban hành': '16/06/2014',
    'Trích yếu': 'quy định chức năng, nhiệm vụ, quyền hạn...',
    'Người ký': 'NGUYỄN TẤN DŨNG',
    'Ngày hiệu lực': '05/08/2014',
    'Công báo': '631 + 632',
    ...overrides,
  };
  return Object.entries(values)
    .filter(([, value]) => value !== '')
    .map(([label, value]) => ({ label, value }));
};

const makeRaw = (overrides?: Partial<RawCongbaoPage>): RawCongbaoPage => ({
  sourceUrl:
    'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
  title:
    'Nghị định số 58/2014/NĐ-CP quy định chức năng, nhiệm vụ, quyền hạn và cơ cấu tổ chức của Bộ Nội vụ.',
  attributes: makeAttributes(),
  relations: [],
  fullText: null,
  extractionMethod: null,
  attachmentFileUrls: [],
  ...overrides,
});

describe('parseCongbaoDocument', () => {
  it('maps a fully-populated raw page into the parsed shape', () => {
    const parsed = parseCongbaoDocument(makeRaw());

    expect(parsed.sourceUrl).toBe(
      'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
    );
    expect(parsed.attributes).toEqual({
      citation: '58/2014/NĐ-CP',
      documentType: 'Nghị định',
      issuingBody: 'CHÍNH PHỦ',
      issuedDateRaw: '16/06/2014',
      effectiveDateRaw: '05/08/2014',
      signerName: 'NGUYỄN TẤN DŨNG',
      signerTitle: null,
      industry: null,
      field: null,
      expiryDateRaw: null,
      validityStatusRaw: null,
    });
  });

  it('carries fullText/extractionMethod/attachmentFileUrls straight through', () => {
    const parsed = parseCongbaoDocument(
      makeRaw({
        fullText: 'Điều 1. Vị trí và chức năng...',
        extractionMethod: 'pdf',
        attachmentFileUrls: ['https://g7.cdnchinhphu.vn/api/download/stream?x'],
      }),
    );
    expect(parsed.fullText).toBe('Điều 1. Vị trí và chức năng...');
    expect(parsed.extractionMethod).toBe('pdf');
    expect(parsed.attachmentFileUrls).toEqual([
      'https://g7.cdnchinhphu.vn/api/download/stream?x',
    ]);
  });

  it('throws when citation is missing', () => {
    expect(() =>
      parseCongbaoDocument(
        makeRaw({ attributes: makeAttributes({ 'Số, ký hiệu': '' }) }),
      ),
    ).toThrow(/citation\/documentType\/issuingBody/);
  });

  it('throws when documentType is missing', () => {
    expect(() =>
      parseCongbaoDocument(
        makeRaw({ attributes: makeAttributes({ 'Loại văn bản': '' }) }),
      ),
    ).toThrow(/citation\/documentType\/issuingBody/);
  });

  it('throws when issuingBody is missing', () => {
    expect(() =>
      parseCongbaoDocument(
        makeRaw({ attributes: makeAttributes({ 'Cơ quan ban hành': '' }) }),
      ),
    ).toThrow(/citation\/documentType\/issuingBody/);
  });

  it('passes through null effectiveDateRaw when "Ngày hiệu lực" is absent', () => {
    const parsed = parseCongbaoDocument(
      makeRaw({ attributes: makeAttributes({ 'Ngày hiệu lực': '' }) }),
    );
    expect(parsed.attributes.effectiveDateRaw).toBeNull();
  });
});

describe('CONGBAO_RELATION_LABEL_MAP', () => {
  it('has exactly the 11 confirmed live categories', () => {
    expect(Object.keys(CONGBAO_RELATION_LABEL_MAP)).toHaveLength(11);
  });
});

describe('parseCongbaoRelations', () => {
  const section = (
    categoryLabel: string,
    entries: string[] = [],
  ): RawCongbaoRelationSection => ({ categoryLabel, entries });

  it('maps "Văn bản căn cứ" to outbound has_basis', () => {
    const relations = parseCongbaoRelations([
      section('Văn bản căn cứ', [
        'Nghị định số 36/2012/NĐ-CP quy định chức năng, nhiệm vụ, quyền hạn và cơ cấu tổ chức của Bộ, cơ quan ngang Bộ.',
      ]),
    ]);
    expect(relations).toEqual([
      {
        referenceType: 'has_basis',
        changeType: null,
        thisDocIsSource: true,
        otherDocRawText:
          'Nghị định số 36/2012/NĐ-CP quy định chức năng, nhiệm vụ, quyền hạn và cơ cấu tổ chức của Bộ, cơ quan ngang Bộ.',
        otherDocCitation: '36/2012/NĐ-CP',
      },
    ]);
  });

  it('maps "Văn bản căn cứ văn bản này" to inbound has_basis', () => {
    const relations = parseCongbaoRelations([
      section('Văn bản căn cứ văn bản này', [
        'Luật số 76/2015/QH13 luật tổ chức Chính phủ.',
      ]),
    ]);
    expect(relations[0]).toMatchObject({
      referenceType: 'has_basis',
      thisDocIsSource: false,
    });
  });

  // Confirmed live by cross-referencing two real, mutually-linked documents
  // (see congbao.parser.ts's own doc comment) — "bị thay thế" is OUTBOUND
  // (this document replaced the listed one), the one inverted pair relative
  // to the usual bị/được=inbound convention.
  it('maps "Văn bản bị thay thế/bãi bỏ/hủy bỏ/đình chỉ" to outbound repeals+replace', () => {
    const relations = parseCongbaoRelations([
      section('Văn bản bị thay thế/bãi bỏ/hủy bỏ/đình chỉ', [
        'Nghị định số 61/2012/NĐ-CP quy định chức năng, nhiệm vụ, quyền hạn và cơ cấu tổ chức của Bộ Nội vụ.',
      ]),
    ]);
    expect(relations[0]).toMatchObject({
      referenceType: 'repeals',
      changeType: 'replace',
      thisDocIsSource: true,
      otherDocCitation: '61/2012/NĐ-CP',
    });
  });

  it('maps plain "Văn bản thay thế/bãi bỏ/hủy bỏ/đình chỉ" (no "bị") to inbound repeals+replace', () => {
    const relations = parseCongbaoRelations([
      section('Văn bản thay thế/bãi bỏ/hủy bỏ/đình chỉ', [
        'Nghị định số 34/2017/NĐ-CP quy định chức năng, nhiệm vụ, quyền hạn và cơ cấu tổ chức của Bộ Nội vụ.',
      ]),
    ]);
    expect(relations[0]).toMatchObject({
      referenceType: 'repeals',
      changeType: 'replace',
      thisDocIsSource: false,
      otherDocCitation: '34/2017/NĐ-CP',
    });
  });

  it('maps the "một phần" (partial) variants with a null changeType, distinct from the full-replace variants', () => {
    const relations = parseCongbaoRelations([
      section('Văn bản bị thay thế/bãi bỏ/hủy bỏ/đình chỉ một phần', [
        'Nghị định số 1/2020/NĐ-CP.',
      ]),
      section('Văn bản thay thế/bãi bỏ/hủy bỏ/đình chỉ một phần', [
        'Nghị định số 2/2020/NĐ-CP.',
      ]),
    ]);
    expect(relations[0]).toMatchObject({
      referenceType: 'repeals',
      changeType: null,
      thisDocIsSource: true,
    });
    expect(relations[1]).toMatchObject({
      referenceType: 'repeals',
      changeType: null,
      thisDocIsSource: false,
    });
  });

  it('maps "Văn bản dẫn chiếu" to outbound cites, with no inbound counterpart in the map', () => {
    const relations = parseCongbaoRelations([
      section('Văn bản dẫn chiếu', ['Luật số 1/2020/QH14.']),
    ]);
    expect(relations[0]).toMatchObject({
      referenceType: 'cites',
      thisDocIsSource: true,
    });
    expect(
      CONGBAO_RELATION_LABEL_MAP['Văn bản được dẫn chiếu'],
    ).toBeUndefined();
  });

  it('produces zero relations for a category with zero entries', () => {
    expect(parseCongbaoRelations([section('Văn bản hướng dẫn', [])])).toEqual(
      [],
    );
  });

  it('throws on an unrecognized category label', () => {
    expect(() =>
      parseCongbaoRelations([section('Văn bản không xác định', ['x'])]),
    ).toThrow(/Unrecognized congbao/);
  });
});
