import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { DocumentDownloadService } from './document-download.service';

function makeResponse(body: string): Response {
  return new Response(body);
}

describe('DocumentDownloadService', () => {
  let tempDir: string;
  let service: DocumentDownloadService;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'stage-a-download-'));
    service = new DocumentDownloadService({ tempDir } as any);
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('returns an empty array without touching the filesystem when there are no file URLs', async () => {
    const fetcher = { fetchFile: jest.fn() };

    const result = await service.downloadAll(
      '01/2025/QH15',
      'Luật Test',
      [],
      fetcher,
    );

    expect(result).toEqual([]);
    expect(fetcher.fetchFile).not.toHaveBeenCalled();
  });

  it('downloads every file into one flat per-document folder', async () => {
    const fetcher = {
      fetchFile: jest
        .fn()
        .mockResolvedValueOnce(makeResponse('page 1 bytes'))
        .mockResolvedValueOnce(makeResponse('page 2 bytes')),
    };

    const paths = await service.downloadAll(
      '01/2025/QH15',
      'Luật Test',
      ['https://cdn.example/a.pdf', 'https://cdn.example/b.pdf'],
      fetcher,
    );

    expect(paths).toHaveLength(2);
    expect(paths[0]).toContain('01-2025-QH15_luat-test-1.pdf');
    expect(paths[1]).toContain('01-2025-QH15_luat-test-2.pdf');
    expect(paths.every((p) => p.startsWith(tempDir))).toBe(true);
    await expect(readFile(paths[0], 'utf-8')).resolves.toBe('page 1 bytes');
    await expect(readFile(paths[1], 'utf-8')).resolves.toBe('page 2 bytes');
  });

  it('gives a single-file document the plain, suffix-free filename', async () => {
    const fetcher = {
      fetchFile: jest.fn().mockResolvedValue(makeResponse('bytes')),
    };

    const paths = await service.downloadAll(
      '01/2025/QH15',
      'Luật Test',
      ['https://cdn.example/a.pdf'],
      fetcher,
    );

    expect(paths[0]).toContain('01-2025-QH15_luat-test.pdf');
    expect(paths[0]).not.toContain('-1.pdf');
  });
});
