import { ApiProperty } from '@nestjs/swagger';

export class FallbackSearchResponseDto {
  @ApiProperty({
    description:
      'Which source actually served the results: "vbpl.vn" when it had at least one match; "congbao.chinhphu.vn" only when vbpl.vn returned zero AND the keyword is citation-shaped (congbao has no free-text search); "vanban.chinhphu.vn" as the last resort when both of those miss (or vbpl.vn rejected the filters — see FallbackSearchService.tryVbplSearch).',
    enum: ['vbpl.vn', 'congbao.chinhphu.vn', 'vanban.chinhphu.vn'],
  })
  source: 'vbpl.vn' | 'congbao.chinhphu.vn' | 'vanban.chinhphu.vn';

  @ApiProperty({
    description:
      'The winning source\'s own native search result shape — GET /crawl/search\'s response shape when source is "vbpl.vn" (total/page/pageSize/items); { total, items: [{sourceUrl, citation}] } when source is "congbao.chinhphu.vn" (a thin shape — congbao discovery only ever resolves a URL, not full metadata); or { total, items, issuingBodyUnresolved } when source is "vanban.chinhphu.vn". Deliberately not unified into one lossy common shape.',
    type: 'object',
    additionalProperties: true,
  })
  result: Record<string, unknown>;
}
