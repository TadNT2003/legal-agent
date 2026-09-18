import { ApiProperty } from '@nestjs/swagger';

export class ReExtractLlmRefsResponseDto {
  @ApiProperty({ description: 'Document UUID that was re-extracted.' })
  documentId: string;

  @ApiProperty({ description: 'Document citation ID.' })
  citationId: string;

  @ApiProperty({
    description:
      'Number of Điều/can_cu units the document_node tree was rolled up into and sent to the LLM, one call each.',
  })
  unitsProcessed: number;

  @ApiProperty({
    description:
      'Number of new document_reference rows inserted (extraction_method: llm).',
  })
  referencesInserted: number;
}
