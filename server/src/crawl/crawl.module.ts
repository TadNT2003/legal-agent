import { Module, forwardRef } from '@nestjs/common';
import { VanBanChinhPhuClientService } from '../download/vanban-chinh-phu-client.service';
import { JobQueueModule } from '../job-queue/job-queue.module';
import { DocumentProcessorHandoffQueueModule } from '../job-queue/document-processor-handoff-queue.module';
import { ChinhPhuDocumentRepository } from '../persistence/chinhphu-document.repository';
import { CongbaoDocumentRepository } from '../persistence/congbao-document.repository';
import { DbModule } from '../persistence/db.module';
import { DocumentNodeRepository } from '../persistence/document-node.repository';
import { DocumentRepository } from '../persistence/document.repository';
import { PipelineLogModule } from '../pipeline-log/pipeline-log.module';
import { ReferenceExtractionModule } from '../reference-extraction/reference-extraction.module';
import { ReferenceHealingModule } from '../reference-healing/reference-healing.module';
import { TextExtractionModule } from '../text-extraction/text-extraction.module';
import { ChinhPhuCrawlService } from './chinhphu-crawl.service';
import { ChinhPhuSearchService } from './chinhphu-search.service';
import { CongbaoClientService } from './congbao-client.service';
import { CongbaoCrawlService } from './congbao-crawl.service';
import { CongbaoDiscoveryService } from './congbao-discovery.service';
import { CongbaoListingClientService } from './congbao-listing-client.service';
import { CrawlController } from './crawl.controller';
import { CrawlService } from './crawl.service';
import { DocumentSyncCascadeService } from './document-sync-cascade.service';
import { FallbackSearchService } from './fallback-search.service';
import { VbplClientService } from './vbpl-client.service';
import { VbplSitemapService } from './vbpl-sitemap.service';

/**
 * vbpl.vn crawling primitives (VbplClientService — real headless-browser
 * client; VbplSitemapService — static-XML sitemap discovery) PLUS the
 * scrape-and-sync orchestration layer (CrawlService/CrawlController) that
 * used to live under a separate `law-index/` umbrella module, now fully
 * dismantled — merged here since crawl/ already owned every DTO these
 * endpoints use and lawIndexConfig (now crawlConfig) had no real consumers
 * outside VbplClientService/VbplSitemapService in the first place.
 * document-node.parser.ts/vbpl.parser.ts are pure/DI-free and DTOs/
 * interfaces are imported directly wherever needed, so none of them are
 * registered here.
 *
 * Also owns vanban.chinhphu.vn as a SUPPLEMENTARY source (formerly a
 * separate `crawl-chinhphu/` module, now fully dismantled the same way
 * `law-index/` was — see git history) — ChinhPhuCrawlService (POST
 * /crawl/chinhphu/url) and ChinhPhuSearchService + FallbackSearchService
 * (which GET /crawl/search now calls instead of CrawlService.
 * searchDocuments directly, falling back to vanban.chinhphu.vn on zero
 * vbpl.vn matches — see fallback-search.service.ts). Reuses download/'s
 * VanBanChinhPhuClientService for the HTTP/HTML layer (same page
 * vanban.chinhphu.vn serves either way) rather than forking a second
 * client, provided here as its own instance per the same pattern
 * DocumentRepository/DocumentNodeRepository already use — not
 * exported/shared from download/'s own module. ChinhPhuDocumentRepository
 * (persistence/) stays separate from DocumentRepository, which is tightly
 * coupled to vbpl.vn-specific reasoning (citation-collision handling,
 * relation types, content-version hashing) that doesn't apply to
 * vanban.chinhphu.vn. DOCUMENT_TEXT_EXTRACTOR is the extension point for a
 * future document-processing tool (an OCR/VLM pipeline, still under
 * evaluation in sandbox/extract-tool-resilience and
 * sandbox/text-extract-evaluation, outside this worktree) — swap
 * NullDocumentTextExtractor for a real implementation once one exists.
 *
 * Imports JobQueueModule via forwardRef — CrawlController submits/polls/
 * cancels jobs through JobQueueService, and JobWorkerService (inside
 * JobQueueModule) calls back into CrawlService to actually run them, a
 * genuine two-way dependency (see job-queue.module.ts's own comment).
 *
 * Also owns congbao.chinhphu.vn (Phase 2 of
 * docs/plan/stage-a-implementation-plan.md) — CongbaoClientService (a real
 * headless browser, same as vbpl.vn — see its own doc comment for why),
 * CongbaoCrawlService, and CongbaoDocumentRepository (persistence/).
 * CongbaoCrawlService used to call DocumentRepository.upsertRelations
 * directly for congbao's own curated relations graph — removed along with
 * that whole deterministic write path once Stage C
 * (docs/plan/reference-extraction-plan.vi.md) became the sole source of
 * document_reference rows; ReferenceExtractionModule (imported below)
 * replaces it. CongbaoListingClientService (plain fetch, no browser) +
 * CongbaoDiscoveryService resolve a bare citation to a congbao URL via
 * binary search over its category-listing pages (Phase 3) —
 * DocumentSyncCascadeService composes all three sources'
 * `syncDocumentByCitation` methods into the one citation-driven cascade
 * `CrawlController`'s `POST /crawl/citation`/`POST /crawl/citation/batch`
 * expose; the old per-source/per-URL/bulk routes are gone (see
 * CrawlController's own doc comment).
 *
 * Phase 4 of docs/plan/stage-a-implementation-plan.md swapped
 * DOCUMENT_TEXT_EXTRACTOR's provider from NullDocumentTextExtractor to the
 * document-processor handoff queue (DocumentProcessorHandoffQueueModule, exporting the token
 * bound to DocumentProcessorHandoffQueueService — see that module's own doc comment
 * for why a queue sits behind the same token instead of calling document-processor
 * in-process) — both CrawlService (vbpl.vn's Gate 2 fallback) and
 * ChinhPhuCrawlService (vanban.chinhphu.vn's unconditional handoff) inject
 * it, plus TextExtractionModule's DocumentDownloadService to fetch raw
 * bytes into `temp/` before handing off.
 */
@Module({
  imports: [
    DbModule,
    PipelineLogModule,
    forwardRef(() => JobQueueModule),
    TextExtractionModule,
    DocumentProcessorHandoffQueueModule,
    ReferenceExtractionModule,
    // End-of-batch dangling-reference heal (Stage D1).
    ReferenceHealingModule,
  ],
  controllers: [CrawlController],
  providers: [
    VbplClientService,
    VbplSitemapService,
    DocumentRepository,
    DocumentNodeRepository,
    CrawlService,
    VanBanChinhPhuClientService,
    ChinhPhuDocumentRepository,
    ChinhPhuCrawlService,
    ChinhPhuSearchService,
    CongbaoClientService,
    CongbaoDocumentRepository,
    CongbaoCrawlService,
    CongbaoListingClientService,
    CongbaoDiscoveryService,
    DocumentSyncCascadeService,
    FallbackSearchService,
  ],
  exports: [
    VbplClientService,
    VbplSitemapService,
    CrawlService,
    DocumentSyncCascadeService,
  ],
})
export class CrawlModule {}
