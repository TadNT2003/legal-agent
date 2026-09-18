import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class ReExtractLlmRefsDto {
  @ApiProperty({
    description:
      'Document UUID to re-run Stage C (LLM) reference extraction for. Requires the document to already have a document_node tree (index_scope: full).',
    example: 'bd76b9be-5fb6-45c4-9e32-5d16b7866445',
  })
  @IsString()
  documentId: string;
}
