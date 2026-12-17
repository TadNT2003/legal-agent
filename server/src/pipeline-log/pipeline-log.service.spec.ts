import { join } from 'path';
import { PipelineLogService } from './pipeline-log.service';
import type { PipelineLogEvent } from './pipeline-event.interface';

const MOCK_CONFIG = {
  dir: '/tmp/legal-agent-test-log',
  fileNamePrefix: 'stage-a-events',
};

jest.mock('fs/promises', () => ({
  mkdir: jest.fn().mockResolvedValue(undefined),
  appendFile: jest.fn().mockResolvedValue(undefined),
}));

import * as fs from 'fs/promises';

const mockedFs = fs as jest.Mocked<typeof fs>;

const makeEvent = (
  overrides?: Partial<Omit<PipelineLogEvent, 'timestamp'>>,
): Omit<PipelineLogEvent, 'timestamp'> => ({
  citation: '263/2025/QH15',
  title: 'Test resolution',
  source: 'vbpl.vn',
  stage: 'gate3',
  outcome: 'rejected',
  reason: 'cấu trúc lạ: 0 Điều node found after parsing the document body',
  runId: 'run-1',
  ...overrides,
});

describe('PipelineLogService', () => {
  let service: PipelineLogService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new PipelineLogService(MOCK_CONFIG);
  });

  describe('onModuleInit', () => {
    it('creates the log dir recursively', async () => {
      await service.onModuleInit();
      expect(mockedFs.mkdir).toHaveBeenCalledWith(MOCK_CONFIG.dir, {
        recursive: true,
      });
    });
  });

  describe('log', () => {
    it('appends a JSON line to the configured file, stamped with a timestamp', async () => {
      await service.log(makeEvent());

      expect(mockedFs.appendFile).toHaveBeenCalledTimes(1);
      const [path, contents] = (mockedFs.appendFile as jest.Mock).mock
        .calls[0] as [string, string];
      expect(path).toBe(join(MOCK_CONFIG.dir, 'stage-a-events.jsonl'));
      expect(contents.endsWith('\n')).toBe(true);

      const parsed = JSON.parse(contents.trim()) as PipelineLogEvent;
      expect(parsed.citation).toBe('263/2025/QH15');
      expect(parsed.stage).toBe('gate3');
      expect(parsed.outcome).toBe('rejected');
      expect(typeof parsed.timestamp).toBe('string');
      expect(Number.isNaN(Date.parse(parsed.timestamp))).toBe(false);
    });

    it('serializes concurrent calls so lines never interleave (writeQueue chaining)', async () => {
      const order: string[] = [];
      (mockedFs.appendFile as jest.Mock).mockImplementation(
        (_path: string, contents: string) => {
          const event = JSON.parse(contents.trim()) as PipelineLogEvent;
          order.push(event.runId);
          return Promise.resolve();
        },
      );

      await Promise.all([
        service.log(makeEvent({ runId: 'run-a' })),
        service.log(makeEvent({ runId: 'run-b' })),
        service.log(makeEvent({ runId: 'run-c' })),
      ]);

      expect(order).toEqual(['run-a', 'run-b', 'run-c']);
    });

    it('does not reject the caller when appendFile fails, and keeps logging later events', async () => {
      (mockedFs.appendFile as jest.Mock)
        .mockRejectedValueOnce(new Error('disk full'))
        .mockResolvedValueOnce(undefined);

      await expect(
        service.log(makeEvent({ runId: 'run-a' })),
      ).resolves.toBeUndefined();
      await expect(
        service.log(makeEvent({ runId: 'run-b' })),
      ).resolves.toBeUndefined();

      expect(mockedFs.appendFile).toHaveBeenCalledTimes(2);
    });
  });
});
