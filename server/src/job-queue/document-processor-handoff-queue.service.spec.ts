const mockAdd = jest.fn();
const mockGetJob = jest.fn();
const mockQueueClose = jest.fn().mockResolvedValue(undefined);
const mockQueueEventsClose = jest.fn().mockResolvedValue(undefined);

jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation(() => ({
    add: mockAdd,
    getJob: mockGetJob,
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

  it('takes the result from the job state when the QueueEvents completion never arrives', async () => {
    service.statePollMs = 5;
    const extractedResult = { fullText: 'Điều 1. ...', status: 'ok' };
    const waitUntilFinished = jest.fn(() => new Promise(() => undefined));
    mockAdd.mockResolvedValue({ id: 'job-3', waitUntilFinished });
    mockGetJob.mockResolvedValue({
      getState: jest.fn().mockResolvedValue('completed'),
      returnvalue: extractedResult,
    });

    const result = await service.extractText({
      citation: '69/2018/QH14',
      title: 'Nghị quyết Test',
      sourceUrl: 'https://vanban.chinhphu.vn/doc/1',
      localFilePaths: ['/tmp/a.pdf'],
    });

    expect(result).toEqual(extractedResult);
    expect(mockGetJob).toHaveBeenCalledWith('job-3');
  });

  it('keeps polling while the job is still active, and rejects once it is failed', async () => {
    service.statePollMs = 5;
    const waitUntilFinished = jest.fn(() => new Promise(() => undefined));
    mockAdd.mockResolvedValue({ id: 'job-4', waitUntilFinished });
    const getState = jest
      .fn()
      .mockResolvedValueOnce('active')
      .mockResolvedValueOnce('delayed')
      .mockResolvedValue('failed');
    mockGetJob.mockResolvedValue({ getState, failedReason: 'VLM timeout' });

    await expect(
      service.extractText({
        citation: '01/2025/QH15',
        title: 'Luật Test',
        sourceUrl: 'https://vbpl.vn/doc/1',
        localFilePaths: [],
      }),
    ).rejects.toThrow('VLM timeout');
    expect(getState).toHaveBeenCalledTimes(3);
  });

  it('closes both the queue and queue events on module destroy', async () => {
    await service.onModuleDestroy();
    expect(mockQueueEventsClose).toHaveBeenCalled();
    expect(mockQueueClose).toHaveBeenCalled();
  });
});
