import {
  parseReferenceTitle,
  pickTitleMatch,
  storedTitleName,
  titleKeyword,
  type TitleMatchCandidate,
} from './title-match';

describe('parseReferenceTitle', () => {
  it.each([
    ['Nghị định này'],
    ['Luật này'],
    ['Quyết định này'],
    ['Thông tư nêu trên'],
  ])('reads %s as a self-reference', (title) => {
    expect(parseReferenceTitle(title)).toEqual({ kind: 'self' });
  });

  it.each([
    ['pháp luật về năng lượng nguyên tử'],
    ['Quy chuẩn kỹ thuật quốc gia về đơn vị đăng kiểm'],
    ['Nghị định'],
  ])('reads %s as unmatchable', (title) => {
    expect(parseReferenceTitle(title)).toEqual({ kind: 'unmatchable' });
  });

  it('splits type, name and the year of a full date', () => {
    expect(
      parseReferenceTitle('Luật Tổ chức Chính phủ ngày 19 tháng 6 năm 2015'),
    ).toEqual({
      kind: 'named',
      typeKey: 'luat',
      name: 'to chuc chinh phu',
      year: 2015,
    });
  });

  it('reads "năm YYYY", a trailing year, "Căn cứ" and the issuer', () => {
    expect(parseReferenceTitle('Luật Đất đai năm 2013')).toMatchObject({
      name: 'dat dai',
      year: 2013,
    });
    expect(parseReferenceTitle('Luật Đất đai 2024')).toMatchObject({
      name: 'dat dai',
      year: 2024,
    });
    expect(
      parseReferenceTitle('Căn cứ Luật Ngân sách nhà nước của Quốc hội'),
    ).toMatchObject({
      typeKey: 'luat',
      name: 'ngan sach nha nuoc',
      year: null,
    });
  });

  it('prefers the longer type name and drops a số hiệu', () => {
    expect(parseReferenceTitle('Bộ luật Lao động')).toMatchObject({
      typeKey: 'bo luat',
      name: 'lao dong',
    });
    expect(
      parseReferenceTitle('Nghị quyết liên tịch số 01/2020 về phối hợp'),
    ).toMatchObject({ typeKey: 'nghi quyet lien tich', name: 've phoi hop' });
  });

  it('ignores punctuation and NFD input', () => {
    expect(
      parseReferenceTitle(
        'Luật Thực hành tiết kiệm, chống lãng phí'.normalize('NFD'),
      ),
    ).toMatchObject({ name: 'thuc hanh tiet kiem chong lang phi' });
  });
});

describe('storedTitleName', () => {
  it.each([
    ['Luật số 20/2023/QH15 luật Giao dịch điện tử.', 'giao dich dien tu'],
    [
      'Nghị định số 23/2019/NĐ-CP về hoạt động triển lãm.',
      've hoat dong trien lam',
    ],
    [
      'Pháp lệnh số 15/2011/UBTVQH12 pháp lệnh Sửa đổi, bổ sung một số điều của Pháp lệnh Kiểm sát viên.',
      'sua doi bo sung mot so dieu cua phap lenh kiem sat vien',
    ],
    [
      'Về kiểm tra và xử lý văn bản quy phạm pháp luật',
      've kiem tra va xu ly van ban quy pham phap luat',
    ],
  ])('%s → %s', (title, name) => {
    expect(storedTitleName(title)).toBe(name);
  });
});

describe('pickTitleMatch', () => {
  const candidates: TitleMatchCandidate[] = [
    {
      id: 'tccp-2015',
      title: 'Luật số 76/2015/QH13 luật Tổ chức Chính phủ.',
      documentType: 'Luật',
      enactedDate: '2015-06-19',
    },
    {
      id: 'tccp-2025',
      title: 'Luật số 63/2025/QH15 luật Tổ chức Chính phủ.',
      documentType: 'Luật',
      enactedDate: '2025-02-18',
    },
    {
      id: 'blld',
      title: 'Bộ luật số 45/2019/QH14 bộ luật Lao động.',
      documentType: 'Bộ luật',
      enactedDate: '2019-11-20',
    },
  ];
  const named = (title: string) => {
    const parsed = parseReferenceTitle(title);
    if (parsed.kind !== 'named') throw new Error(parsed.kind);
    return parsed;
  };

  it('needs the year when several editions match', () => {
    expect(
      pickTitleMatch(named('Luật Tổ chức Chính phủ'), candidates),
    ).toBeNull();
    expect(
      pickTitleMatch(named('Luật Tổ chức Chính phủ năm 2015'), candidates),
    ).toBe('tccp-2015');
  });

  it('treats Luật and Bộ luật as one type', () => {
    expect(pickTitleMatch(named('Luật Lao động'), candidates)).toBe('blld');
    expect(pickTitleMatch(named('Bộ luật Lao động'), candidates)).toBe('blld');
  });

  it('does not match on a shared part of the name', () => {
    expect(
      pickTitleMatch(named('Luật Tổ chức Quốc hội'), candidates),
    ).toBeNull();
    expect(pickTitleMatch(named('Luật Chính phủ'), candidates)).toBeNull();
  });
});

describe('titleKeyword', () => {
  it('returns the longest accented word of the name', () => {
    const title = 'Luật Tổ chức Chính phủ ngày 19 tháng 6 năm 2015';
    const parsed = parseReferenceTitle(title);
    expect(parsed.kind).toBe('named');
    if (parsed.kind !== 'named') return;
    expect(titleKeyword(title, parsed.name)).toBe('Chính');
  });
});
