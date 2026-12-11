import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class HealDocumentLevelDto {
  @ApiPropertyOptional({
    description:
      'Only heal references whose target_citation is exactly this citation ' +
      '(e.g. right after syncing that document). Omit to sweep every ' +
      'healable dangling reference.',
    example: '45/2019/QH14',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  citation?: string;
}
