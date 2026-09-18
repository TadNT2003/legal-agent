import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class RebuildNodesDto {
  @ApiProperty({
    description:
      "Document UUID whose document_node tree should be rebuilt from its stored raw_source.fullText — no network access. Immediately chains Stage C reference extraction if the rebuild succeeds (docs/plan/reference-extraction-plan.vi.md §6b/§3's ON DELETE decision).",
    example: 'bd76b9be-5fb6-45c4-9e32-5d16b7866445',
  })
  @IsString()
  documentId: string;
}
