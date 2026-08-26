import {
  BadGatewayException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { readFile } from 'fs/promises';
import { basename } from 'path';
import type {
  DocumentTextExtractionInput,
  DocumentTextExtractor,
  ExtractedDocumentText,
  ExtractionStatus,
} from '../crawl/document-text-extractor';
import { stageBConfig } from './stage-b.config';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface StageBSubmitResponse {
  jobId: string;
}

interface StageBStatusResponse {
  status: 'pending' | 'processing' | ExtractionStatus;
  fullText: string | null;
  extractionMethod: string | null;
  reason: string | null;
  pageProvenance: Array<{ page: number; method: string }>;
}

const TERMINAL_STATUSES = new Set<StageBStatusResponse['status']>([
  'ok',
  'rejected',
  'error',
]);

/**
 * The real DOCUMENT_TEXT_EXTRACTOR provider — POSTs the already-downloaded
 * local files (see document-download.service.ts) plus the document's
 * metadata to the separate Stage B service, then polls its job-status
 * endpoint until a terminal status or this service's own timeout. Stage
 * B's own internal per-page classify/extract/normalize/parse pipeline is
 * out of scope here (see
 * docs/proposal/scraping-pipeline-stage-a-design.md) — this class only
 * implements Stage A's half of the boundary: submit raw files in, get
 * normalized text + a status out.
 *
 * Used directly by stage-b-handoff-worker.ts inside its BullMQ job handler
 * — never injected under the DOCUMENT_TEXT_EXTRACTOR token itself, since
 * that token is bound to the queue-wrapped StageBHandoffQueueService
 * instead (see stage-b-handoff-queue.module.ts) so callers get retry/
 * backoff for free without knowing this class exists.
 */
@Injectable()
export class StageBDocumentTextExtractorService implements DocumentTextExtractor {
  private readonly logger = new Logger(StageBDocumentTextExtractorService.name);

  constructor(
    @Inject(stageBConfig.KEY)
    private readonly config: ConfigType<typeof stageBConfig>,
  ) {}

  async extractText(
    input: DocumentTextExtractionInput,
  ): Promise<ExtractedDocumentText> {
    const jobId = await this.submitJob(input);
    return this.pollUntilDone(jobId, input.citation);
  }

  private async submitJob(input: DocumentTextExtractionInput): Promise<string> {
    const form = new FormData();
    form.set('citation', input.citation);
    form.set('title', input.title);
    form.set('sourceUrl', input.sourceUrl);
    for (const filePath of input.localFilePaths) {
      const buffer = await readFile(filePath);
      form.append('files', new Blob([buffer]), basename(filePath));
    }

    let res: Response;
    try {
      res = await fetch(`${this.config.baseUrl}/extract`, {
        method: 'POST',
        body: form,
      });
    } catch (err) {
      throw new BadGatewayException(
        `Failed to submit Stage B extraction job for "${input.citation}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!res.ok) {
      throw new BadGatewayException(
        `Stage B rejected the extraction request for "${input.citation}": HTTP ${res.status}`,
      );
    }
    const body = (await res.json()) as StageBSubmitResponse;
    return body.jobId;
  }

  private async pollUntilDone(
    jobId: string,
    citation: string,
  ): Promise<ExtractedDocumentText> {
    const deadline = Date.now() + this.config.timeoutMs;
    while (Date.now() < deadline) {
      const res = await fetch(`${this.config.baseUrl}/extract/${jobId}`);
      if (!res.ok) {
        throw new BadGatewayException(
          `Stage B status check failed for job ${jobId} ("${citation}"): HTTP ${res.status}`,
        );
      }
      const body = (await res.json()) as StageBStatusResponse;
      if (TERMINAL_STATUSES.has(body.status)) {
        return {
          fullText: body.fullText,
          extractionMethod: body.extractionMethod,
          status: body.status as ExtractionStatus,
          reason: body.reason,
          pageProvenance: body.pageProvenance,
        };
      }
      await sleep(this.config.pollIntervalMs);
    }
    this.logger.warn(
      `Stage B did not finish job ${jobId} ("${citation}") within ${this.config.timeoutMs}ms`,
    );
    return {
      fullText: null,
      extractionMethod: null,
      status: 'error',
      reason: `Stage B did not finish within ${this.config.timeoutMs}ms`,
      pageProvenance: [],
    };
  }
}
