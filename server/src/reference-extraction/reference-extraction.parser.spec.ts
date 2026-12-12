import {
  LlmResponseParseError,
  dedupeCandidates,
  parseLlmResponse,
} from './reference-extraction.parser';
import type { ExtractedReferenceCandidate } from './llm-reference-extractor';

function candidate(
  partial: Partial<ExtractedReferenceCandidate> = {},
): ExtractedReferenceCandidate {
  return {
    rawText: 'Căn cứ Luật số 45/2019/QH14',
    sourceLocator: null,
    targetCitation: '45/2019/QH14',
    targetTitle: null,
    targetNodeLocator: null,
    referenceType: 'cites',
    changeType: null,
    confidence: 0.9,
    ...partial,
  };
}

describe('parseLlmResponse', () => {
  it('parses a plain JSON array response', () => {
    const raw = JSON.stringify([candidate()]);
    expect(parseLlmResponse(raw).candidates).toEqual([candidate()]);
  });

  it('strips a ```json code fence despite the prompt asking the model not to use one', () => {
    const raw = '```json\n' + JSON.stringify([candidate()]) + '\n```';
    expect(parseLlmResponse(raw).candidates).toEqual([candidate()]);
  });

  it('strips a bare ``` code fence with no language tag', () => {
    const raw = '```\n' + JSON.stringify([candidate()]) + '\n```';
    expect(parseLlmResponse(raw).candidates).toEqual([candidate()]);
  });

  it('parses an empty array (no references found)', () => {
    expect(parseLlmResponse('[]')).toEqual({ candidates: [], rejected: [] });
  });

  it('throws LlmResponseParseError on invalid JSON', () => {
    expect(() => parseLlmResponse('not json at all')).toThrow(
      LlmResponseParseError,
    );
  });

  it('throws LlmResponseParseError when the parsed JSON is not an array (e.g. a bare object)', () => {
    expect(() => parseLlmResponse(JSON.stringify(candidate()))).toThrow(
      LlmResponseParseError,
    );
  });

  it('salvages the array when text follows the closing code fence', () => {
    const raw =
      '```json\n' +
      JSON.stringify([candidate()]) +
      '\n```\nGhi chú: đã trích xuất 1 tham chiếu.';
    expect(parseLlmResponse(raw).candidates).toEqual([candidate()]);
  });

  it('salvages the array from an unclosed code fence', () => {
    const raw = '```json\n' + JSON.stringify([candidate()], null, 2);
    expect(parseLlmResponse(raw).candidates).toEqual([candidate()]);
  });

  it('salvages the array when a stray closing fence follows it', () => {
    const raw = JSON.stringify([candidate()], null, 2) + '\n```';
    expect(parseLlmResponse(raw).candidates).toEqual([candidate()]);
  });

  it('concatenates a second top-level array the model appended on later lines', () => {
    const a = candidate();
    const b = candidate({
      rawText: 'Nghị định số 15/2020/NĐ-CP',
      targetCitation: '15/2020/NĐ-CP',
    });
    const raw =
      JSON.stringify([a], null, 2) + '\n' + JSON.stringify([b], null, 2);
    expect(parseLlmResponse(raw).candidates).toEqual([a, b]);
  });

  it('is not thrown off by brackets inside quoted rawText while salvaging', () => {
    const c = candidate({ rawText: 'theo khoản 2] và [điểm a' });
    const raw = 'Kết quả:\n' + JSON.stringify([c]) + '\nHết.';
    expect(parseLlmResponse(raw).candidates).toEqual([c]);
  });

  it('skips bracketed prose that is not JSON while salvaging', () => {
    const raw = '[Lưu ý] kết quả bên dưới\n' + JSON.stringify([candidate()]);
    expect(parseLlmResponse(raw).candidates).toEqual([candidate()]);
  });
});

