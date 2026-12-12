import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
} from 'class-validator';

export class RenormalizeTextDto {
  @ApiProperty({
    description:
      'Documents to re-normalize. Required unless dryRun is true; omitted with dryRun, every document that stored its original text (raw_source.originalText) is checked. At most 50 per request, since each changed document re-runs Stage C.',
    required: false,
    type: [String],
    example: ['bd76b9be-5fb6-45c4-9e32-5d16b7866445'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  documentIds?: string[];

  @ApiProperty({
    description:
      'Report what would change without writing anything — use it to see which stored documents a normalization-rule change affects before applying it.',
    required: false,
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}
