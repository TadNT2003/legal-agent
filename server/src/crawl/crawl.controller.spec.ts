// CrawlController imports DocumentSyncCascadeService for its DI token, whose
// own module graph (-> ChinhPhuCrawlService/CongbaoCrawlService/CrawlService
// -> DocumentRepository -> db.module -> schema/document-reference.schema.ts)
// is broken in this dev environment for reasons unrelated to this file (a
// drizzle-orm/Node interaction — same root cause blocks crawl.service.spec.ts
// and document.repository.integration.spec.ts too). Mocking the module
// before importing the controller makes the controller's own `import {
// DocumentSyncCascadeService } from './document-sync-cascade.service'`
// resolve to this stub instead, so the real schema chain is never loaded.
// FallbackSearchService still imports the real CrawlService/
// ChinhPhuSearchService/CongbaoDiscoveryService — CrawlService needs its own
// mock for the same reason; ChinhPhuSearchService/CongbaoDiscoveryService
// only touch download/ and plain-HTTP congbao listing pages respectively, no
// schema chain, safe to leave unmocked.
jest.mock('./crawl.service', () => ({
  CrawlService: jest.fn(),
}));
jest.mock('./document-sync-cascade.service', () => ({
  DocumentSyncCascadeService: jest.fn(),
}));

import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { CrawlController } from './crawl.controller';
import { DocumentSyncCascadeService } from './document-sync-cascade.service';
import { FallbackSearchService } from './fallback-search.service';
import { JobQueueService } from '../job-queue/job-queue.service';

