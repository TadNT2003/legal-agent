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
import { StageBHandoffQueueService } from './stage-b-handoff-queue.service';

const MOCK_JOB_QUEUE_CONFIG = {
  redis: { host: 'localhost', port: 6379, password: undefined },
  queueName: 'law-index-crawl',
};

const MOCK_STAGE_B_CONFIG = {
  baseUrl: 'http://stage-b.local',
  timeoutMs: 600000,
  pollIntervalMs: 5000,
  tempDir: '/tmp/unused',
  queueName: 'stage-b-handoff',
  workerConcurrency: 2,
};

describe('StageBHandoffQueueService', () => {
  let service: StageBHandoffQueueService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new StageBHandoffQueueService(
      MOCK_JOB_QUEUE_CONFIG,
      MOCK_STAGE_B_CONFIG,
    );
  });

  it('constructs a Queue and QueueEvents against the configured queue name and redis connection', () => {
    expect(Queue).toHaveBeenCalledWith('stage-b-handoff', {
      connection: MOCK_JOB_QUEUE_CONFIG.redis,
    });
    expect(QueueEvents).toHaveBeenCalledWith('stage-b-handoff', {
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
      MOCK_STAGE_B_CONFIG.timeoutMs,
    );
    expect(result).toEqual(extractedResult);
  });

  it('propagates a rejection when the job ultimately fails after retries', async () => {
    const waitUntilFinished = jest
      .fn()
      .mockRejectedValue(new Error('Stage B unreachable'));
    mockAdd.mockResolvedValue({ id: 'job-2', waitUntilFinished });

    await expect(
      service.extractText({
        citation: '01/2025/QH15',
        title: 'Luật Test',
        sourceUrl: 'https://vbpl.vn/doc/1',
        localFilePaths: [],
      }),
    ).rejects.toThrow('Stage B unreachable');
  });

  it('closes both the queue and queue events on module destroy', async () => {
    await service.onModuleDestroy();
    expect(mockQueueEventsClose).toHaveBeenCalled();
    expect(mockQueueClose).toHaveBeenCalled();
  });
});
