import { BadGatewayException } from '@nestjs/common';
import { CongbaoListingClientService } from './congbao-listing-client.service';
import { REQUEST_USER_AGENT } from './constants';

const MOCK_CONFIG = {
  vbplBaseUrl: 'https://vbpl.vn',
  congbaoBaseUrl: 'https://congbao.chinhphu.vn',
  maxTier: 9,
  requestDelayMs: 0,
  headless: true,
  browserRecycleInterval: 20,
};

describe('CongbaoListingClientService', () => {
  let service: CongbaoListingClientService;

  beforeEach(() => {
    service = new CongbaoListingClientService(MOCK_CONFIG);
  });

  it('fetches page 1 with no trang-N suffix', async () => {
    const mockResponse = {
      ok: true,
      status: 200,
      text: jest.fn().mockResolvedValue('<html>page 1</html>'),
    } as unknown as Response;
    jest.spyOn(global, 'fetch').mockResolvedValue(mockResponse);

    const result = await service.fetchCategoryPage('nghi-dinh-l1', 1);

    expect(result).toBe('<html>page 1</html>');
    expect(global.fetch).toHaveBeenCalledWith(
      'https://congbao.chinhphu.vn/van-ban-dang-cong-bao/nghi-dinh-l1.htm',
      { headers: { 'User-Agent': REQUEST_USER_AGENT } },
    );
  });

  it('fetches page N>1 with the trang-N suffix', async () => {
    const mockResponse = {
      ok: true,
      status: 200,
      text: jest.fn().mockResolvedValue('<html>page 211</html>'),
    } as unknown as Response;
    jest.spyOn(global, 'fetch').mockResolvedValue(mockResponse);

    await service.fetchCategoryPage('nghi-dinh-l1', 211);

    expect(global.fetch).toHaveBeenCalledWith(
      'https://congbao.chinhphu.vn/van-ban-dang-cong-bao/nghi-dinh-l1/trang-211.htm',
      { headers: { 'User-Agent': REQUEST_USER_AGENT } },
    );
  });

  it('throws BadGatewayException on a non-OK response', async () => {
    const mockResponse = {
      ok: false,
      status: 502,
      text: jest.fn().mockResolvedValue(''),
    } as unknown as Response;
    jest.spyOn(global, 'fetch').mockResolvedValue(mockResponse);

    await expect(service.fetchCategoryPage('nghi-dinh-l1', 1)).rejects.toThrow(
      BadGatewayException,
    );
  });
});
