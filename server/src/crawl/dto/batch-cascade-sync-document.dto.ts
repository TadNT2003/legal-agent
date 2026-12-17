import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { CascadeSyncDocumentDto } from './cascade-sync-document.dto';

export class BatchCascadeSyncDocumentDto {
  @ApiProperty({
    description:
      'Up to 100 citations to resolve and sync via the cascade, submitted as a background job.',
    type: [CascadeSyncDocumentDto],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CascadeSyncDocumentDto)
  citations: CascadeSyncDocumentDto[];
}
