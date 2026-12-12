import { parseCongbaoDocument } from './congbao.parser';
import type {
  RawCongbaoAttributeEntry,
  RawCongbaoPage,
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
  textNormalization: null,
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
