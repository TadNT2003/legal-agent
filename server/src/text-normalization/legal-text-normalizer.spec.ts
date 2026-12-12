import {
  joinWrappedReferences,
  normalizeLegalText,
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

    expect(twice.text).toBe(once.text);
    expect(twice.applied).toEqual({
      doubledApostropheQuotes: 0,
      nfcNormalized: 0,
      blankLinesDropped: 0,
      wrappedReferencesJoined: 0,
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
