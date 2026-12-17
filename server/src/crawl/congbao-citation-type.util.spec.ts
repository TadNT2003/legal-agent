import {
  extractCitationYear,
  looksLikeCitation,
  resolveCongbaoTypeCandidates,
} from './congbao-citation-type.util';

describe('resolveCongbaoTypeCandidates', () => {
  it('maps a Nghị định citation to nghi-dinh-l1', () => {
    expect(resolveCongbaoTypeCandidates('58/2014/NĐ-CP')).toEqual([
      { slug: 'nghi-dinh-l1', typeLabel: 'Nghị định' },
    ]);
  });

  it('maps a Quyết định citation to quyet-dinh-l2', () => {
    expect(resolveCongbaoTypeCandidates('93/QĐ-BCĐPTCNBD')).toEqual([
      { slug: 'quyet-dinh-l2', typeLabel: 'Quyết định' },
    ]);
  });

  it('matches Thông tư liên tịch before bare Thông tư', () => {
    const result = resolveCongbaoTypeCandidates('05/2020/TTLT-BTC-BNV');
    expect(result).toEqual([
      { slug: 'thong-tu-lien-tich-l5', typeLabel: 'Thông tư liên tịch' },
    ]);
  });

  it('maps a bare Thông tư citation to thong-tu-l3', () => {
    expect(resolveCongbaoTypeCandidates('05/2026/TT-BNG')).toEqual([
      { slug: 'thong-tu-l3', typeLabel: 'Thông tư' },
    ]);
  });

  it('returns all 3 ambiguous candidates, in priority order, for a bare QH-suffix citation', () => {
    expect(resolveCongbaoTypeCandidates('01/2025/QH15')).toEqual([
      { slug: 'luat-l13', typeLabel: 'Luật (ambiguous Quốc hội citation)' },
      {
        slug: 'nghi-quyet-l6',
        typeLabel: 'Nghị quyết (ambiguous Quốc hội citation)',
      },
      {
        slug: 'phap-lenh-l14',
        typeLabel: 'Pháp lệnh (ambiguous Quốc hội citation, rare)',
      },
    ]);
  });

  it('returns an empty list for an unrecognized citation format', () => {
    expect(resolveCongbaoTypeCandidates('completely unrecognized')).toEqual([]);
  });
});

describe('extractCitationYear', () => {
  it('extracts the year from a standard citation', () => {
    expect(extractCitationYear('58/2014/NĐ-CP')).toBe(2014);
  });

  it('returns null for an ad-hoc-numbered citation with no embedded year', () => {
    expect(extractCitationYear('93/QĐ-BCĐPTCNBD')).toBeNull();
  });
});

describe('looksLikeCitation', () => {
  it('returns true for a number-leading citation string', () => {
    expect(looksLikeCitation('58/2014/NĐ-CP')).toBe(true);
    expect(looksLikeCitation('93/QĐ-BCĐPTCNBD')).toBe(true);
  });

  it('returns false for free-text keywords', () => {
    expect(looksLikeCitation('Lao động')).toBe(false);
  });
});
