import { BadGatewayException } from '@nestjs/common';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { DocumentProcessorTextExtractorService } from './document-processor-text-extractor.service';

const MOCK_CONFIG = {
  baseUrl: 'http://document-processor.local',
  timeoutMs: 2000,
  pollIntervalMs: 1,
  tempDir: '/tmp/unused',
  queueName: 'document-processor-handoff',
  workerConcurrency: 2,
};

function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 500,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('DocumentProcessorTextExtractorService', () => {
  let service: DocumentProcessorTextExtractorService;
  let tempDir: string;
  let filePath: string;
  let fetchMock: jest.Mock;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'document-processor-extractor-'));
    filePath = join(tempDir, 'a.pdf');
    await writeFile(filePath, 'pdf bytes');
    service = new DocumentProcessorTextExtractorService(MOCK_CONFIG);
    fetchMock = jest.fn();
    (global as any).fetch = fetchMock;
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  it('submits a job then returns the terminal ok result', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ jobId: 'job-1' }))
      .mockResolvedValueOnce(
        jsonResponse({
          status: 'ok',
          fullText: 'Điều 1. Nội dung...',
          extractionMethod: 'docling-vlm',
          reason: null,
          pageProvenance: [{ page: 1, method: 'ocr' }],
        }),
      );

    const result = await service.extractText({
      citation: '01/2025/QH15',
      title: 'Luật Test',
      sourceUrl: 'https://vbpl.vn/doc/1',
      localFilePaths: [filePath],
    });

    expect(result).toEqual({
      fullText: 'Điều 1. Nội dung...',
      extractionMethod: 'docling-vlm',
      status: 'ok',
      reason: null,
      pageProvenance: [{ page: 1, method: 'ocr' }],
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'http://document-processor.local/extract',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'http://document-processor.local/extract/job-1',
    );
  });

  it('polls through pending/processing statuses before resolving', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ jobId: 'job-1' }))
      .mockResolvedValueOnce(jsonResponse({ status: 'pending' }))
      .mockResolvedValueOnce(jsonResponse({ status: 'processing' }))
      .mockResolvedValueOnce(
        jsonResponse({
          status: 'rejected',
          fullText: null,
          extractionMethod: null,
          reason: 'con dấu che nội dung',
          pageProvenance: [],
        }),
      );

    const result = await service.extractText({
      citation: '01/2025/QH15',
      title: 'Luật Test',
      sourceUrl: 'https://vbpl.vn/doc/1',
      localFilePaths: [filePath],
    });

    expect(result.status).toBe('rejected');
    expect(result.reason).toBe('con dấu che nội dung');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('throws BadGatewayException when the submit request fails', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false));

    await expect(
      service.extractText({
        citation: '01/2025/QH15',
        title: 'Luật Test',
        sourceUrl: 'https://vbpl.vn/doc/1',
        localFilePaths: [filePath],
      }),
    ).rejects.toThrow(BadGatewayException);
  });

  it('returns an error status when the job never reaches a terminal status before the timeout', async () => {
    const shortTimeoutService = new DocumentProcessorTextExtractorService({
      ...MOCK_CONFIG,
      timeoutMs: 30,
      pollIntervalMs: 10,
    });
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ jobId: 'job-1' }))
      .mockResolvedValue(jsonResponse({ status: 'processing' }));

    const result = await shortTimeoutService.extractText({
      citation: '01/2025/QH15',
      title: 'Luật Test',
      sourceUrl: 'https://vbpl.vn/doc/1',
      localFilePaths: [filePath],
    });

    expect(result.status).toBe('error');
    expect(result.fullText).toBeNull();
    expect(result.reason).toContain('did not finish');
  });
});
