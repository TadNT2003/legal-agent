import {
  citationsMatch,
  extractCitationYear,
  looksLikeCitation,
  resolveCongbaoTypeCandidates,
  parseCitationKey,
  parseListingCitationKey,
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

describe('parseCitationKey', () => {
  it('splits number/year/suffix and normalizes the suffix', () => {
    expect(parseCitationKey('58/2014/NĐ-CP')).toEqual({
      number: 58,
      year: 2014,
      suffix: 'NĐ-CP',
    });
    expect(parseCitationKey('38/2025/QĐ-TTg')?.suffix).toBe('QĐ-TTG');
    expect(parseCitationKey('15/2011/PL-UBTVQH12')).toEqual({
      number: 15,
      year: 2011,
      suffix: 'UBTVQH12',
    });
  });

  it('treats NFC and NFD spellings of the suffix as equal', () => {
    expect(parseCitationKey('58/2014/NĐ-CP'.normalize('NFD'))?.suffix).toBe(
      parseCitationKey('58/2014/NĐ-CP')?.suffix,
    );
  });

  it('returns null for year-less and malformed citations', () => {
    expect(parseCitationKey('2329/QĐ-TTg')).toBeNull();
    expect(parseCitationKey('93/QĐ-BCĐPTCNBD')).toBeNull();
    expect(parseCitationKey('Không số')).toBeNull();
  });
});

describe('parseCitationKey / citationsMatch — congbao spellings', () => {
  it("drops a leading PL- so Pháp lệnh match congbao's own spelling", () => {
    expect(parseCitationKey('15/2011/PL-UBTVQH12')?.suffix).toBe('UBTVQH12');
    expect(citationsMatch('15/2011/UBTVQH12', '15/2011/PL-UBTVQH12')).toBe(
      true,
    );
  });

  it('matches a number written with or without a leading zero', () => {
    expect(citationsMatch('4/2023/NĐ-CP', '04/2023/NĐ-CP')).toBe(true);
  });

  it('does not match a different number, year or issuer', () => {
    expect(citationsMatch('4/2023/NĐ-CP', '40/2023/NĐ-CP')).toBe(false);
    expect(citationsMatch('4/2023/NĐ-CP', '4/2022/NĐ-CP')).toBe(false);
    expect(citationsMatch('4/2023/QĐ-TTg', '4/2023/QĐ-BTC')).toBe(false);
  });

  it('compares year-less citations as normalized strings', () => {
    expect(citationsMatch('2329/QĐ-TTg', '2329/QĐ-TTG')).toBe(true);
    expect(citationsMatch('2329/QĐ-TTg', '2328/QĐ-TTg')).toBe(false);
  });
});

describe('resolveCongbaoTypeCandidates — bare UBTVQH citations', () => {
  it('tries Pháp lệnh, then Nghị quyết, for {number}/{year}/UBTVQH{term}', () => {
    expect(
      resolveCongbaoTypeCandidates('01/2022/UBTVQH15').map((c) => c.slug),
    ).toEqual(['phap-lenh-l14', 'nghi-quyet-l6']);
    expect(
      resolveCongbaoTypeCandidates('04/2023/UBTVQH').map((c) => c.slug),
    ).toEqual(['phap-lenh-l14', 'nghi-quyet-l6']);
  });

  it('keeps PL-UBTVQH on Pháp lệnh only and plain Quốc hội on the 3-way branch', () => {
    expect(
      resolveCongbaoTypeCandidates('15/2011/PL-UBTVQH12').map((c) => c.slug),
    ).toEqual(['phap-lenh-l14']);
    expect(
      resolveCongbaoTypeCandidates('82/2025/QH15').map((c) => c.slug),
    ).toEqual(['luat-l13', 'nghi-quyet-l6', 'phap-lenh-l14']);
  });
});

describe('parseListingCitationKey', () => {
  it("reads congbao's year-less NQ-UBTVQH spelling with the issue year", () => {
    expect(parseListingCitationKey('833/NQ-UBTVQH14', 2019)).toEqual({
      number: 833,
      year: 2019,
      suffix: 'UBTVQH14',
    });
    expect(parseListingCitationKey('833/NQ-UBTVQH14', 2019)).toEqual(
      parseCitationKey('833/2019/UBTVQH14'),
    );
  });

  it('defers to parseCitationKey otherwise, and stays null for other year-less items', () => {
    expect(parseListingCitationKey('58/2014/NĐ-CP', 2014)).toEqual(
      parseCitationKey('58/2014/NĐ-CP'),
    );
    expect(parseListingCitationKey('404/NQ-CP', 2026)).toBeNull();
    expect(parseListingCitationKey('833/NQ-UBTVQH14', null)).toBeNull();
  });
});
