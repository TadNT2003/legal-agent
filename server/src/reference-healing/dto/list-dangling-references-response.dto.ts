import { ApiProperty } from '@nestjs/swagger';
import { DANGLING_TAXONOMIES } from './list-dangling-references.dto';

export class DanglingReferenceItemDto {
  @ApiProperty({ description: 'UUID of the document_reference row.' })
  id: string;

  @ApiProperty({ nullable: true })
  sourceDocumentId: string | null;

  @ApiProperty({ nullable: true, description: 'Source document citation.' })
  sourceCitation: string | null;

  @ApiProperty({ nullable: true })
  sourceNodeId: string | null;

  @ApiProperty({ nullable: true })
  targetDocumentId: string | null;

  @ApiProperty({
    nullable: true,
    description: 'Target citation as Stage C extracted it.',
  })
  targetCitation: string | null;

  @ApiProperty()
  referenceType: string;

  @ApiProperty({ nullable: true })
  changeType: string | null;

  @ApiProperty()
  rawCitationText: string;

  @ApiProperty({ nullable: true, description: 'LLM confidence, 0–1.' })
  confidence: number | null;

  @ApiProperty({ description: 'ISO 8601 creation timestamp.' })
  createdAt: string;
}

export class ListDanglingReferencesResponseDto {
  @ApiProperty({ enum: DANGLING_TAXONOMIES })
  taxonomy: string;

  @ApiProperty({
    description: 'Total rows in this bucket matching the filters.',
  })
  total: number;

  @ApiProperty()
  limit: number;

  @ApiProperty()
  offset: number;

  @ApiProperty({ type: [DanglingReferenceItemDto] })
  items: DanglingReferenceItemDto[];
}
