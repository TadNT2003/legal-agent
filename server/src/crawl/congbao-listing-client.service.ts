import { BadGatewayException, Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { crawlConfig } from './crawl.config';
import { REQUEST_USER_AGENT } from './constants';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Plain-HTTP client for congbao.chinhphu.vn's category-listing pages —
 * deliberately separate from CongbaoClientService (Playwright-based, needed
 * only for the document-detail page's async-populated relations panel).
 * Category listings are a completely different concern: confirmed live
 * (docs/proposal/congbao-source-evaluation.md) to serve over plain GET with
 * no JS needed, same latency at page 265 of 265 as page 1 — mirrors this
 * codebase's existing browser-vs-plain-HTTP split (VbplClientService vs.
 * VbplSitemapService; VanBanChinhPhuClientService is all-plain-fetch
 * already).
 */
@Injectable()
export class CongbaoListingClientService {
  private lastRequestAt = 0;

  constructor(
    @Inject(crawlConfig.KEY)
    private readonly config: ConfigType<typeof crawlConfig>,
  ) {}

  private async throttle(): Promise<void> {
    const elapsed = Date.now() - this.lastRequestAt;
    if (elapsed < this.config.requestDelayMs) {
      await sleep(this.config.requestDelayMs - elapsed);
    }
    this.lastRequestAt = Date.now();
  }

  /** Page 1 is `/van-ban-dang-cong-bao/{typeSlug}.htm`; page N>1 is `.../trang-{N}.htm`. */
  async fetchCategoryPage(typeSlug: string, page: number): Promise<string> {
    const url =
      page <= 1
        ? `${this.config.congbaoBaseUrl}/van-ban-dang-cong-bao/${typeSlug}.htm`
        : `${this.config.congbaoBaseUrl}/van-ban-dang-cong-bao/${typeSlug}/trang-${page}.htm`;

    await this.throttle();
    const res = await fetch(url, {
      headers: { 'User-Agent': REQUEST_USER_AGENT },
    });
    if (!res.ok) {
      throw new BadGatewayException(
        `Failed to load congbao category page ${url}: HTTP ${res.status}`,
      );
    }
    return res.text();
  }
}
