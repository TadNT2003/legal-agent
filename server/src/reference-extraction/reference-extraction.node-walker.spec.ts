import {
  NodeWalkerInputRow,
  walkDocumentNodes,
} from './reference-extraction.node-walker';

function row(
  partial: Partial<NodeWalkerInputRow> & { id: string; nodeType: string },
): NodeWalkerInputRow {
  return {
    parentId: null,
    ordinal: '1',
    heading: null,
    textContent: null,
    ...partial,
  };
}

describe('walkDocumentNodes', () => {
  it('skips phan/chuong/muc/tieu_muc/phu_luc entirely — no unit produced for any of them', () => {
    const rows: NodeWalkerInputRow[] = [
      row({ id: 'phan-1', nodeType: 'phan' }),
      row({ id: 'chuong-1', nodeType: 'chuong' }),
      row({ id: 'muc-1', nodeType: 'muc' }),
      row({ id: 'tieu_muc-1', nodeType: 'tieu_muc' }),
      row({
        id: 'phu_luc-1',
        nodeType: 'phu_luc',
        textContent: 'Phụ lục nội dung',
      }),
      row({
        id: 'dieu-1',
        nodeType: 'dieu',
        ordinal: '1',
        textContent: 'Nội dung điều 1',
      }),
    ];

    const units = walkDocumentNodes(rows);

    expect(units).toHaveLength(1);
    expect(units[0].nodeId).toBe('dieu-1');
  });

  it('produces one unit per can_cu node, using its own text_content verbatim, and resolveSourceNodeId always returns the can_cu node itself', () => {
    const rows: NodeWalkerInputRow[] = [
      row({
        id: 'cancu-1',
        nodeType: 'can_cu',
        ordinal: '0',
        textContent: 'Căn cứ Luật Ban hành văn bản quy phạm pháp luật;',
      }),
    ];

    const [unit] = walkDocumentNodes(rows);

    expect(unit.nodeType).toBe('can_cu');
    expect(unit.labeledText).toBe(
      'Căn cứ Luật Ban hành văn bản quy phạm pháp luật;',
    );
    expect(unit.resolveSourceNodeId(null)).toBe('cancu-1');
    expect(unit.resolveSourceNodeId({ khoan: '1', diem: null })).toBe(
      'cancu-1',
    );
  });

  it('rolls up a bare Điều (no Khoản/Điểm children) into a single labeled block', () => {
    const rows: NodeWalkerInputRow[] = [
      row({
        id: 'dieu-1',
        nodeType: 'dieu',
        ordinal: '1',
        heading: 'Phạm vi điều chỉnh',
        textContent: 'Thông tư này quy định về ...',
      }),
    ];

    const [unit] = walkDocumentNodes(rows);

    expect(unit.labeledText).toBe(
      '[ĐIỀU 1] Phạm vi điều chỉnh\nThông tư này quy định về ...',
    );
  });

  it("rolls up an Điều with nested Khoản/Điểm into one labeled block, matching §2's example format exactly, and builds the {khoan, diem} -> nodeId lookup table", () => {
    const rows: NodeWalkerInputRow[] = [
      row({
        id: 'dieu-5',
        nodeType: 'dieu',
        ordinal: '5',
        heading: 'Điều kiện',
        textContent: 'Người xin cấp phép phải đáp ứng các điều kiện sau đây:',
      }),
      row({
        id: 'khoan-5-1',
        nodeType: 'khoan',
        ordinal: '1',
        parentId: 'dieu-5',
        textContent: 'Có quốc tịch Việt Nam;',
      }),
      row({
        id: 'khoan-5-2',
        nodeType: 'khoan',
        ordinal: '2',
        parentId: 'dieu-5',
        textContent: 'Sửa đổi khoản 3 Điều 10 của Luật Đất đai như sau: ...',
      }),
      row({
        id: 'khoan-5-3',
        nodeType: 'khoan',
        ordinal: '3',
        parentId: 'dieu-5',
        textContent: null,
      }),
      row({
        id: 'diem-5-3-a',
        nodeType: 'diem',
        ordinal: 'a',
        parentId: 'khoan-5-3',
        textContent: 'Nội dung điểm a.',
      }),
      row({
        id: 'diem-5-3-b',
        nodeType: 'diem',
        ordinal: 'b',
        parentId: 'khoan-5-3',
        textContent: 'Nội dung điểm b.',
      }),
    ];

    const [unit] = walkDocumentNodes(rows);

    expect(unit.labeledText).toBe(
      [
        '[ĐIỀU 5] Điều kiện',
        'Người xin cấp phép phải đáp ứng các điều kiện sau đây:',
        '',
        '[KHOẢN 1]',
        'Có quốc tịch Việt Nam;',
        '',
        '[KHOẢN 2]',
        'Sửa đổi khoản 3 Điều 10 của Luật Đất đai như sau: ...',
        '',
        '[KHOẢN 3]',
        '[ĐIỂM a]',
        'Nội dung điểm a.',
        '[ĐIỂM b]',
        'Nội dung điểm b.',
      ].join('\n'),
    );

    // Lookup table, exercised via resolveSourceNodeId — §3.
    expect(unit.resolveSourceNodeId(null)).toBe('dieu-5');
    expect(unit.resolveSourceNodeId({ khoan: '1', diem: null })).toBe(
      'khoan-5-1',
    );
    expect(unit.resolveSourceNodeId({ khoan: '3', diem: 'a' })).toBe(
      'diem-5-3-a',
    );
    expect(unit.resolveSourceNodeId({ khoan: '3', diem: 'b' })).toBe(
      'diem-5-3-b',
    );
  });

  it("falls back to the parent Điều's own nodeId when sourceLocator names a Khoản/Điểm that does not actually exist under it (LLM hallucination, §3) — does not throw, does not return null", () => {
    const rows: NodeWalkerInputRow[] = [
      row({ id: 'dieu-1', nodeType: 'dieu', ordinal: '1' }),
      row({
        id: 'khoan-1-1',
        nodeType: 'khoan',
        ordinal: '1',
        parentId: 'dieu-1',
      }),
      row({
        id: 'khoan-1-2',
        nodeType: 'khoan',
        ordinal: '2',
        parentId: 'dieu-1',
      }),
    ];

    const [unit] = walkDocumentNodes(rows);

    // Điều 1 only has Khoản 1/2 — Khoản 5 doesn't exist.
    expect(unit.resolveSourceNodeId({ khoan: '5', diem: null })).toBe('dieu-1');
    // A real Khoản but a non-existent Điểm under it falls back the same way.
    expect(unit.resolveSourceNodeId({ khoan: '1', diem: 'z' })).toBe('dieu-1');
  });

  it('produces one unit per Điều anywhere in the tree, regardless of nesting depth under Phần/Chương', () => {
    const rows: NodeWalkerInputRow[] = [
      row({ id: 'phan-1', nodeType: 'phan', ordinal: '1' }),
      row({
        id: 'chuong-1',
        nodeType: 'chuong',
        ordinal: '1',
        parentId: 'phan-1',
      }),
      row({
        id: 'dieu-1',
        nodeType: 'dieu',
        ordinal: '1',
        parentId: 'chuong-1',
        textContent: 'Nội dung điều 1',
      }),
      row({
        id: 'dieu-2',
        nodeType: 'dieu',
        ordinal: '2',
        parentId: 'chuong-1',
        textContent: 'Nội dung điều 2',
      }),
    ];

    const units = walkDocumentNodes(rows);

    expect(units.map((u) => u.nodeId)).toEqual(['dieu-1', 'dieu-2']);
  });

  it('hard-truncates a labeled block at maxBlockChars instead of chunking (§2\'s "bỏ hẳn cơ chế chunk-fallback" decision)', () => {
    const rows: NodeWalkerInputRow[] = [
      row({
        id: 'dieu-1',
        nodeType: 'dieu',
        ordinal: '1',
        textContent: 'x'.repeat(100),
      }),
    ];

    const [unit] = walkDocumentNodes(rows, { maxBlockChars: 20 });

    expect(unit.labeledText).toHaveLength(20);
  });

  it('does not truncate when the block is within maxBlockChars, and does not truncate at all when the option is omitted', () => {
    const rows: NodeWalkerInputRow[] = [
      row({
        id: 'dieu-1',
        nodeType: 'dieu',
        ordinal: '1',
        textContent: 'short',
      }),
    ];

    expect(walkDocumentNodes(rows, { maxBlockChars: 20 })[0].labeledText).toBe(
      '[ĐIỀU 1]\nshort',
    );
    expect(walkDocumentNodes(rows)[0].labeledText).toBe('[ĐIỀU 1]\nshort');
  });
});
