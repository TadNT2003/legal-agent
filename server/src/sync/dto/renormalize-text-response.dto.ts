import { ApiProperty } from '@nestjs/swagger';
import { RebuildNodesResponseDto } from './rebuild-nodes-response.dto';

export type RenormalizeTextOutcome =
  'renormalized' | 'would_change' | 'unchanged' | 'skipped';

export class RenormalizeTextResultDto {
  @ApiProperty({ description: 'Document UUID.' })
  documentId: string;

  @ApiProperty({ description: 'Document citation ID.' })
  citationId: string;

  @ApiProperty({
    description:
      '"renormalized": the stored fullText was replaced and the node tree rebuilt (Stage C re-run). "would_change": dryRun, and the stored fullText differs from what the current rules produce. "unchanged": the stored fullText already matches. "skipped": see reason.',
    enum: ['renormalized', 'would_change', 'unchanged', 'skipped'],
  })
  outcome: RenormalizeTextOutcome;

  @ApiProperty({
    description:
      'Why the document was skipped: no stored original text/profile, or the re-normalized text would fail Gate 3 (0 Điều nodes), in which case nothing is written.',
    required: false,
  })
  reason?: string;

  @ApiProperty({
    description: 'Normalization profile applied.',
    required: false,
  })
  profile?: string;

  @ApiProperty({
    description: 'Line count of the stored fullText before / after.',
    required: false,
  })
  lines?: { before: number; after: number };

  @ApiProperty({
    description:
      "The profile's per-step change counts on the original text (see LegalTextNormalizationCounts).",
    required: false,
  })
  applied?: Record<string, number>;

  @ApiProperty({
    description:
      'The node rebuild + Stage C result, when outcome is "renormalized".',
    required: false,
    type: RebuildNodesResponseDto,
  })
  rebuild?: RebuildNodesResponseDto;
}

export class RenormalizeTextResponseDto {
  @ApiProperty({ type: [RenormalizeTextResultDto] })
  results: RenormalizeTextResultDto[];
}
