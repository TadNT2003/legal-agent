import type OpenAI from 'openai';
import { BifrostReferenceExtractorService } from './bifrost-reference-extractor.service';
import type { ExtractedReferenceCandidate } from './llm-reference-extractor';

const MOCK_CONFIG = {
  llmBaseUrl: 'http://bifrost.local',
  llmApiKey: 'test-key',
  llmModel: 'test-model',
  chunkChars: 12000,
  maxRetries: 3,
  minConfidence: 0,
};

interface MockChatCompletion {
  choices: [{ message: { content: string } }];
}

interface CreateCallArgs {
  model: string;
  messages: Array<{ role: string; content: string }>;
  reasoning_effort: string;
}

// jest.fn's installed @types/jest signature is the 3-param
// `fn<T, Y extends any[], C>()` form (T = resolved value, Y = args tuple),
// not a single function-type parameter — passing a function type as `T`
// (as e.g. agent-bot/src/agent/agentService.spec.ts does, under a laxer
// eslint config that doesn't flag it) silently degrades to `Mock<any, any,
// any>` here and trips this project's @typescript-eslint/no-unsafe-* rules.
type CreateMock = jest.Mock<Promise<MockChatCompletion>, [CreateCallArgs]>;

function chatCompletion(content: string): MockChatCompletion {
  return { choices: [{ message: { content } }] };
}

function buildMockClient(create: CreateMock): OpenAI {
  return { chat: { completions: { create } } } as unknown as OpenAI;
}

function buildCreateMock(): CreateMock {
  return jest.fn<Promise<MockChatCompletion>, [CreateCallArgs]>();
}

const SAMPLE_CANDIDATE: ExtractedReferenceCandidate = {
  rawText: 'Căn cứ Luật số 45/2019/QH14',
  sourceLocator: null,
  targetCitation: '45/2019/QH14',
  targetTitle: null,
  targetNodeLocator: null,
  referenceType: 'cites',
  changeType: null,
  confidence: 0.9,
};

describe('BifrostReferenceExtractorService', () => {
  it('sends one chat completion with reasoning_effort forced to "none" and returns the parsed candidates', async () => {
    const create = buildCreateMock();
    create.mockResolvedValueOnce(
      chatCompletion(JSON.stringify([SAMPLE_CANDIDATE])),
    );
    const service = new BifrostReferenceExtractorService(
      buildMockClient(create),
      MOCK_CONFIG,
    );

    const result = await service.extractCandidates(
      '[ĐIỀU 1]\nNội dung',
      'dieu',
    );

    expect(result).toEqual([SAMPLE_CANDIDATE]);
    expect(create).toHaveBeenCalledTimes(1);
    const callArgs = create.mock.calls[0][0];
    expect(callArgs.model).toBe('test-model');
    expect(callArgs.reasoning_effort).toBe('none');
    expect(callArgs.messages).toHaveLength(1);
    expect(callArgs.messages[0].content).toContain('[ĐIỀU 1]\nNội dung');
  });

  it('drops a malformed candidate without retrying, returning the valid ones from the same response', async () => {
    const create = buildCreateMock();
    const noType: Partial<ExtractedReferenceCandidate> = {
      ...SAMPLE_CANDIDATE,
    };
    delete noType.referenceType;
    create.mockResolvedValueOnce(
      chatCompletion(JSON.stringify([noType, SAMPLE_CANDIDATE])),
    );
    const service = new BifrostReferenceExtractorService(
      buildMockClient(create),
      MOCK_CONFIG,
    );

    const result = await service.extractCandidates('[ĐIỀU 1]', 'dieu');

    expect(result).toEqual([SAMPLE_CANDIDATE]);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('builds the can_cu-branch prompt (no Khoản/Điểm label description) when unitType is can_cu', async () => {
    const create = buildCreateMock();
    create.mockResolvedValueOnce(chatCompletion('[]'));
    const service = new BifrostReferenceExtractorService(
      buildMockClient(create),
      MOCK_CONFIG,
    );

    await service.extractCandidates('Căn cứ Luật X;', 'can_cu');

    const prompt = create.mock.calls[0][0].messages[0].content;
    expect(prompt).toContain('Căn cứ ban hành');
    expect(prompt).not.toContain('[KHOẢN <số>]');
  });

  it('retries on a parse error, appending the format-reminder suffix on the retry prompt, and succeeds once the model corrects itself', async () => {
    const create = buildCreateMock();
    create
      .mockResolvedValueOnce(chatCompletion('not json'))
      .mockResolvedValueOnce(
        chatCompletion(JSON.stringify([SAMPLE_CANDIDATE])),
      );
    const service = new BifrostReferenceExtractorService(
      buildMockClient(create),
      MOCK_CONFIG,
    );

    const result = await service.extractCandidates('[ĐIỀU 1]', 'dieu');

    expect(result).toEqual([SAMPLE_CANDIDATE]);
    expect(create).toHaveBeenCalledTimes(2);
    const retryPrompt = create.mock.calls[1][0].messages[0].content;
    expect(retryPrompt).toContain('LẦN TRƯỚC BẠN TRẢ VỀ SAI ĐỊNH DẠNG');
    const firstPrompt = create.mock.calls[0][0].messages[0].content;
    expect(firstPrompt).not.toContain('LẦN TRƯỚC BẠN TRẢ VỀ SAI ĐỊNH DẠNG');
  });

  it('retries on a network/API error without appending the format-reminder suffix', async () => {
    const create = buildCreateMock();
    create
      .mockRejectedValueOnce(new Error('connection reset'))
      .mockResolvedValueOnce(
        chatCompletion(JSON.stringify([SAMPLE_CANDIDATE])),
      );
    const service = new BifrostReferenceExtractorService(
      buildMockClient(create),
      MOCK_CONFIG,
    );

    const result = await service.extractCandidates('[ĐIỀU 1]', 'dieu');

    expect(result).toEqual([SAMPLE_CANDIDATE]);
    const retryPrompt = create.mock.calls[1][0].messages[0].content;
    expect(retryPrompt).not.toContain('LẦN TRƯỚC BẠN TRẢ VỀ SAI ĐỊNH DẠNG');
  });

  it('throws the last error after exhausting all retries', async () => {
    const create = buildCreateMock();
    create.mockRejectedValue(new Error('always fails'));
    const service = new BifrostReferenceExtractorService(
      buildMockClient(create),
      { ...MOCK_CONFIG, maxRetries: 2 },
    );

    await expect(service.extractCandidates('[ĐIỀU 1]', 'dieu')).rejects.toThrow(
      'always fails',
    );
    expect(create).toHaveBeenCalledTimes(2);
  });
});
