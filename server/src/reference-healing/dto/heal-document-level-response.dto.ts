import { ApiProperty } from '@nestjs/swagger';

export class HealedReferenceItemDto {
  @ApiProperty({ description: 'UUID of the document_reference row.' })
  refId: string;

  @ApiProperty({
    description: 'Document that holds the reference.',
    nullable: true,
  })
  sourceDocumentId: string | null;

  @ApiProperty({ description: 'Document the reference now points at.' })
  targetDocumentId: string;

  @ApiProperty({ description: 'Citation the target was resolved from.' })
  targetCitation: string;

  @ApiProperty({ description: 'Reference type.' })
  referenceType: string;

  @ApiProperty({ description: 'Original citation text from the source.' })
  rawCitationText: string;

  @ApiProperty({
    enum: ['updated', 'merged'],
    description:
      "'updated': target_document_id filled in place. 'merged': an " +
      'equivalent resolved row already existed, so this dangling duplicate ' +
      'was deleted (refId no longer exists).',
  })
  outcome: 'updated' | 'merged';
}

export class HealDocumentLevelResponseDto {
  @ApiProperty({
    description:
      'Dangling references with a target_citation that were examined.',
  })
  scanned: number;

  @ApiProperty({
    description: 'References no longer dangling (updated + merged).',
  })
  healedReferences: number;

  @ApiProperty({
    description: 'Healed by filling target_document_id in place.',
  })
  updated: number;

  @ApiProperty({
    description: 'Healed by deleting a redundant dangling duplicate.',
  })
  merged: number;

  @ApiProperty({
    type: [String],
    description:
      'Source documents whose references changed. Healed rows still have ' +
      'target_node_id null; these are the documents a node-level heal ' +
      '(D2) would need to re-check.',
  })
  affectedSourceDocumentIds: string[];

  @ApiProperty({ type: [HealedReferenceItemDto] })
  healed: HealedReferenceItemDto[];
}
