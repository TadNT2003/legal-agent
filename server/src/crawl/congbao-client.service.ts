import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Browser, BrowserContext, chromium, Page } from 'playwright';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import {
  normalizeLegalText,
  StoredTextNormalization,
} from '../text-normalization/legal-text-normalizer';
import { crawlConfig } from './crawl.config';
import { countDieuNodes, parseDocumentBody } from './document-node.parser';
import {
  CONGBAO_FILE_HOST,
  CONGBAO_HOST,
  REQUEST_USER_AGENT,
} from './constants';
import type {
  RawCongbaoAttributeEntry,
  RawCongbaoPage,
  RawCongbaoRelationSection,
} from './congbao-document.interface';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface RawDownloadLink {
  href: string;
  fileName: string;
}

interface RawCongbaoPageData {
  title: string;
  attributes: RawCongbaoAttributeEntry[];
  relations: RawCongbaoRelationSection[];
  downloadLinks: RawDownloadLink[];
}

/**
 * congbao's real DOCX files use backslash path separators for several zip
 * entries (`word\document.xml`, `customXml\_rels\item1.xml.rels`) instead of
 * the OOXML-spec-mandated forward slash — confirmed live on Nghị định
 * 302/2026/NĐ-CP's real download: JSZip (mammoth's own zip reader) lists the
 * entry as `word\document.xml` verbatim, so mammoth's own part-resolution
 * (which looks for `word/document.xml` via `_rels/.rels`) fails with
 * "Could not find main document part" even though the file is a completely
 * valid, non-corrupt archive (confirmed separately via `unzip -l`). Only the
 * entries touched by whatever internal Windows tool congbao's CMS uses to
 * package these carry backslashes — the digitally-signed `_rels`/
 * `_xmlsignatures` parts already use forward slashes — so this repackages
 * just the affected entries under normalized names before handing the
 * buffer to mammoth. Confirmed live this fixes extraction (re-verified
 * against the same real document: clean "Chương I / Điều 1..." text out).
 */
async function normalizeDocxPathSeparators(buffer: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buffer);
  const names = Object.keys(zip.files);
  let needsRepack = false;
  for (const name of names) {
    if (name.includes('\\')) {
      needsRepack = true;
      const normalized = name.split('\\').join('/');
      const content = await zip.files[name].async('nodebuffer');
      zip.file(normalized, content);
      zip.remove(name);
    }
  }
  if (!needsRepack) return buffer;
  return zip.generateAsync({ type: 'nodebuffer' });
}

/**
 * Postgres can't store U+0000 in text or jsonb ("unsupported Unicode escape
 * sequence"). Confirmed on 139/2018/NĐ-CP's congbao PDF: a NUL in a table's
 * text layer failed the document insert outright (flagged-documents §32).
 */
function stripNul(text: string): string {
  return text.split('\u0000').join('');
}

async function extractDocxText(buffer: Buffer): Promise<string> {
  const normalized = await normalizeDocxPathSeparators(buffer);
  const result = await mammoth.extractRawText({ buffer: normalized });
  return stripNul(result.value);
}

/**
 * A DOCX whose "Điều N." labels are Word auto-numbering loses them in
 * mammoth's raw text: the heading line keeps only its title. Confirmed on
 * 42/2026/NĐ-CP (Gate 3 rejected it with 0 Điều; flagged-documents §32).
 * The check is Gate 3's own (a trial parse finding any Điều); a plain
 * "Điều 1." search isn't enough, since that document's annexes carry
 * template decisions with their own numbered Điều.
 */
export function docxTextHasDieuHeadings(text: string): boolean {
  return countDieuNodes(parseDocumentBody(text)) > 0;
}

/**
 * congbao's PDF text layer is the printed page, line for line: it carries
 * congbao's injected "CÔNG BÁO/Số …" running header on every page and every
 * printed line-wrap. Both are cleaned up by the `congbao-pdf` normalization
 * profile (see text-normalization/legal-text-normalizer.ts). The extracted
 * text is kept too, so the profile can be re-applied when its rules change.
 */
async function extractPdfText(
  buffer: Buffer,
): Promise<{ text: string; normalization: StoredTextNormalization }> {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    const raw = stripNul(result.pages.map((p) => p.text).join('\n'));
    const normalized = normalizeLegalText(raw, 'congbao-pdf');
    return {
      text: normalized.text,
      normalization: {
        profile: 'congbao-pdf',
        originalText: raw,
        applied: normalized.applied,
      },
    };
  } finally {
    await parser.destroy();
  }
}

