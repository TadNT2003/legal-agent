import {
  citationVariants,
  pickEquivalentCitationRow,
} from './citation-equivalence';

const spellings = (citation: string) =>
  citationVariants(citation).map((v) => v.citation);

describe('citationVariants', () => {
  it('lists the citation itself first', () => {
    expect(spellings('04/2023/NĐ-CP')[0]).toBe('04/2023/NĐ-CP');
    expect(spellings('4/2023/NĐ-CP')[0]).toBe('4/2023/NĐ-CP');
  });

  it('matches a single-digit number with and without its leading zero', () => {
    expect(spellings('04/2023/NĐ-CP')).toEqual([
      '04/2023/NĐ-CP',
      '4/2023/NĐ-CP',
    ]);
    expect(spellings('4/2023/NĐ-CP')).toEqual([
      '4/2023/NĐ-CP',
      '04/2023/NĐ-CP',
    ]);
  });

  it('leaves numbers of two or more digits alone', () => {
    expect(spellings('15/2011/NĐ-CP')).toEqual(['15/2011/NĐ-CP']);
    expect(spellings('100/2015/QH13')).toEqual(['100/2015/QH13']);
  });

  it('adds or drops PL- before UBTVQH, marked Pháp-lệnh-only', () => {
    expect(citationVariants('15/2011/PL-UBTVQH12')).toEqual([
      { citation: '15/2011/PL-UBTVQH12', phapLenhOnly: false },
      { citation: '15/2011/UBTVQH12', phapLenhOnly: true },
    ]);
    expect(citationVariants('2/2020/UBTVQH14')).toEqual([
      { citation: '2/2020/UBTVQH14', phapLenhOnly: false },
      { citation: '02/2020/UBTVQH14', phapLenhOnly: false },
      { citation: '2/2020/PL-UBTVQH14', phapLenhOnly: true },
      { citation: '02/2020/PL-UBTVQH14', phapLenhOnly: true },
    ]);
  });

  it('does not touch NQ-UBTVQH or year-less citations beyond the number', () => {
    expect(spellings('1094/NQ-UBTVQH13')).toEqual(['1094/NQ-UBTVQH13']);
    expect(spellings('5/NQ-CP')).toEqual(['5/NQ-CP', '05/NQ-CP']);
  });

  it('matches the TTg/TTG case variant', () => {
    expect(spellings('9/2011/QĐ-TTG')).toEqual([
      '9/2011/QĐ-TTG',
      '09/2011/QĐ-TTG',
      '9/2011/QĐ-TTg',
      '09/2011/QĐ-TTg',
    ]);
  });

  it('NFC-normalizes and trims', () => {
    const nfd = ' 04/2023/NĐ-CP '.normalize('NFD');
    expect(spellings(nfd)).toEqual(['04/2023/NĐ-CP', '4/2023/NĐ-CP']);
  });

  it('returns a non-numbered citation unchanged', () => {
    expect(spellings('Không số')).toEqual(['Không số']);
    expect(spellings('66.7/2025/NQ-CP')).toEqual(['66.7/2025/NQ-CP']);
  });
});

describe('pickEquivalentCitationRow', () => {
  const row = (citationId: string, documentType = 'Nghị định') => ({
    citationId,
    documentType,
  });

  it('prefers the exact spelling when several are stored', () => {
    const variants = citationVariants('04/2023/NĐ-CP');
    expect(
      pickEquivalentCitationRow(variants, [
        row('4/2023/NĐ-CP'),
        row('04/2023/NĐ-CP'),
      ])?.citationId,
    ).toBe('04/2023/NĐ-CP');
  });

  it('falls back to another spelling', () => {
    const variants = citationVariants('04/2023/NĐ-CP');
    expect(
      pickEquivalentCitationRow(variants, [row('4/2023/NĐ-CP')])?.citationId,
    ).toBe('4/2023/NĐ-CP');
  });

  it('accepts a PL- toggle only onto a Pháp lệnh', () => {
    const variants = citationVariants('15/2011/PL-UBTVQH12');
    expect(
      pickEquivalentCitationRow(variants, [
        row('15/2011/UBTVQH12', 'Pháp lệnh'),
      ])?.citationId,
    ).toBe('15/2011/UBTVQH12');
    expect(
      pickEquivalentCitationRow(variants, [
        row('15/2011/UBTVQH12', 'Nghị quyết'),
      ]),
    ).toBeNull();
  });

  it('returns null when nothing matches', () => {
    expect(
      pickEquivalentCitationRow(citationVariants('04/2023/NĐ-CP'), []),
    ).toBeNull();
  });
});
