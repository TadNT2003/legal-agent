import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { mkdir, writeFile } from 'fs/promises';
import { join } from 'path';
import { buildFilename, buildLawFolderName } from '../download/filename.util';
import { documentProcessorConfig } from './document-processor.config';

/**
 * Minimal shape this service needs from a source's own client — satisfied
 * structurally by both VbplClientService.fetchFile and
 * VanBanChinhPhuClientService.fetchFile without either needing to depend on
 * this module.
 */
export interface FileFetcher {
  fetchFile(url: string): Promise<Response>;
}

/**
 * Downloads every raw file for one document into a flat per-document folder
 * under `temp/` (project root, sibling to `laws/`/`docs/`/`server/` — NOT
 * the same directory laws/ uses, and not split into laws/'s 14 tiers) —
 * see docs/proposal/scraping-pipeline-stage-a-design.md §5. Stage A always
 * fetches bytes itself before handing off to document-processor, never a bare URL: a
 * short-lived signed download URL (e.g. congbao's, regenerated per page
 * render) would expire before a second process got around to fetching it,
 * and vbpl.vn's/vanban's more stable URLs are downloaded the same way for
 * consistency.
 */
@Injectable()
export class DocumentDownloadService {
  private readonly logger = new Logger(DocumentDownloadService.name);

  constructor(
    @Inject(documentProcessorConfig.KEY)
    private readonly config: ConfigType<typeof documentProcessorConfig>,
  ) {}

  async downloadAll(
    citation: string,
    title: string,
    fileUrls: string[],
    fetcher: FileFetcher,
  ): Promise<string[]> {
    if (fileUrls.length === 0) return [];

    const folder = join(
      this.config.tempDir,
      buildLawFolderName(citation, title),
    );
    await mkdir(folder, { recursive: true });

    const localPaths: string[] = [];
    for (let i = 0; i < fileUrls.length; i++) {
      const url = fileUrls[i];
      const response = await fetcher.fetchFile(url);
      const buffer = Buffer.from(await response.arrayBuffer());
      const filename = buildFilename(citation, title, url, i, fileUrls.length);
      const localPath = join(folder, filename);
      await writeFile(localPath, buffer);
      this.logger.log(
        `Downloaded ${url} -> ${localPath} (${buffer.length} bytes)`,
      );
      localPaths.push(localPath);
    }
    return localPaths;
  }
}
