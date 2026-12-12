import {
  joinWrappedReferences,
  normalizeLegalText,
  reflowHardWrappedLines,
  stripCongbaoRunningHeaders,
} from './legal-text-normalizer';

describe('normalizeLegalText', () => {
  it('trims lines, drops blank ones, and reports what it changed', () => {
    const result = normalizeLegalText(
      '  Điều 1. Phạm vi  \r\n\n   \nNội dung.\n',
    );

    expect(result.lines).toEqual(['Điều 1. Phạm vi', 'Nội dung.']);
    expect(result.text).toBe('Điều 1. Phạm vi\nNội dung.');
    expect(result.applied).toEqual({
      doubledApostropheQuotes: 0,
      nfcNormalized: 0,
      blankLinesDropped: 3,
      wrappedReferencesJoined: 0,
      congbaoRunningHeadersStripped: 0,
      hardWrapsReflowed: 0,
    });
  });

  it('normalizes NFD text to NFC (§16, 368/2025/NĐ-CP)', () => {
    const nfd = 'Điều 6. Quy định'.normalize('NFD');
    const result = normalizeLegalText(nfd);

    expect(result.text).toBe('Điều 6. Quy định');
    expect(result.applied.nfcNormalized).toBe(1);
  });

  it("corrects a doubled straight apostrophe ('') closing quote to \" (02/2002/QH11)", () => {
    const result = normalizeLegalText(`"Điều 45. Nội dung sửa đổi.''`);

    expect(result.text).toBe('"Điều 45. Nội dung sửa đổi."');
    expect(result.applied.doubledApostropheQuotes).toBe(1);
  });

  it('rejoins a wrapped cross-reference and counts it', () => {
    const result = normalizeLegalText(
      '1. Đối tượng quy định tại Điểm c\nĐiều 2 Nghị định này.',
    );

    expect(result.lines).toEqual([
      '1. Đối tượng quy định tại Điểm c Điều 2 Nghị định này.',
    ]);
    expect(result.applied.wrappedReferencesJoined).toBe(1);
  });

  it('is idempotent, so text normalized before storage can be normalized again by the parser', () => {
    const raw = [
      '  Căn cứ Luật số 45/2019/QH14;',
      '',
      `Điều 1. Sửa đổi ''khoản 2''`.normalize('NFD'),
      'theo quy định tại khoản 3',
      'Điều 3 Nghị định này hoặc',
      'Điều 2. Hiệu lực',
    ].join('\r\n');

    const once = normalizeLegalText(raw);
    const twice = normalizeLegalText(once.text);
    const pdfOnce = normalizeLegalText(raw, 'congbao-pdf');

    expect(twice.text).toBe(once.text);
    expect(normalizeLegalText(pdfOnce.text, 'congbao-pdf').text).toBe(
      pdfOnce.text,
    );
    expect(normalizeLegalText(pdfOnce.text).text).toBe(pdfOnce.text);
    expect(twice.applied).toEqual({
      doubledApostropheQuotes: 0,
      nfcNormalized: 0,
      blankLinesDropped: 0,
      wrappedReferencesJoined: 0,
      congbaoRunningHeadersStripped: 0,
      hardWrapsReflowed: 0,
    });
  });
});

describe('joinWrappedReferences — hard-wrapped PDF cross-references (§31)', () => {
  it.each([
    ['khoản 3', 'Điều 3 Nghị định này hoặc đã tổ chức kiểm điểm'],
    ['các Khoản 1, 2, 3 và 4', 'Điều 13 Nghị định này.'],
    ['quy định tại', 'Điều 29, công nhận việc nuôi con nuôi'],
    ['quy định tại các khoản 1, 2, 3 và 4', 'Điều 13; đối với thiết kế'],
    ['nêu tại mục 13, 14 và 19 của', 'Phụ lục 3 Nghị định này phải có văn bản'],
  ])('rejoins "%s" ‖ "%s"', (tail, wrapped) => {
    expect(joinWrappedReferences([`Nội dung ${tail}`, wrapped])).toEqual({
      lines: [`Nội dung ${tail} ${wrapped}`],
      count: 1,
    });
  });

  it.each([
    // A real heading keeps its separator, even after a dangling line.
    ['quy định tại', 'Điều 4. Mức đóng bảo hiểm y tế'],
    // Separator-less headings stay headings after a finished sentence.
    ['Nghị định này có hiệu lực thi hành.', 'Điều 1 Sửa đổi, bổ sung Luật'],
    ['QUYẾT NGHỊ:', 'Điều 1'],
    ['Chương I', 'Điều 1 Phạm vi điều chỉnh'],
  ])('leaves "%s" ‖ "%s" as two lines', (previous, line) => {
    expect(joinWrappedReferences([previous, line])).toEqual({
      lines: [previous, line],
      count: 0,
    });
  });
});

