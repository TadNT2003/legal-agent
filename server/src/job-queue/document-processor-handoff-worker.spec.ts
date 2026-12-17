const mockOn = jest.fn();
const mockClose = jest.fn().mockResolvedValue(undefined);
let capturedProcessor: ((job: any) => Promise<any>) | null = null;

jest.mock('bullmq', () => ({
  Worker: jest.fn().mockImplementation((_name: string, processor: any) => {
    capturedProcessor = processor;
    return { on: mockOn, close: mockClose };
  }),
}));

import { Worker } from 'bullmq';
import { DocumentProcessorHandoffWorkerService } from './document-processor-handoff-worker';

const MOCK_JOB_QUEUE_CONFIG = {
  redis: { host: 'localhost', port: 6379, password: undefined },
  queueName: 'law-index-crawl',
};

const MOCK_DOCUMENT_PROCESSOR_CONFIG = {
  baseUrl: 'http://document-processor.local',
  timeoutMs: 600000,
  pollIntervalMs: 5000,
  tempDir: '/tmp/unused',
  queueName: 'document-processor-handoff',
  workerConcurrency: 3,
};

function makeJobMock(data: unknown) {
  return { id: 'job-1', data };
}

describe('DocumentProcessorHandoffWorkerService', () => {
  let mockRawExtractor: { extractText: jest.Mock };
  let worker: DocumentProcessorHandoffWorkerService;

  beforeEach(() => {
    jest.clearAllMocks();
    capturedProcessor = null;
    mockRawExtractor = { extractText: jest.fn() };
    worker = new DocumentProcessorHandoffWorkerService(
      MOCK_JOB_QUEUE_CONFIG,
      MOCK_DOCUMENT_PROCESSOR_CONFIG,
      mockRawExtractor as any,
    );
    worker.onModuleInit();
  });

  it('constructs the BullMQ Worker against the document-processor queue name with the configured concurrency', () => {
    expect(Worker).toHaveBeenCalledWith(
      'document-processor-handoff',
      expect.any(Function),
      expect.objectContaining({
        connection: MOCK_JOB_QUEUE_CONFIG.redis,
        concurrency: 3,
      }),
    );
  });

  it('dispatches a job straight to the raw extractor, not the queued token', async () => {
    const extracted = {
      fullText: 'Điều 1. ...',
      extractionMethod: 'docling-vlm',
      status: 'ok',
      reason: null,
      pageProvenance: [],
    };
    mockRawExtractor.extractText.mockResolvedValue(extracted);
    const input = {
      citation: '01/2025/QH15',
      title: 'Luật Test',
      sourceUrl: 'https://vbpl.vn/doc/1',
      localFilePaths: ['/tmp/a.pdf'],
    };
    const job = makeJobMock(input);

    const result = await capturedProcessor!(job);

    expect(mockRawExtractor.extractText).toHaveBeenCalledWith(input);
    expect(result).toEqual(extracted);
  });

  it('closes the worker on module destroy', async () => {
    await worker.onModuleDestroy();
    expect(mockClose).toHaveBeenCalled();
  });
});
