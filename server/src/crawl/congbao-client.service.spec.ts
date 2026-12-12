jest.mock('playwright', () => ({
  chromium: {
    launch: jest.fn(),
  },
}));
jest.mock('mammoth', () => ({
  extractRawText: jest.fn(),
}));
jest.mock('pdf-parse', () => ({
  PDFParse: jest.fn(),
}));
jest.mock('jszip', () => ({
  loadAsync: jest.fn(),
}));

import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { chromium } from 'playwright';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import JSZip from 'jszip';
import { CongbaoClientService } from './congbao-client.service';

const MOCK_CONFIG = {
  vbplBaseUrl: 'https://vbpl.vn',
  congbaoBaseUrl: 'https://congbao.chinhphu.vn',
  maxTier: 9,
  requestDelayMs: 0,
  headless: true,
  browserRecycleInterval: 20,
};

function createMockResponse(ok = true, status = ok ? 200 : 502) {
  return { ok: () => ok, status: () => status };
}

function createMockPage() {
  return {
    goto: jest.fn().mockResolvedValue(createMockResponse()),
    evaluate: jest.fn(),
    waitForSelector: jest.fn().mockResolvedValue({}),
    waitForTimeout: jest.fn().mockResolvedValue(void 0),
    close: jest.fn().mockResolvedValue(void 0),
  };
}

function createMockBrowser() {
  const mockContext: any = {
    newPage: jest.fn(),
    close: jest.fn().mockResolvedValue(void 0),
  };
  const mockBrowser: any = {
    newContext: jest.fn().mockResolvedValue(mockContext),
    close: jest.fn().mockResolvedValue(void 0),
  };
  return { mockBrowser, mockContext };
}

const PAGE_DATA = {
  title: 'Nghị định số 58/2014/NĐ-CP quy định...',
  attributes: [
    { label: 'Loại văn bản', value: 'Nghị định' },
    { label: 'Số, ký hiệu', value: '58/2014/NĐ-CP' },
  ],
  relations: [{ categoryLabel: 'Văn bản căn cứ', entries: [] }],
  downloadLinks: [] as Array<{ href: string; fileName: string }>,
};