/**
 * Talks to congbao.chinhphu.vn, via a real (headless) browser — the
 * document detail page's "Lược đồ" (relations) panel is present in the DOM
 * shell on load but its actual entries populate via an async client-side
 * fetch shortly after (confirmed live: a plain `curl` sees the empty
 * `.popup__detail--luocdo` container but none of its category counts or
 * linked-document titles) — unlike its "Thuộc tính" (attributes) panel and
 * download links, which ARE present in the raw server-rendered HTML
 * (confirmed live via plain curl) and wouldn't strictly need a browser on
 * their own. One browser is used for the whole page rather than splitting
 * cheerio (attributes/links) from Playwright (relations) into two fetch
 * mechanisms for the same document.
 */
@Injectable()
export class CongbaoClientService implements OnModuleDestroy {
  private readonly logger = new Logger(CongbaoClientService.name);
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private documentsFetched = 0;

  // See VbplClientService's own doc comment on the equivalent field —
  // guards the shared browser/context/page against concurrent callers and
  // against a recycle tearing it down mid-use.
  private isProcessing = false;

  constructor(
    @Inject(crawlConfig.KEY)
    private readonly config: ConfigType<typeof crawlConfig>,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.closeBrowserResources();
  }

  private async closeBrowserResources(): Promise<void> {
    await this.page?.close().catch(() => undefined);
    await this.context?.close().catch(() => undefined);
    await this.browser?.close().catch(() => undefined);
  }

  private acquireLock(): void {
    if (this.isProcessing) {
      throw new ConflictException(
        'A congbao crawl operation is already in progress. Please wait for it to complete.',
      );
    }
    this.isProcessing = true;
  }

  private releaseLock(): void {
    this.isProcessing = false;
  }

  private async maybeRecycleBrowser(): Promise<void> {
    const shouldRecycle =
      this.documentsFetched > 0 &&
      this.documentsFetched >= this.config.browserRecycleInterval;
    if (!shouldRecycle) return;
    const count = this.documentsFetched;
    await this.resetPage();
    this.documentsFetched = 0;
    this.logger.log(`Recycled browser after ${count} documents`);
  }

  private async resetPage(): Promise<void> {
    await this.closeBrowserResources();
    this.browser = null;
    this.context = null;
    this.page = null;
  }

