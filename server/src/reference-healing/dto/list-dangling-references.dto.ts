import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { referenceTypeEnum } from '../../persistence/schema';
import type { DanglingTaxonomy } from '../../persistence/document.repository';

export const DANGLING_TAXONOMIES: DanglingTaxonomy[] = [
  'document',
  'title_only',
  'node',
];

export class ListDanglingReferencesDto {
  @ApiPropertyOptional({
    enum: DANGLING_TAXONOMIES,
    default: 'document',
    description:
      "'document': target document unresolved but target_citation known " +
      '(healable by PATCH /reference-healing/document-level). ' +
      "'title_only': neither target document nor citation known (needs " +
      're-extraction). ' +
      "'node': target document resolved, target node not — an UPPER BOUND " +
      'on node-level dangling, since references that never named a node ' +
      '(most has_basis) look identical in storage.',
  })
  @IsOptional()
  @IsIn(DANGLING_TAXONOMIES)
  taxonomy?: DanglingTaxonomy;

  @ApiPropertyOptional({ description: 'Filter by source document UUID.' })
  @IsOptional()
  @IsUUID()
  sourceDocumentId?: string;

  @ApiPropertyOptional({
    enum: referenceTypeEnum.enumValues,
    description: 'Filter by reference type.',
  })
  @IsOptional()
  @IsIn(referenceTypeEnum.enumValues)
  referenceType?: (typeof referenceTypeEnum.enumValues)[number];

  @ApiPropertyOptional({ default: 100, minimum: 1, maximum: 1000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  limit?: number;

  @ApiPropertyOptional({ default: 0, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}
