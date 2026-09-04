const mockAdd = jest.fn();
const mockQueueClose = jest.fn().mockResolvedValue(undefined);
const mockQueueEventsClose = jest.fn().mockResolvedValue(undefined);

jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation(() => ({
    add: mockAdd,
    close: mockQueueClose,
  })),
  QueueEvents: jest.fn().mockImplementation(() => ({
    close: mockQueueEventsClose,
  })),
}));

import { Queue, QueueEvents } from 'bullmq';
import { DocumentProcessorHandoffQueueService } from './document-processor-handoff-queue.service';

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
  workerConcurrency: 2,
};

describe('DocumentProcessorHandoffQueueService', () => {
  let service: DocumentProcessorHandoffQueueService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new DocumentProcessorHandoffQueueService(
      MOCK_JOB_QUEUE_CONFIG,
      MOCK_DOCUMENT_PROCESSOR_CONFIG,
    );
  });

  it('constructs a Queue and QueueEvents against the configured queue name and redis connection', () => {
    expect(Queue).toHaveBeenCalledWith('document-processor-handoff', {
      connection: MOCK_JOB_QUEUE_CONFIG.redis,
    });
    expect(QueueEvents).toHaveBeenCalledWith('document-processor-handoff', {
      connection: MOCK_JOB_QUEUE_CONFIG.redis,
    });
  });

  it('submits an "extract" job with retry/backoff and awaits its terminal result', async () => {
    const input = {
      citation: '01/2025/QH15',
      title: 'Luật Test',
      sourceUrl: 'https://vbpl.vn/doc/1',
      localFilePaths: ['/tmp/a.pdf'],
    };
    const extractedResult = {
      fullText: 'Điều 1. ...',
      extractionMethod: 'docling-vlm',
      status: 'ok',
      reason: null,
      pageProvenance: [],
    };
    const waitUntilFinished = jest.fn().mockResolvedValue(extractedResult);
    mockAdd.mockResolvedValue({ id: 'job-1', waitUntilFinished });

    const result = await service.extractText(input);

    expect(mockAdd).toHaveBeenCalledWith(
      'extract',
      input,
      expect.objectContaining({
        attempts: 3,
        backoff: { type: 'exponential', delay: 10000 },
      }),
    );
    expect(waitUntilFinished).toHaveBeenCalledWith(
      expect.anything(),
      MOCK_DOCUMENT_PROCESSOR_CONFIG.timeoutMs,
    );
    expect(result).toEqual(extractedResult);
  });

  it('propagates a rejection when the job ultimately fails after retries', async () => {
    const waitUntilFinished = jest
      .fn()
      .mockRejectedValue(new Error('document-processor unreachable'));
    mockAdd.mockResolvedValue({ id: 'job-2', waitUntilFinished });

    await expect(
      service.extractText({
        citation: '01/2025/QH15',
        title: 'Luật Test',
        sourceUrl: 'https://vbpl.vn/doc/1',
        localFilePaths: [],
      }),
    ).rejects.toThrow('document-processor unreachable');
  });

  it('closes both the queue and queue events on module destroy', async () => {
    await service.onModuleDestroy();
    expect(mockQueueEventsClose).toHaveBeenCalled();
    expect(mockQueueClose).toHaveBeenCalled();
  });
});
