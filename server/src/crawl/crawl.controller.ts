import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { BatchCascadeSyncDocumentDto } from './dto/batch-cascade-sync-document.dto';
import { CascadeSyncDocumentDto } from './dto/cascade-sync-document.dto';
import { FallbackSearchResponseDto } from './dto/fallback-search-response.dto';
import { SearchDocumentsDto } from './dto/search-documents.dto';
import { CancelJobResponseDto } from '../job-queue/dto/cancel-job-response.dto';
import { JobStatusResponseDto } from '../job-queue/dto/job-status-response.dto';
import { JobSubmittedResponseDto } from '../job-queue/dto/job-submitted-response.dto';
import { JobQueueService } from '../job-queue/job-queue.service';
import { DocumentSyncCascadeService } from './document-sync-cascade.service';
import { FallbackSearchService } from './fallback-search.service';

/**
 * The only sync surface for this module (docs/plan/stage-a-implementation-
 * plan.md, Phase 3 "Endpoint consolidation") — every per-source, per-URL,
 * and bulk-crawl endpoint that used to live here (POST/PUT /crawl/url, POST
 * /crawl/chinhphu/url, POST/PUT /crawl/batch, POST /crawl/all, the
 * search+sync variant of POST /crawl/search) is removed, not deprecated
 * alongside these two — DocumentSyncCascadeService.syncByCitation now tries
 * vbpl.vn -> congbao.chinhphu.vn -> vanban.chinhphu.vn in order for every
 * call, so a single universal citation-based entry point replaces the old
 * per-source routes entirely. GET /crawl/search (read-only discovery, now
 * 3-way too — see FallbackSearchService) and the generic job-polling
 * endpoints are unaffected by that consolidation.
 */
@ApiTags('crawl')
@Controller()
export class CrawlController {
  constructor(
    private readonly jobQueue: JobQueueService,
    private readonly cascade: DocumentSyncCascadeService,
    private readonly fallbackSearch: FallbackSearchService,
  ) {}

  @ApiOperation({
    summary: 'Sync one document by citation, cascading across all 3 sources',
    description:
      'Resolves `citation` to a document via DocumentSyncCascadeService: tries vbpl.vn first, falls ' +
      'through to congbao.chinhphu.vn, then vanban.chinhphu.vn, stopping at the first source where a ' +
      "matching document is found (regardless of whether that source's own sync then skips/rejects it — " +
      "see the response's `skippedReason`). `issuingYear`/`issuingBody` narrow the search on each source and " +
      'are the only way to resolve a citation with no embedded year on congbao. A citation already resolved ' +
      'with a terminal validity status (hết hiệu lực/hết hiệu lực một phần/ngưng hiệu lực) short-circuits the ' +
      "whole cascade before any scrape (Gate 0) — pass `force` to re-write the winning source's row even when " +
      'its content_version is unchanged; `force` does NOT bypass Gate 0.',
  })
  @ApiCreatedResponse({
    description:
      '{ source: "vbpl.vn" | "congbao.chinhphu.vn" | "vanban.chinhphu.vn", result } on a hit, or ' +
      '{ source: null, outcome: "not_found" | "blocked_by_gate0", ... } otherwise.',
  })
  @ApiBadGatewayResponse({
    description:
      'One of the sources failed to load or render a page (network error, timeout, or unexpected DOM shape).',
  })
  @Post('crawl/citation')
  async syncByCitation(@Body() dto: CascadeSyncDocumentDto) {
    return this.cascade.syncByCitation(dto);
  }

  @ApiOperation({
    summary:
      'Sync a batch of documents by citation, cascading across all 3 sources (async)',
    description:
      'Same as POST /crawl/citation, for up to 100 citations at once — submitted as a background job. Poll ' +
      'GET /jobs/:jobId for status/progress/result. Per-citation failures are collected into the eventual ' +
      "result's `errors` rather than failing the job.",
  })
  @ApiCreatedResponse({ type: JobSubmittedResponseDto })
  @Post('crawl/citation/batch')
  async syncByCitationsBatch(
    @Body() dto: BatchCascadeSyncDocumentDto,
  ): Promise<JobSubmittedResponseDto> {
    const { jobId } = await this.jobQueue.addJob({
      type: 'cascadeSyncBatch',
      citations: dto.citations,
    });
    return {
      jobId,
      status: 'pending',
      message: 'Job submitted. Poll GET /jobs/:jobId for status.',
    };
  }

  @ApiOperation({
    summary:
      'Targeted/filtered search across all 3 sources — read-only, does not sync',
    description:
      'Mirrors vbpl.vn\'s own "Bộ lọc" sidebar (Nhóm văn bản / Cơ quan ban hành / Hình thức văn bản ' +
      'checkboxes) and "Tìm kiếm nâng cao" advanced panel (Tình trạng hiệu lực + date ranges) by driving ' +
      'the real filter UI via a headless browser, then reads the resulting matches off the network response ' +
      "the site's own search action produces (result cards have no href/id in the DOM to scrape). If vbpl.vn " +
      'returns zero matches for these filters (or rejects an unrecognized issuingBody value), falls back to ' +
      'congbao.chinhphu.vn when the keyword is citation-shaped (congbao has no free-text search), then to ' +
      'vanban.chinhphu.vn using the subset of these filters it can express — keyword, the first issuingBody, ' +
      "and a year derived from issuedFrom/issuedTo (see FallbackSearchService; the rest of this endpoint's " +
      'filters, and vanban.chinhphu.vn\'s own "Lĩnh vực" filter, have no counterpart on the other sites and ' +
      'are dropped for those fallback queries only). Returns a { source, result } envelope — this endpoint ' +
      "itself only searches, it never persists anything; feed a match's citation into POST /crawl/citation " +
      'to sync it.',
  })
  @ApiOkResponse({ type: FallbackSearchResponseDto })
  @ApiBadGatewayResponse({
    description:
      'One of the sources failed to load or render its search page (network error, timeout, or unexpected page shape).',
  })
  @Get('crawl/search')
  search(@Query() dto: SearchDocumentsDto) {
    return this.fallbackSearch.search(dto);
  }

  @ApiOperation({
    summary: 'Get the status, progress, and (if completed) result of a job',
    description:
      'Polls a job submitted by POST /crawl/citation/batch. See docs/plan/scraper-resilience-plan.md for ' +
      'the status/progress shape.',
  })
  @ApiOkResponse({ type: JobStatusResponseDto })
  @ApiNotFoundResponse({ description: 'No job found with this id.' })
  @Get('jobs/:jobId')
  async getJob(@Param('jobId') jobId: string): Promise<JobStatusResponseDto> {
    const status = await this.jobQueue.getJob(jobId);
    if (!status) {
      throw new NotFoundException(`No job found with id "${jobId}"`);
    }
    return status;
  }

  @ApiOperation({
    summary: 'Cancel a pending job',
    description:
      'Removes a job that has not started yet. A job already being processed ' +
      'cannot be cancelled (returns result: "already-running") — worker ' +
      'concurrency is 1, so at most one job is ever active at a time.',
  })
  @ApiOkResponse({ type: CancelJobResponseDto })
  @Post('jobs/:jobId/cancel')
  async cancelJob(
    @Param('jobId') jobId: string,
  ): Promise<CancelJobResponseDto> {
    const result = await this.jobQueue.cancelJob(jobId);
    return { jobId, result };
  }
}
