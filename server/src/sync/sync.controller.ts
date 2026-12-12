import { Body, Controller, Get, Patch, Post, Query } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ListDanglingRefsDto } from './dto/list-dangling-refs.dto';
import { ListDanglingRefsResponseDto } from './dto/list-dangling-refs-response.dto';
import { ReExtractLlmRefsDto } from './dto/re-extract-llm-refs.dto';
import { ReExtractLlmRefsResponseDto } from './dto/re-extract-llm-refs-response.dto';
import { RebuildNodesDto } from './dto/rebuild-nodes.dto';
import { RebuildNodesResponseDto } from './dto/rebuild-nodes-response.dto';
import { RenormalizeTextDto } from './dto/renormalize-text.dto';
import { RenormalizeTextResponseDto } from './dto/renormalize-text-response.dto';
import { SyncRefsBulkByCitationDto } from './dto/sync-refs-bulk-by-citation.dto';
import { SyncRefsBulkByCitationResponseDto } from './dto/sync-refs-bulk-by-citation-response.dto';
import { SyncRefsByCitationDto } from './dto/sync-refs-by-citation.dto';
import { SyncRefsByCitationResponseDto } from './dto/sync-refs-response.dto';
import { SyncRefsAllResponseDto } from './dto/sync-refs-all-response.dto';
import { SyncService } from './sync.service';

@ApiTags('sync')
@Controller('sync')
export class SyncController {
  constructor(private readonly service: SyncService) {}

  @ApiOperation({
    summary:
      'Sync document references by resolving dangling refs for a given citation',
    description:
      'Finds the document matching the given citation ID, then resolves all ' +
      'document_reference rows that point to this document but have a null ' +
      'target_document_id (dangling references created when the referencing ' +
      'document was scraped before this one existed). Returns details of each ' +
      'healed reference. Does not scrape vbpl.vn — operates entirely on ' +
      'existing Postgres data.',
  })
  @ApiCreatedResponse({ type: SyncRefsByCitationResponseDto })
  @ApiNotFoundResponse({
    description: 'No document found with the given citation ID.',
  })
  @Patch('refs/document')
  syncRefsByCitation(@Body() dto: SyncRefsByCitationDto) {
    return this.service.syncRefsByCitation(dto.citation);
  }

  @ApiOperation({
    summary: 'Heal all dangling document references',
    description:
      'Scans the entire document_reference table for rows where ' +
      'target_document_id IS NULL, attempts to resolve each one by extracting ' +
      'the citation from raw_citation_text and looking up the document in ' +
      'Postgres. Returns details of all healed references. Does not scrape ' +
      'vbpl.vn — operates entirely on existing Postgres data.',
  })
  @ApiOkResponse({ type: SyncRefsAllResponseDto })
  @Patch('refs/all')
  healAllDanglingRefs() {
    return this.service.healAllDanglingRefs();
  }

  @ApiOperation({
    summary: 'Bulk heal dangling references for multiple citations',
    description:
      'Accepts an array of citation IDs, resolves dangling document_reference ' +
      'rows for each citation in a single pass. Unlike PATCH /refs/document ' +
      '(single citation) and PATCH /refs/all (global), this targets a specific ' +
      'set of citations. Each citation is resolved independently — a missing ' +
      'citation produces an error entry rather than aborting the batch. Does ' +
      'not scrape vbpl.vn — operates entirely on existing Postgres data.',
  })
  @ApiCreatedResponse({ type: SyncRefsBulkByCitationResponseDto })
  @Patch('refs/batch')
  syncRefsBulkByCitation(@Body() dto: SyncRefsBulkByCitationDto) {
    return this.service.syncRefsBulkByCitation(dto.citations);
  }