  assertTrustedDocumentUrl(url: string): URL {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadRequestException(`Not a valid URL: ${url}`);
    }
    if (parsed.protocol !== 'https:' || parsed.hostname !== CONGBAO_HOST) {
      throw new BadRequestException(
        `Only https://${CONGBAO_HOST} URLs are accepted, got: ${url}`,
      );
    }
    return parsed;
  }

  /** Loads one document detail page and returns the raw (uninterpreted) DOM extraction plus already-decoded full text. */
  async fetchDocumentPage(url: string): Promise<RawCongbaoPage> {
    this.assertTrustedDocumentUrl(url);
    await this.acquireLock();
    try {
      this.documentsFetched += 1;

      const page = await this.throttledGoto(url);
      const data = await page.evaluate(extractCongbaoPageData);

      const attachmentFileUrls = data.downloadLinks.map((l) => l.href);
      const { fullText, extractionMethod, textNormalization } =
        await this.downloadAndExtractText(data.downloadLinks);

      const result: RawCongbaoPage = {
        sourceUrl: url,
        title: data.title,
        attributes: data.attributes,
        relations: data.relations,
        fullText,
        extractionMethod,
        textNormalization,
        attachmentFileUrls,
      };

      await this.maybeRecycleBrowser();
      return result;
    } finally {
      this.releaseLock();
    }
  }

  /**
   * Prefers the DOCX/OOXML download when present (clean, structurally-
   * labeled text needing zero VLM/OCR — see congbao-source-evaluation.md) —
   * falls back to the PDF otherwise, which is confirmed to carry a genuine
   * digital text layer for the *entire* archive back to ~Dec 2010, not just
   * the DOCX-era tail. Legacy `.doc` (binary, pre-OOXML — congbao's own
   * ~2017-2020 archive years) is deliberately never preferred over the PDF:
   * no `.doc`-capable library is vendored in this codebase, and since the
   * PDF is always present and always genuinely extractable, reaching for a
   * `.doc` parser would only ever be an optimization, never a coverage gap.
   */
  private async downloadAndExtractText(links: RawDownloadLink[]): Promise<{
    fullText: string | null;
    extractionMethod: string | null;
    textNormalization: StoredTextNormalization | null;
  }> {
    const docx = links.find((l) => /\.docx$/i.test(l.fileName));
    const pdf = links.find((l) => /\.pdf$/i.test(l.fileName));
    const preferred = docx ?? pdf;
    if (!preferred) {
      return {
        fullText: null,
        extractionMethod: null,
        textNormalization: null,
      };
    }

    if (docx) {
      const text = await extractDocxText(await this.downloadFile(docx.href));
      if (!pdf || docxTextHasDieuHeadings(text)) {
        return {
          fullText: text,
          extractionMethod: 'docx',
          textNormalization: null,
        };
      }
      this.logger.warn(
        `DOCX text parses to 0 Điều (auto-numbered headings?), using the PDF instead: ${docx.fileName}`,
      );
    }
    const extracted = await extractPdfText(
      await this.downloadFile((pdf ?? preferred).href),
    );
    return {
      fullText: extracted.text,
      extractionMethod: 'pdf',
      textNormalization: extracted.normalization,
    };
  }

  /**
   * Plain HTTP GET against the signed download gateway — no browser needed
   * (confirmed live: the `Url={token}` gateway serves via Kestrel/.NET, no
   * Cloudflare, no JS challenge). The token is short-lived and page-render-
   * scoped (see congbao-source-evaluation.md) but doesn't require the
   * browser's own session/cookies to redeem, just the exact URL as scraped.
   */
  private async downloadFile(href: string): Promise<Buffer> {
    const url = new URL(href);
    if (url.hostname !== CONGBAO_FILE_HOST) {
      throw new BadGatewayException(
        `Refusing to download from unexpected host: ${url.hostname}`,
      );
    }
    // A bounded timeout, not just relying on the OS/socket default — a
    // hung connection here would otherwise block this method forever with
    // no way for a caller to recover.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    let response: Response;
    try {
      response = await fetch(href, {
        headers: { 'User-Agent': REQUEST_USER_AGENT },
        signal: controller.signal,
      });
    } catch (err) {
      throw new BadGatewayException(
        `Failed to download ${href}: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) {
      throw new BadGatewayException(
        `Failed to download ${href}: HTTP ${response.status}`,
      );
    }
    return Buffer.from(await response.arrayBuffer());
  }

  private async getPage(): Promise<Page> {
    if (this.page) return this.page;
    this.browser = await chromium.launch({ headless: this.config.headless });
    this.context = await this.browser.newContext({
      userAgent: REQUEST_USER_AGENT,
    });
    this.page = await this.context.newPage();
    return this.page;
  }

  /** Mirrors VbplClientService.withPageRetry exactly — see its own doc comment for why a single retry against a fresh browser/context/page, not an infinite loop, is the right resilience shape here. */
  private async withPageRetry<T>(
    description: string,
    attemptFn: (page: Page) => Promise<T>,
  ): Promise<T> {
    const page = await this.getPage();
    try {
      return await attemptFn(page);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `${description} failed (${message}) — recreating the browser page and retrying once`,
      );
      await this.resetPage();
      const freshPage = await this.getPage();
      try {
        return await attemptFn(freshPage);
      } catch (retryErr) {
        const retryMessage =
          retryErr instanceof Error ? retryErr.message : String(retryErr);
        throw new BadGatewayException(
          `${description} failed even after recreating the browser page: ${retryMessage}`,
        );
      }
    }
  }

  private async throttle(): Promise<void> {
    await sleep(this.config.requestDelayMs);
  }

  private async throttledGoto(url: string): Promise<Page> {
    await this.throttle();
    return this.withPageRetry(`Navigation to ${url}`, async (page) => {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
      if (!response || !response.ok()) {
        throw new Error(`HTTP ${response?.status() ?? 'unknown'}`);
      }
      // The relations modal is a real DOM node from page load (confirmed
      // live), but it's a click-to-open popup — CSS-hidden, not just
      // unrendered — until its "Lược đồ" trigger button is clicked. The
      // default `waitForSelector` state ('visible') times out against it
      // for exactly that reason; 'attached' is all that's needed here since
      // its contents are read via page.evaluate() below, not interacted
      // with as a real popup.
      await page.waitForSelector('.popup__detail--luocdo', {
        state: 'attached',
        timeout: 15000,
      });
      // The relations panel's container renders immediately, but its actual
      // category counts/linked-document titles populate via an async
      // client-side fetch shortly after (confirmed live — see this class's
      // own doc comment). No specific network response to await was
      // identified during reconnaissance, so — same idiom as
      // VbplClientService.fetchOriginalDocumentUrls's own "give the last one
      // a moment to actually land" wait — a short fixed delay is used
      // instead of a flaky `waitUntil: 'networkidle'`.
      await page.waitForTimeout(1500);
      return page;
    });
  }
}

// ---- page.evaluate() extraction function ----
// Runs inside the browser page, not in Node — kept dumb/uninterpreted on
// purpose; congbao.parser.ts (a plain, DI-free, unit-testable module) does
// all the actual parsing.

function extractCongbaoPageData(): RawCongbaoPageData {
  // congbao.chinhphu.vn's own page JS monkey-patches String.prototype.trim
  // with a broken implementation — confirmed live: even a plain string
  // literal's `.trim()` inside this page's context returns the input
  // unchanged. A manual regex-based trim, run inside page.evaluate() (so it
  // executes in the *page's* context, where the real .trim() is
  // unreachable), sidesteps it entirely. Used everywhere in this function
  // instead of `.trim()` — this is not optional/defensive, real label text
  // came back with un-stripped leading/trailing whitespace without it.
  const safeTrim = (s: string): string => s.replace(/^\s+|\s+$/g, '');

  const h1 = document.querySelector('h1.title');
  const title = h1 ? safeTrim(h1.textContent ?? '') : '';

  // .textContent, not .innerText, throughout this function: the "Thuộc
  // tính"/"Lược đồ" panels are real DOM nodes from page load but stay
  // CSS-hidden (display:none) until their trigger button is clicked (see
  // congbao-client.service.ts's own class doc comment) — .innerText is
  // layout-aware and returns empty/unreliable results for elements with no
  // rendered box, confirmed live (labels came back as bare whitespace).
  // .textContent ignores visibility entirely, which is exactly right here.
  const attributeRows = Array.from(
    document.querySelectorAll('.popup__detail--thuoctinh .table .row'),
  );
  const attributes = attributeRows
    .map((row) => {
      const nameEl = row.querySelector('.name');
      const valueEl = row.querySelector('.value');
      return {
        label: nameEl ? safeTrim(nameEl.textContent ?? '') : '',
        value: valueEl
          ? safeTrim((valueEl.textContent ?? '').replace(/\s+/g, ' '))
          : '',
      };
    })
    .filter((e) => e.label);

  const relationItems = Array.from(
    document.querySelectorAll('.popup__detail--luocdo .item--forr'),
  );
  const relations = relationItems
    .map((item) => {
      const labelEl = item.querySelector('.text-l');
      const labelClone = labelEl
        ? (labelEl.cloneNode(true) as HTMLElement)
        : null;
      labelClone?.querySelector('.number')?.remove();
      const categoryLabel = labelClone
        ? safeTrim((labelClone.textContent ?? '').replace(/\s+/g, ' '))
        : '';
      const entries = Array.from(
        item.querySelectorAll('.box--child-for .list > a'),
      )
        .map((a) => {
          const t = a.getAttribute('title');
          return t ? safeTrim(t) : '';
        })
        .filter(Boolean);
      return { categoryLabel, entries };
    })
    .filter((s) => s.categoryLabel);

  // The document's OWN downloads sit in the main section's option bar. Since
  // congbao's redesign the page also JS-loads a list of other documents
  // (`.item-newspaper`, 40 links on a typical page) carrying their own
  // a[data-file] links. A page-wide selector picked those up, and
  // downloadAndExtractText then extracted ANOTHER document's text
  // (law-index-flagged-documents.md §30). Outside the option bar, links in
  // any listing item are excluded.
  const ownLinks = document.querySelectorAll(
    '.box-section--main .box-option-right a[data-file]',
  );
  const linkElements =
    ownLinks.length > 0
      ? Array.from(ownLinks)
      : Array.from(document.querySelectorAll('a[data-file]')).filter(
          (a) => !a.closest('.item-newspaper, .item--vb'),
        );
  const downloadLinks = linkElements
    .map((a) => ({
      href: a.getAttribute('href') ?? '',
      fileName: a.getAttribute('data-file') ?? '',
    }))
    .filter((l) => l.href);

  return { title, attributes, relations, downloadLinks };
}