describe('CrawlController', () => {
  let app: INestApplication;
  let mockCascade: jest.Mocked<Partial<DocumentSyncCascadeService>>;
  let mockJobQueue: jest.Mocked<Partial<JobQueueService>>;
  let mockFallbackSearch: jest.Mocked<Partial<FallbackSearchService>>;

  const mockCascadeHitResult = {
    source: 'vbpl.vn' as const,
    result: { documentId: 'test-doc-id', changed: true, healedReferences: 0 },
  };

  const mockSearchResult = {
    total: 5,
    page: 1,
    pageSize: 10,
    items: [
      {
        title: 'Luật Test 1',
        citation: '01/2025/QH15',
        documentType: 'Luật',
        issuedDate: '01/01/2025',
        sourceUrl: 'https://vbpl.vn/test',
      },
    ],
  };

  const mockFallbackResult = {
    source: 'vbpl.vn' as const,
    result: mockSearchResult,
  };

  beforeEach(async () => {
    mockCascade = {
      syncByCitation: jest.fn().mockResolvedValue(mockCascadeHitResult),
    };
    mockJobQueue = {
      addJob: jest.fn().mockResolvedValue({ jobId: 'job-1' }),
      getJob: jest.fn(),
      cancelJob: jest.fn(),
    };
    mockFallbackSearch = {
      search: jest.fn().mockResolvedValue(mockFallbackResult),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [CrawlController],
      providers: [
        { provide: DocumentSyncCascadeService, useValue: mockCascade },
        { provide: JobQueueService, useValue: mockJobQueue },
        { provide: FallbackSearchService, useValue: mockFallbackSearch },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('POST /crawl/citation', () => {
    it('returns 201 with the cascade result for a valid citation', async () => {
      const res = await request(app.getHttpServer())
        .post('/crawl/citation')
        .send({ citation: '01/2025/QH15' })
        .expect(201);

      expect(res.body).toEqual(mockCascadeHitResult);
      expect(mockCascade.syncByCitation).toHaveBeenCalledWith(
        expect.objectContaining({ citation: '01/2025/QH15' }),
      );
    });

    it('returns 400 when citation is missing', async () => {
      await request(app.getHttpServer())
        .post('/crawl/citation')
        .send({})
        .expect(400);
    });

    it('passes optional issuingYear/issuingBody/force through', async () => {
      await request(app.getHttpServer())
        .post('/crawl/citation')
        .send({
          citation: '58/2014/NĐ-CP',
          issuingYear: '2014',
          issuingBody: 'Chính phủ',
          force: true,
        })
        .expect(201);

      expect(mockCascade.syncByCitation).toHaveBeenCalledWith({
        citation: '58/2014/NĐ-CP',
        issuingYear: '2014',
        issuingBody: 'Chính phủ',
        force: true,
      });
    });

    it('returns 400 when issuingYear is not a 4-digit year', async () => {
      await request(app.getHttpServer())
        .post('/crawl/citation')
        .send({ citation: '01/2025/QH15', issuingYear: '25' })
        .expect(400);
    });

    it('returns a terminal not_found result as-is (not an error) when the cascade misses', async () => {
      mockCascade.syncByCitation!.mockResolvedValueOnce({
        source: null,
        outcome: 'not_found',
        attemptedSources: [
          'vbpl.vn',
          'congbao.chinhphu.vn',
          'vanban.chinhphu.vn',
        ],
        errors: [],
      } as any);

      const res = await request(app.getHttpServer())
        .post('/crawl/citation')
        .send({ citation: 'nonexistent' })
        .expect(201);

      expect(res.body.source).toBeNull();
      expect(res.body.outcome).toBe('not_found');
    });
  });

  describe('POST /crawl/citation/batch', () => {
    it('submits a cascadeSyncBatch job and returns the job id', async () => {
      const res = await request(app.getHttpServer())
        .post('/crawl/citation/batch')
        .send({ citations: [{ citation: 'a' }, { citation: 'b' }] })
        .expect(201);

      expect(res.body).toEqual({
        jobId: 'job-1',
        status: 'pending',
        message: expect.any(String),
      });
      expect(mockJobQueue.addJob).toHaveBeenCalledWith({
        type: 'cascadeSyncBatch',
        citations: [{ citation: 'a' }, { citation: 'b' }],
      });
    });

    it('returns 400 when citations array is empty', async () => {
      await request(app.getHttpServer())
        .post('/crawl/citation/batch')
        .send({ citations: [] })
        .expect(400);
    });

    it('returns 400 when citations exceed max size of 100', async () => {
      const citations = Array.from({ length: 101 }, (_, i) => ({
        citation: `${i}`,
      }));
      await request(app.getHttpServer())
        .post('/crawl/citation/batch')
        .send({ citations })
        .expect(400);
    });
  });

  describe('GET /crawl/search', () => {
    it('returns 200 with a { source, result } envelope from FallbackSearchService', async () => {
      const res = await request(app.getHttpServer())
        .get('/crawl/search')
        .query({ keyword: 'luat lao dong', page: 1 })
        .expect(200);

      expect(res.body).toHaveProperty('source', 'vbpl.vn');
      expect(res.body.result).toHaveProperty('total', mockSearchResult.total);
      expect(mockFallbackSearch.search).toHaveBeenCalledWith(
        expect.objectContaining({ keyword: 'luat lao dong', page: 1 }),
      );
    });

    it('passes all filter params to FallbackSearchService (vbpl.vn side keeps its full filter set)', async () => {
      await request(app.getHttpServer())
        .get('/crawl/search')
        .query({
          keyword: 'test',
          searchScope: 'noi-dung',
          documentTypes: 'Luật',
          issuedFrom: '01/01/2020',
          issuedTo: '31/12/2025',
        })
        .expect(200);

      expect(mockFallbackSearch.search).toHaveBeenCalledWith(
        expect.objectContaining({
          keyword: 'test',
          searchScope: 'noi-dung',
          documentTypes: ['Luật'],
          issuedFrom: '01/01/2020',
          issuedTo: '31/12/2025',
        }),
      );
    });

    it('surfaces a congbao.chinhphu.vn fallback result', async () => {
      mockFallbackSearch.search!.mockResolvedValueOnce({
        source: 'congbao.chinhphu.vn',
        result: {
          total: 1,
          items: [
            {
              sourceUrl: 'https://congbao.chinhphu.vn/x.htm',
              citation: '58/2014/NĐ-CP',
            },
          ],
        },
      } as any);

      const res = await request(app.getHttpServer())
        .get('/crawl/search')
        .query({ keyword: '58/2014/NĐ-CP' })
        .expect(200);

      expect(res.body.source).toBe('congbao.chinhphu.vn');
    });

    it('surfaces a vanban.chinhphu.vn fallback result', async () => {
      mockFallbackSearch.search!.mockResolvedValueOnce({
        source: 'vanban.chinhphu.vn',
        result: { total: 1, items: [], issuingBodyUnresolved: false },
      } as any);

      const res = await request(app.getHttpServer())
        .get('/crawl/search')
        .query({ keyword: 'test' })
        .expect(200);

      expect(res.body.source).toBe('vanban.chinhphu.vn');
    });
  });

  describe('GET /jobs/:jobId', () => {
    it('returns the job status', async () => {
      mockJobQueue.getJob!.mockResolvedValue({
        jobId: 'job-1',
        status: 'active',
        phase: 'syncing',
        progress: 50,
        processed: 5,
        total: 10,
        createdAt: null,
        startedAt: null,
        completedAt: null,
        result: null,
        failedReason: null,
      });

      const res = await request(app.getHttpServer())
        .get('/jobs/job-1')
        .expect(200);

      expect(res.body).toHaveProperty('status', 'active');
      expect(mockJobQueue.getJob).toHaveBeenCalledWith('job-1');
    });

    it('returns 404 when the job does not exist', async () => {
      mockJobQueue.getJob!.mockResolvedValue(null);

      await request(app.getHttpServer()).get('/jobs/missing').expect(404);
    });
  });

  describe('POST /jobs/:jobId/cancel', () => {
    it('returns the cancel result', async () => {
      mockJobQueue.cancelJob!.mockResolvedValue('cancelled');

      const res = await request(app.getHttpServer())
        .post('/jobs/job-1/cancel')
        .expect(201);

      expect(res.body).toEqual({ jobId: 'job-1', result: 'cancelled' });
    });
  });

  describe('removed routes (Phase 3 endpoint consolidation)', () => {
    it('POST /crawl/url no longer exists', async () => {
      await request(app.getHttpServer())
        .post('/crawl/url')
        .send({ url: 'https://vbpl.vn/x' })
        .expect(404);
    });

    it('PUT /crawl/url no longer exists', async () => {
      await request(app.getHttpServer())
        .put('/crawl/url')
        .send({ url: 'https://vbpl.vn/x' })
        .expect(404);
    });

    it('POST /crawl/chinhphu/url no longer exists', async () => {
      await request(app.getHttpServer())
        .post('/crawl/chinhphu/url')
        .send({ url: 'https://vanban.chinhphu.vn/x' })
        .expect(404);
    });

    it('POST /crawl/batch no longer exists', async () => {
      await request(app.getHttpServer())
        .post('/crawl/batch')
        .send({ urls: [] })
        .expect(404);
    });

    it('PUT /crawl/batch no longer exists', async () => {
      await request(app.getHttpServer())
        .put('/crawl/batch')
        .send({ urls: [] })
        .expect(404);
    });

    it('POST /crawl/all no longer exists', async () => {
      await request(app.getHttpServer())
        .post('/crawl/all')
        .send({})
        .expect(404);
    });

    it('POST /crawl/search (the search+sync variant) no longer exists', async () => {
      await request(app.getHttpServer())
        .post('/crawl/search')
        .send({ keyword: 'test' })
        .expect(404);
    });
  });

  describe('error propagation', () => {
    it('returns 500 when the cascade service throws', async () => {
      mockCascade.syncByCitation!.mockRejectedValueOnce(
        new Error('vbpl.vn unreachable'),
      );

      await request(app.getHttpServer())
        .post('/crawl/citation')
        .send({ citation: '01/2025/QH15' })
        .expect(500);
    });
  });
});