  @ApiOperation({
    summary: 'Re-run Stage C (LLM) reference extraction for a document',
    description:
      'Re-runs LLM-based reference extraction (docs/plan/reference-extraction-plan.vi.md) ' +
      'for an existing document using its already-persisted document_node tree. ' +
      'This is the only way to backfill document_reference for documents synced ' +
      'before Stage C existed, and the general re-run tool afterward (e.g. after a ' +
      'prompt change). Requires the document to already have a document_node tree ' +
      "(index_scope: 'full') — a document without one returns zero units/references, " +
      'not an error. Does not scrape any source — operates entirely on existing ' +
      'Postgres data plus a live call to the configured Bifrost LLM gateway.',
  })
  @ApiCreatedResponse({ type: ReExtractLlmRefsResponseDto })
  @ApiNotFoundResponse({ description: 'Document not found.' })
  @Post('refs/extract-llm')
  reExtractLlmRefs(@Body() dto: ReExtractLlmRefsDto) {
    return this.service.reExtractLlmRefs(dto.documentId);
  }

  @ApiOperation({
    summary:
      'Rebuild a document_node tree from stored full text, then re-run Stage C',
    description:
      'Re-parses document.raw_source.fullText into a fresh document_node tree — ' +
      'no network access to vbpl.vn/congbao.chinhphu.vn/vanban.chinhphu.vn. Exists ' +
      'to retroactively apply a document-node.parser.ts fix (e.g. the `can_cu` node ' +
      'type) to already-scraped documents without a full re-scrape. Always forces ' +
      'the rebuild (ignores document.content_version, since only parser code ' +
      'changed, not the document itself). Immediately chains Stage C reference ' +
      'extraction in the same request when the rebuild succeeds — required, not ' +
      'optional: source_node_id has ON DELETE CASCADE ' +
      '(docs/plan/reference-extraction-plan.vi.md §3), so the rebuild has already ' +
      'deleted every document_reference row sourced from this document by the time ' +
      'this response is built.',
  })
  @ApiCreatedResponse({ type: RebuildNodesResponseDto })
  @ApiNotFoundResponse({ description: 'Document not found.' })
  @Post('nodes/rebuild')
  rebuildNodes(@Body() dto: RebuildNodesDto) {
    return this.service.rebuildDocumentNodes(dto.documentId);
  }

  @ApiOperation({
    summary: 'Re-apply text normalization to stored documents',
    description:
      "Re-runs each document's stored normalization profile " +
      '(raw_source.textNormalization.profile, e.g. congbao-pdf) over its stored ' +
      'original text (raw_source.originalText) with the current rules — no ' +
      'network access. Use it to roll a text-normalization/legal-text-normalizer.ts ' +
      'change out to documents already in Postgres. A document whose text ' +
      'changes gets its raw_source.fullText replaced and its node tree rebuilt, ' +
      'with Stage C re-run, exactly like POST /sync/nodes/rebuild. Run with ' +
      'dryRun first (no documentIds needed) to see which documents would change. ' +
      'Documents stored without an original text (every non-congbao-PDF source, ' +
      'and congbao PDFs synced before originals were kept) are skipped.',
  })
  @ApiCreatedResponse({ type: RenormalizeTextResponseDto })
  @ApiNotFoundResponse({ description: 'A requested document was not found.' })
  @Post('text/renormalize')
  async renormalizeText(@Body() dto: RenormalizeTextDto) {
    return {
      results: await this.service.renormalizeText(
        dto.documentIds,
        dto.dryRun ?? false,
      ),
    };
  }

  @ApiOperation({
    summary: 'List dangling (unresolved) document references',
    description:
      'Returns document_reference rows where target_document_id IS NULL, ' +
      'optionally filtered by source document, reference type, or raw citation ' +
      'text substring. Read-only — does not modify any data. Useful for ' +
      'auditing unresolved references before running a heal.',
  })
  @ApiOkResponse({ type: ListDanglingRefsResponseDto })
  @Get('refs/dangling')
  listDanglingRefs(@Query() dto: ListDanglingRefsDto) {
    return this.service.listDanglingRefs(dto);
  }
}
