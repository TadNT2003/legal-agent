import { ApiProperty } from '@nestjs/swagger';

export class RebuildNodesResponseDto {
  @ApiProperty({ description: 'Document UUID that was rebuilt.' })
  documentId: string;

  @ApiProperty({ description: 'Document citation ID.' })
  citationId: string;

  @ApiProperty({
    description:
      "Outcome of the document_node rebuild — mirrors DocumentNodeRepository.syncNodes's own outcome union. \"rejected\" means Gate 3 ('cấu trúc lạ') found zero Điều nodes; the pre-existing tree, if any, was already deleted by the CASCADE-on-source_node_id before this was detected (docs/plan/reference-extraction-plan.vi.md §3).",
    enum: ['synced', 'empty', 'rejected'],
  })
  nodeSyncOutcome: 'synced' | 'empty' | 'rejected';

  @ApiProperty({
    description:
      'Number of document_node rows written. Only set when nodeSyncOutcome is "synced".',
    required: false,
  })
  nodeCount?: number;

  @ApiProperty({
    description:
      'Signs that the rebuilt tree is bent (flagged-documents §36): a numbering restart at a number other than 1, or a Phụ lục holding the body\'s next Điều. The tree is written anyway. Only set when nodeSyncOutcome is "synced"; empty when nothing was found.',
    required: false,
    type: [String],
  })
  structureAnomalies?: string[];

  @ApiProperty({
    description:
      'Gate 3 rejection reason. Only set when nodeSyncOutcome is "rejected".',
    required: false,
  })
  rejectReason?: string;

  @ApiProperty({
    description:
      'Number of Stage C units processed by the reference extraction chained after a successful rebuild. Only set when nodeSyncOutcome is "synced" and Stage C did not throw.',
    required: false,
  })
  unitsProcessed?: number;

  @ApiProperty({
    description:
      'Number of new document_reference rows inserted by the reference extraction chained after a successful rebuild. Only set when nodeSyncOutcome is "synced" and Stage C did not throw.',
    required: false,
  })
  referencesInserted?: number;
}
