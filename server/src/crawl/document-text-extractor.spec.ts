import { NullDocumentTextExtractor } from './document-text-extractor';

describe('NullDocumentTextExtractor', () => {
  it('always resolves to a null fullText and status ok, regardless of input', async () => {
    const extractor = new NullDocumentTextExtractor();

    await expect(
      extractor.extractText({
        citation: '01/2025/QH15',
        title: 'Luật Test',
        sourceUrl: 'https://vbpl.vn/doc/1',
        localFilePaths: [],
      }),
    ).resolves.toEqual({
      fullText: null,
      extractionMethod: null,
      status: 'ok',
      reason: null,
      pageProvenance: [],
    });
    await expect(
      extractor.extractText({
        citation: '01/2025/QH15',
        title: 'Luật Test',
        sourceUrl: 'https://vbpl.vn/doc/1',
        localFilePaths: ['/tmp/a.pdf'],
      }),
    ).resolves.toEqual({
      fullText: null,
      extractionMethod: null,
      status: 'ok',
      reason: null,
      pageProvenance: [],
    });
  });
});
