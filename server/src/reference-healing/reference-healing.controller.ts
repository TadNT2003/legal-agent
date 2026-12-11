import { Body, Controller, Get, Patch, Query } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { DocumentLevelHealService } from './document-level-heal.service';
import { DanglingReferenceAuditService } from './dangling-reference-audit.service';
import { HealDocumentLevelDto } from './dto/heal-document-level.dto';
import { HealDocumentLevelResponseDto } from './dto/heal-document-level-response.dto';
import { ListDanglingReferencesDto } from './dto/list-dangling-references.dto';
import { ListDanglingReferencesResponseDto } from './dto/list-dangling-references-response.dto';

@ApiTags('reference-healing')
@Controller('reference-healing')
export class ReferenceHealingController {
  constructor(
    private readonly documentLevelHeal: DocumentLevelHealService,
    private readonly audit: DanglingReferenceAuditService,
  ) {}

  @ApiOperation({
    summary: 'Heal document-level dangling references (Stage D1)',
    description:
      'Points dangling document_reference rows at their target document ' +
      'using the target_citation Stage C recorded, now that the target may ' +
      'have been scraped. No LLM and no scraping — Postgres only. A row ' +
      'whose resolved form already exists is deleted as a duplicate ' +
      "('merged') instead of updated. target_node_id stays null on healed " +
      'rows. References without a target_citation are not touched.',
  })
  @ApiOkResponse({ type: HealDocumentLevelResponseDto })
  @ApiNotFoundResponse({
    description: 'A citation was given but no document carries it.',
  })
  @Patch('document-level')
  healDocumentLevel(@Body() dto: HealDocumentLevelDto) {
    return this.documentLevelHeal.heal(dto.citation);
  }

  @ApiOperation({
    summary: 'List dangling references by Stage D bucket',
    description:
      'Read-only, paginated. Use the total before and after a heal to ' +
      'measure it. See the taxonomy parameter for what each bucket can and ' +
      'cannot distinguish.',
  })
  @ApiOkResponse({ type: ListDanglingReferencesResponseDto })
  @Get('dangling')
  listDangling(@Query() dto: ListDanglingReferencesDto) {
    return this.audit.list({
      taxonomy: dto.taxonomy ?? 'document',
      sourceDocumentId: dto.sourceDocumentId,
      referenceType: dto.referenceType,
      limit: dto.limit ?? 100,
      offset: dto.offset ?? 0,
    });
  }
}