describe('parseLlmResponse — per-candidate validation', () => {
  function parseOne(item: unknown) {
    return parseLlmResponse(JSON.stringify([item]));
  }

  it('rejects a candidate with no referenceType instead of letting the NOT NULL insert fail', () => {
    const rest: Partial<ExtractedReferenceCandidate> = candidate();
    delete rest.referenceType;
    const result = parseOne(rest);
    expect(result.candidates).toEqual([]);
    expect(result.rejected).toEqual([
      { reason: 'invalid referenceType null', value: rest },
    ]);
  });

  it('rejects an unknown referenceType, including defines_term (never produced by this extractor)', () => {
    expect(
      parseOne({ ...candidate(), referenceType: 'references' }).rejected,
    ).toHaveLength(1);
    expect(
      parseOne({ ...candidate(), referenceType: 'defines_term' }).rejected,
    ).toHaveLength(1);
  });

  it('rejects a blank rawText', () => {
    expect(parseOne(candidate({ rawText: '  ' })).rejected[0].reason).toBe(
      'missing rawText',
    );
  });

  it('rejects an unknown changeType', () => {
    const result = parseOne({
      ...candidate(),
      referenceType: 'amends',
      changeType: 'add',
    });
    expect(result.rejected[0].reason).toBe('invalid changeType "add"');
  });

  it('rejects a non-object item but keeps the valid ones next to it', () => {
    const result = parseLlmResponse(JSON.stringify(['oops', candidate()]));
    expect(result.candidates).toEqual([candidate()]);
    expect(result.rejected).toEqual([
      { reason: 'not a JSON object', value: 'oops' },
    ]);
  });

  it('normalizes missing or wrongly-typed optional fields to null', () => {
    const result = parseOne({
      rawText: 'Căn cứ Luật số 45/2019/QH14',
      referenceType: 'has_basis',
      targetCitation: '',
      targetTitle: 42,
      sourceLocator: 'khoản 1',
      confidence: 'cao',
    });
    expect(result.candidates).toEqual([
      {
        rawText: 'Căn cứ Luật số 45/2019/QH14',
        sourceLocator: null,
        targetCitation: null,
        targetTitle: null,
        targetNodeLocator: null,
        referenceType: 'has_basis',
        changeType: null,
        confidence: null,
      },
    ]);
  });

  it('coerces numeric locator ordinals to strings so the node-path sanitizer never sees a number', () => {
    const [parsed] = parseOne({
      ...candidate(),
      sourceLocator: { khoan: 2, diem: 'a' },
      targetNodeLocator: { dieu: 5, khoan: '3', diem: null },
    }).candidates;
    expect(parsed.sourceLocator).toEqual({ khoan: '2', diem: 'a' });
    expect(parsed.targetNodeLocator).toEqual({
      dieu: '5',
      khoan: '3',
      diem: null,
    });
  });

  it('drops locators that carry no usable ordinal', () => {
    const [parsed] = parseOne({
      ...candidate(),
      sourceLocator: { khoan: null, diem: 'b' },
      targetNodeLocator: { dieu: '', khoan: 1.5, diem: {} },
    }).candidates;
    expect(parsed.sourceLocator).toBeNull();
    expect(parsed.targetNodeLocator).toBeNull();
  });
});

describe('dedupeCandidates', () => {
  it('drops an exact duplicate (same rawText/sourceLocator/target/type)', () => {
    const c = candidate();
    expect(dedupeCandidates([c, { ...c }])).toEqual([c]);
  });

  it('keeps two candidates whose sourceLocator differs even if everything else matches', () => {
    const a = candidate({ sourceLocator: { khoan: '1', diem: null } });
    const b = candidate({ sourceLocator: { khoan: '2', diem: null } });
    expect(dedupeCandidates([a, b])).toEqual([a, b]);
  });

  it('keeps two candidates whose referenceType differs even if everything else matches', () => {
    const a = candidate({ referenceType: 'cites' });
    const b = candidate({ referenceType: 'amends', changeType: 'replace' });
    expect(dedupeCandidates([a, b])).toEqual([a, b]);
  });

  it('preserves order and returns an empty array for empty input', () => {
    expect(dedupeCandidates([])).toEqual([]);
  });
});