describe('stripCongbaoRunningHeaders (congbao-pdf profile)', () => {
  it.each([
    [
      '2011 spelling, header before the page number',
      'CÔNG BÁO/Số 171 + 172 ngày 05-4-2011 \t23',
    ],
    [
      '2011 spelling, page number first',
      '24 \tCÔNG BÁO/Số 171 + 172 ngày 05-4-2011',
    ],
    ['recto page', 'CÔNG BÁO/Số 631 + 632/Ngày 30-6-2014 \t3'],
    ['verso page', '4 \tCÔNG BÁO/Số 631 + 632/Ngày 30-6-2014'],
  ])('strips the header line (%s)', (_label, header) => {
    expect(
      stripCongbaoRunningHeaders(['Điều 1. Test', header, 'Điều 2. Test']),
    ).toEqual({ lines: ['Điều 1. Test', 'Điều 2. Test'], count: 1 });
  });

  it('keeps body text that merely mentions the gazette', () => {
    const line =
      'Nghị định này được đăng Công báo số 171 ngày 05-4-2011 theo quy định.';
    expect(stripCongbaoRunningHeaders([line])).toEqual({
      lines: [line],
      count: 0,
    });
  });

  it('only runs in the congbao-pdf profile', () => {
    const text = 'Điều 1. Test\nCÔNG BÁO/Số 631 + 632/Ngày 30-6-2014 \t3';
    expect(normalizeLegalText(text).lines).toHaveLength(2);
    expect(normalizeLegalText(text, 'congbao-pdf').lines).toEqual([
      'Điều 1. Test',
    ]);
  });
});

describe('reflowHardWrappedLines (congbao-pdf profile)', () => {
  const reflow = (lines: string[]) => reflowHardWrappedLines(lines).lines;

  it('rejoins printed line-wraps inside a Khoản, including ones that start with a proper noun', () => {
    expect(
      reflow([
        'Điều 1. Phạm vi điều chỉnh',
        '1. Nghị định này quy định chi tiết một số điều của',
        'Luật Bảo hiểm y tế ngày 14 tháng 11 năm 2008 đối với các',
        'đối tượng là quân nhân.',
        '2. Khoản tiếp theo.',
      ]),
    ).toEqual([
      'Điều 1. Phạm vi điều chỉnh',
      '1. Nghị định này quy định chi tiết một số điều của Luật Bảo hiểm y tế ngày 14 tháng 11 năm 2008 đối với các đối tượng là quân nhân.',
      '2. Khoản tiếp theo.',
    ]);
  });

  it('never joins across a unit start (Khoản, Điểm, bullet, quote, Điều)', () => {
    const lines = [
      'Điều 2. Sửa đổi',
      '1. Khoản mở đầu như sau',
      'a) Điểm một không có dấu chấm',
      '- Gạch đầu dòng',
      '"3. Khoản được sửa đổi',
      'Điều 3. Hiệu lực',
    ];
    expect(reflow(lines)).toEqual(lines);
  });

  it('keeps a Điều heading off its body, but rejoins a wrapped heading', () => {
    expect(
      reflow([
        'Điều 25. Điều khoản áp dụng',
        'Việc quản lý thực hiện theo quy định.',
        'Điều 4. Các trường hợp loại trừ kỷ luật; miễn kỷ',
        'luật đối với cán bộ',
        'Nội dung.',
      ]),
    ).toEqual([
      'Điều 25. Điều khoản áp dụng',
      'Việc quản lý thực hiện theo quy định.',
      'Điều 4. Các trường hợp loại trừ kỷ luật; miễn kỷ luật đối với cán bộ',
      'Nội dung.',
    ]);
  });

  it('leaves the letterhead before the body, upper-case lines, and the signature block alone', () => {
    const lines = [
      'CHÍNH PHỦ',
      'Độc lập - Tự do - Hạnh phúc',
      'Hà Nội, ngày 01 tháng 9 năm 2015',
      'Căn cứ Luật Tổ chức Chính phủ;',
      'Chương I',
      'PHẠM VI ĐIỀU CHỈNH, ĐỐI TƯỢNG,',
      'LỘ TRÌNH THỰC HIỆN',
      'Điều 1. Hiệu lực',
      'Nghị định này có hiệu lực./.',
      'TM. CHÍNH PHỦ',
      'THỦ TƯỚNG',
      'Nguyễn Tấn Dũng',
    ];
    expect(reflow(lines)).toEqual(lines);
  });

  it('stops at the first Phụ lục — annex forms and tables keep their lines', () => {
    const lines = [
      'Điều 1. Nội dung',
      'Phụ lục I',
      'Họ và tên người đề nghị',
      'Địa chỉ liên hệ',
    ];
    expect(reflow(lines)).toEqual(lines);
  });

  it('does not join tabbed lines (justified text or columns), page numbers, or rule lines', () => {
    const lines = [
      'Điều 1. Nội dung',
      '2. Bãi bỏ các quy định tại Nghị định',
      'năm 2023 sửa đổi, bổ sung \tmột \tsố điều \tcủa \tNghị định',
      'trang',
      '15',
      'tiếp',
      '__________',
    ];
    expect(reflow(lines)).toEqual(lines);
  });

  it('does not treat a wrapped year or amount as a Khoản start', () => {
    expect(
      reflow([
        'Điều 1. Nội dung',
        '1. Khoản được tiếp tục thực hiện đến hết năm',
        '2025. Trường hợp khác thực hiện theo quy định.',
      ]),
    ).toEqual([
      'Điều 1. Nội dung',
      '1. Khoản được tiếp tục thực hiện đến hết năm 2025. Trường hợp khác thực hiện theo quy định.',
    ]);
  });
});
