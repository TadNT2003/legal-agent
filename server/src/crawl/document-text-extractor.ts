import { Injectable } from '@nestjs/common';

export type ExtractionStatus = 'ok' | 'rejected' | 'error';

/**
 * Stage A always downloads the raw file bytes itself before calling this
 * port (see server/src/text-extraction/document-download.service.ts) —
 * never a bare URL — because a signed download URL (e.g. congbao's
 * short-lived, page-render-scoped token) can expire before a second process
 * gets around to fetching it. `citation`/`title`/`sourceUrl` carry the
 * document's identity through to document-processor's own reject/error logging and
 * versioning, which the old URL-only contract had no room for at all.
 */
export interface DocumentTextExtractionInput {
  citation: string;
  title: string;
  sourceUrl: string;
  localFilePaths: string[];
}

export interface ExtractedDocumentText {
  fullText: string | null;
  extractionMethod: string | null;
  /**
   * `ok` — trust `fullText`. `rejected` — document-processor finished but the content
   * is untrustworthy (seal covers content, non-standard structure, RTF) —
   * `reason` is document-processor's own reject reason, not re-derived here. `error` —
   * document-processor didn't finish (timeout/network) — an operational failure, a
   * retry candidate, not a quality verdict. See
   * docs/proposal/scraping-pipeline-stage-a-design.md §3 for the full
   * reject/error split — Stage A never re-evaluates either judgment, it
   * only logs it and skips indexing on anything but `ok`.
   */
  status: ExtractionStatus;
  /** document-processor's own reject/error reason — null only when status is 'ok'. */
  reason: string | null;
  /** Per-page extraction method (plain/OCR/VLM) — lets a caller detect a
   * cloud-VLM silent content-filter drop (an empty page with no error) even
   * though document-processor's own local-VLM setup makes that risk low today. Empty
   * when document-processor doesn't report page-level detail. */
  pageProvenance: Array<{ page: number; method: string }>;
}

/**
 * The pluggable "document processing tool" the vanban.chinhphu.vn side of
 * crawl/ is a skeleton for, and — since Phase 4 of
 * docs/plan/stage-a-implementation-plan.md — the vbpl.vn Gate 2 fallback and
 * any future congbao fallback also depend on. vanban.chinhphu.vn, unlike
 * vbpl.vn, exposes no server-rendered full text — only downloadable
 * PDF/DOC/RTF attachments (see chinhphu-document.interface.ts) — so
 * producing a document_node tree for a chinhphu-sourced document requires
 * first running those attachments through an OCR/VLM extraction step. That
 * step is a separate Python/FastAPI service ("document-processor") reached over HTTP —
 * see server/src/text-extraction/document-processor-text-extractor.service.ts,
 * the real provider, and server/src/job-queue/document-processor-handoff-queue.service.ts,
 * which wraps it with retry/backoff on a dedicated BullMQ queue. Swap the
 * DOCUMENT_TEXT_EXTRACTOR provider in crawl.module.ts for a different
 * implementation if document-processor's own transport ever changes.
 */
export interface DocumentTextExtractor {
  extractText(
    input: DocumentTextExtractionInput,
  ): Promise<ExtractedDocumentText>;
}

export const DOCUMENT_TEXT_EXTRACTOR = Symbol('DOCUMENT_TEXT_EXTRACTOR');

@Injectable()
export class NullDocumentTextExtractor implements DocumentTextExtractor {
  extractText(
    input: DocumentTextExtractionInput,
  ): Promise<ExtractedDocumentText> {
    void input;
    return Promise.resolve({
      fullText: null,
      extractionMethod: null,
      status: 'ok',
      reason: null,
      pageProvenance: [],
    });
  }
}
