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
    expect(parseLlmResponse(raw)).toEqual([candidate()]);
  });

  it('strips a ```json code fence despite the prompt asking the model not to use one', () => {
    const raw = '```json\n' + JSON.stringify([candidate()]) + '\n```';
    expect(parseLlmResponse(raw)).toEqual([candidate()]);
  });

  it('strips a bare ``` code fence with no language tag', () => {
    const raw = '```\n' + JSON.stringify([candidate()]) + '\n```';
    expect(parseLlmResponse(raw)).toEqual([candidate()]);
  });

  it('parses an empty array (no references found)', () => {
    expect(parseLlmResponse('[]')).toEqual([]);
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