describe('CongbaoClientService', () => {
  let service: CongbaoClientService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new CongbaoClientService(MOCK_CONFIG);
    (JSZip.loadAsync as jest.Mock).mockResolvedValue({ files: {} });
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      arrayBuffer: async () => new ArrayBuffer(8),
    } as Response);
  });

  describe('assertTrustedDocumentUrl', () => {
    it('accepts a valid congbao.chinhphu.vn URL', () => {
      const url = service.assertTrustedDocumentUrl(
        'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
      );
      expect(url.hostname).toBe('congbao.chinhphu.vn');
    });

    it('rejects a non-https URL', () => {
      expect(() =>
        service.assertTrustedDocumentUrl(
          'http://congbao.chinhphu.vn/van-ban/x.htm',
        ),
      ).toThrow('Only https://congbao.chinhphu.vn URLs are accepted');
    });

    it('rejects a different host', () => {
      expect(() =>
        service.assertTrustedDocumentUrl('https://evil.com/phish'),
      ).toThrow('Only https://congbao.chinhphu.vn URLs are accepted');
    });

    it('rejects an invalid URL string', () => {
      expect(() => service.assertTrustedDocumentUrl('not-a-url')).toThrow(
        'Not a valid URL',
      );
    });
  });

  describe('fetchDocumentPage', () => {
    it('returns raw page data with fullText null when no download link is found', async () => {
      const { mockBrowser, mockContext } = createMockBrowser();
      const mockPage = createMockPage();
      (chromium.launch as jest.Mock).mockResolvedValue(mockBrowser);
      (mockContext.newPage as jest.Mock).mockResolvedValue(mockPage);
      mockPage.evaluate.mockResolvedValueOnce(PAGE_DATA);

      const result = await service.fetchDocumentPage(
        'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
      );

      expect(result.title).toBe(PAGE_DATA.title);
      expect(result.attributes).toEqual(PAGE_DATA.attributes);
      expect(result.relations).toEqual(PAGE_DATA.relations);
      expect(result.fullText).toBeNull();
      expect(result.extractionMethod).toBeNull();
      expect(result.attachmentFileUrls).toEqual([]);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('prefers the DOCX download and extracts via mammoth when both DOCX and PDF are present', async () => {
      const { mockBrowser, mockContext } = createMockBrowser();
      const mockPage = createMockPage();
      (chromium.launch as jest.Mock).mockResolvedValue(mockBrowser);
      (mockContext.newPage as jest.Mock).mockResolvedValue(mockPage);
      mockPage.evaluate.mockResolvedValueOnce({
        ...PAGE_DATA,
        downloadLinks: [
          {
            href: 'https://g7.cdnchinhphu.vn/api/download/stream?Url=abc&file_name=x.docx',
            fileName: 'x.docx',
          },
          {
            href: 'https://g7.cdnchinhphu.vn/api/download/stream?Url=abc&file_name=x.pdf',
            fileName: 'x.pdf',
          },
        ],
      });
      (mammoth.extractRawText as jest.Mock).mockResolvedValue({
        value: 'Điều 1. Test\n',
        messages: [],
      });

      const result = await service.fetchDocumentPage(
        'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
      );

      expect(global.fetch).toHaveBeenCalledWith(
        'https://g7.cdnchinhphu.vn/api/download/stream?Url=abc&file_name=x.docx',
        expect.anything(),
      );
      expect(mammoth.extractRawText).toHaveBeenCalled();
      expect(result.fullText).toBe('Điều 1. Test\n');
      expect(result.extractionMethod).toBe('docx');
      expect(result.textNormalization).toBeNull();
      expect(result.attachmentFileUrls).toHaveLength(2);
    });

    it('falls back to the PDF download and normalizes it with the congbao-pdf profile', async () => {
      const { mockBrowser, mockContext } = createMockBrowser();
      const mockPage = createMockPage();
      (chromium.launch as jest.Mock).mockResolvedValue(mockBrowser);
      (mockContext.newPage as jest.Mock).mockResolvedValue(mockPage);
      mockPage.evaluate.mockResolvedValueOnce({
        ...PAGE_DATA,
        downloadLinks: [
          {
            href: 'https://g7.cdnchinhphu.vn/api/download/stream?Url=abc&file_name=x.pdf',
            fileName: 'x.pdf',
          },
        ],
      });
      const destroy = jest.fn().mockResolvedValue(undefined);
      (PDFParse as unknown as jest.Mock).mockImplementation(() => ({
        getText: jest.fn().mockResolvedValue({
          pages: [
            {
              num: 1,
              text: 'Điều 1. Test\n1. Nội dung bị ngắt\nCÔNG BÁO/Số 631 + 632/Ngày 30-6-2014 \t3',
            },
            {
              num: 2,
              text: '4 \tCÔNG BÁO/Số 631 + 632/Ngày 30-6-2014\nsang trang sau.\nĐiều 2. Test',
            },
          ],
        }),
        destroy,
      }));

      const result = await service.fetchDocumentPage(
        'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
      );

      expect(result.extractionMethod).toBe('pdf');
      expect(result.fullText).toBe(
        'Điều 1. Test\n1. Nội dung bị ngắt sang trang sau.\nĐiều 2. Test',
      );
      expect(result.textNormalization).toMatchObject({
        profile: 'congbao-pdf',
        originalText:
          'Điều 1. Test\n1. Nội dung bị ngắt\nCÔNG BÁO/Số 631 + 632/Ngày 30-6-2014 \t3\n4 \tCÔNG BÁO/Số 631 + 632/Ngày 30-6-2014\nsang trang sau.\nĐiều 2. Test',
        applied: { congbaoRunningHeadersStripped: 2, hardWrapsReflowed: 1 },
      });
      expect(destroy).toHaveBeenCalled();
    });

    it('uses the PDF instead when the DOCX text parses to 0 Điều (auto-numbered headings, §32)', async () => {
      const { mockBrowser, mockContext } = createMockBrowser();
      const mockPage = createMockPage();
      (chromium.launch as jest.Mock).mockResolvedValue(mockBrowser);
      (mockContext.newPage as jest.Mock).mockResolvedValue(mockPage);
      mockPage.evaluate.mockResolvedValueOnce({
        ...PAGE_DATA,
        downloadLinks: [
          {
            href: 'https://g7.cdnchinhphu.vn/api/download/stream?Url=abc&file_name=x.docx',
            fileName: 'x.docx',
          },
          {
            href: 'https://g7.cdnchinhphu.vn/api/download/stream?Url=abc&file_name=x.pdf',
            fileName: 'x.pdf',
          },
        ],
      });
      // Word auto-numbering dropped "Điều 1." — only the heading title is left.
      (mammoth.extractRawText as jest.Mock).mockResolvedValue({
        value:
          'Căn cứ Luật Lâm nghiệp;\n Sửa đổi, bổ sung Điều 9\n1. Nội dung.\n',
        messages: [],
      });
      (PDFParse as unknown as jest.Mock).mockImplementation(() => ({
        getText: jest.fn().mockResolvedValue({
          pages: [
            { num: 1, text: 'Điều 1. Sửa đổi, bổ sung Điều 9\n1. Nội dung.' },
          ],
        }),
        destroy: jest.fn().mockResolvedValue(undefined),
      }));

      const result = await service.fetchDocumentPage(
        'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
      );

      expect(global.fetch).toHaveBeenCalledWith(
        'https://g7.cdnchinhphu.vn/api/download/stream?Url=abc&file_name=x.pdf',
        expect.anything(),
      );
      expect(result.extractionMethod).toBe('pdf');
      expect(result.fullText).toBe(
        'Điều 1. Sửa đổi, bổ sung Điều 9\n1. Nội dung.',
      );
    });

    it('strips NUL characters from PDF text, which Postgres cannot store (§32)', async () => {
      const { mockBrowser, mockContext } = createMockBrowser();
      const mockPage = createMockPage();
      (chromium.launch as jest.Mock).mockResolvedValue(mockBrowser);
      (mockContext.newPage as jest.Mock).mockResolvedValue(mockPage);
      mockPage.evaluate.mockResolvedValueOnce({
        ...PAGE_DATA,
        downloadLinks: [
          {
            href: 'https://g7.cdnchinhphu.vn/api/download/stream?Url=abc&file_name=x.pdf',
            fileName: 'x.pdf',
          },
        ],
      });
      (PDFParse as unknown as jest.Mock).mockImplementation(() => ({
        getText: jest.fn().mockResolvedValue({
          pages: [{ num: 1, text: 'Điều 1. Test\nCông đoạn 5\n\u0000' }],
        }),
        destroy: jest.fn().mockResolvedValue(undefined),
      }));

      const result = await service.fetchDocumentPage(
        'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
      );

      expect(result.fullText).not.toContain('\u0000');
      expect(result.textNormalization?.originalText).not.toContain('\u0000');
    });

    it('refuses to download from an unexpected file host', async () => {
      const { mockBrowser, mockContext } = createMockBrowser();
      const mockPage = createMockPage();
      (chromium.launch as jest.Mock).mockResolvedValue(mockBrowser);
      (mockContext.newPage as jest.Mock).mockResolvedValue(mockPage);
      mockPage.evaluate.mockResolvedValueOnce({
        ...PAGE_DATA,
        downloadLinks: [{ href: 'https://evil.com/x.pdf', fileName: 'x.pdf' }],
      });

      await expect(
        service.fetchDocumentPage(
          'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
        ),
      ).rejects.toThrow(BadGatewayException);
    });

    it('rejects a non-congbao URL before ever launching a browser', async () => {
      await expect(
        service.fetchDocumentPage('https://evil.com/phish'),
      ).rejects.toThrow(BadRequestException);
      expect(chromium.launch).not.toHaveBeenCalled();
    });
  });
});
