import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, Matches } from 'class-validator';

/**
 * The one shared "uniform at the entry point" input shape for the citation
 * cascade (docs/plan/stage-a-implementation-plan.md, Phase 3) — used by
 * both POST /crawl/citation and (wrapped as an array by
 * BatchCascadeSyncDocumentDto) POST /crawl/citation/batch.
 */
export class CascadeSyncDocumentDto {
  @ApiProperty({
    description: 'The document citation to resolve (e.g. "Số ký hiệu").',
    example: '58/2014/NĐ-CP',
  })
  @IsString()
  citation: string;

  @ApiPropertyOptional({
    description:
      "Fallback 4-digit issuing year, used when the citation has no embedded /YYYY/ segment (ad-hoc-numbered citations) — see congbao-source-evaluation.md's dedup-keys section.",
    example: '2014',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}$/, { message: 'must be a 4-digit year' })
  issuingYear?: string;

  @ApiPropertyOptional({
    description:
      'Issuing body display name, to narrow the search on each source.',
    example: 'Chính phủ',
  })
  @IsOptional()
  @IsString()
  issuingBody?: string;

  @ApiPropertyOptional({
    description:
      'Bypasses the content-version no-op gate on whichever source resolves the citation. Does NOT bypass Gate 0 (see DocumentRepository.checkCitationGate).',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}
