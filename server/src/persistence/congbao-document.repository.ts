import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { eq, sql } from 'drizzle-orm';
import type { ParsedCongbaoDocument } from '../crawl/congbao-document.interface';
import { parseVbplDate } from '../crawl/vbpl.parser';
import { DRIZZLE, type DrizzleDb } from './db.module';
import { document } from './schema';
import { DocumentRepository } from './document.repository';

function computeCongbaoContentVersion(parsed: ParsedCongbaoDocument): string {
  const hash = createHash('sha256');
  // The source's own text, not the normalized one: content_version tracks
  // whether congbao changed the document. A normalization-rule change is
  // applied to stored documents explicitly (POST /sync/text/renormalize),
  // not by a re-scrape looking like a content change.
  hash.update(parsed.textNormalization?.originalText ?? parsed.fullText ?? '');
  hash.update(parsed.attributes.citation);
  hash.update(parsed.title);
  hash.update(parsed.attributes.issuingBody);
  hash.update(parsed.attributes.signerName ?? '');
  hash.update(parsed.attributes.issuedDateRaw ?? '');
  hash.update(parsed.attributes.effectiveDateRaw ?? '');
  hash.update(parsed.attachmentFileUrls.join(','));
  return hash.digest('hex');
}

export interface CongbaoUpsertResult {
  documentId: string | null;
  changed: boolean;
  /** Set (and documentId left null) when the document was not persisted — see upsertDocument's citation-collision handling. */
  skippedReason?: string;
}

/**
 * Persistence for congbao.chinhphu.vn — deliberately separate from
 * DocumentRepository (vbpl.vn's own citation-collision/consolidation logic
 * is written specifically against vbpl.vn's data shape) and from
 * ChinhPhuDocumentRepository (vanban.chinhphu.vn's own supplementary-source
 * shape), same "two independent workflows" posture as the rest of this repo
 * — mirrors ChinhPhuDocumentRepository's structure closely. Reuses
 * DocumentRepository.resolveOrCreateIssuingBody (issuing_body is a shared
 * table with no source-specific meaning). This repository has no
 * relation-writing method of its own — congbao-crawl.service.ts used to call
 * DocumentRepository.upsertRelations directly for that (Phase 2's "one real
 * reuse point"), removed along with that whole deterministic write path once
 * Stage C (docs/plan/reference-extraction-plan.vi.md) became the sole source
 * of document_reference rows; congbao-crawl.service.ts now chains
 * ReferenceExtractionService instead, same as the other 2 sources.
 *
 * Citation-collision handling mirrors ChinhPhuDocumentRepository's
 * conservative default (never overwrites a citation another source already
 * holds) rather than vbpl.vn's disambiguate-and-split behavior — congbao
 * sits in the *middle* of the vbpl.vn -> congbao -> vanban.chinhphu.vn
 * fallback order (docs/proposal/congbao-source-evaluation.md's "Decision"
 * section), so which source's row should actually win a real collision is a
 * cross-source priority question for Phase 3's cascade orchestrator (Gate 0),
 * not something this repository decides on its own.
 *
 * Known, deliberately unaddressed risk (flagged, not fixed, in this phase):
 * congbao's own "Cơ quan ban hành" value is rendered ALL-CAPS in its DOM
 * (confirmed live, e.g. "CHÍNH PHỦ"), while vbpl.vn's convention is real
 * Vietnamese sentence case ("Chính phủ", confirmed via existing fixtures in
 * vbpl.parser.spec.ts). resolveOrCreateIssuingBody matches by exact string,
 * so an all-caps congbao value will not reuse an existing vbpl.vn-sourced
 * issuing_body row and will create a second, duplicate row for the same
 * real body instead. congbao-source-evaluation.md's own "Cross-source dedup
 * keys" section already flagged this as "not yet cross-checked... worth a
 * spot-check before relying on exact-match" — left as-is here rather than
 * attempting an incomplete Vietnamese-capitalization heuristic (tried and
 * discarded: naive per-word title-casing gets common multi-syllable names
 * like "Bộ Tư pháp"/"Ủy ban Thường vụ Quốc hội" wrong, since only some
 * syllables are capitalized per real Vietnamese institutional-name
 * convention, not every word).
 */
@Injectable()
export class CongbaoDocumentRepository {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly documentRepo: DocumentRepository,
  ) {}

  getDb(): DrizzleDb {
    return this.db;
  }

  /** See DocumentRepository.withTx's own doc comment — same mechanism, and rebinds documentRepo (resolveOrCreateIssuingBody) to the same tx too. */
  withTx(tx: DrizzleDb): CongbaoDocumentRepository {
    return new CongbaoDocumentRepository(tx, this.documentRepo.withTx(tx));
  }

  /**
   * `force` bypasses only the content-version no-op below (same narrow job
   * as DocumentRepository.upsertDocument's own `force` — see its doc
   * comment) — it never relaxes the citation-collision skip above, which is
   * a correctness guard, not a caching optimization.
   */
  async upsertDocument(
    parsed: ParsedCongbaoDocument,
    force = false,
  ): Promise<CongbaoUpsertResult> {
    const citation = parsed.attributes.citation;
    const contentVersion = computeCongbaoContentVersion(parsed);

    const existing = await this.db.query.document.findFirst({
      where: sql`${document.rawSource}->>'sourceUrl' = ${parsed.sourceUrl}`,
    });

    if (!existing) {
      // Any spelling of the citation counts (citation-equivalence.ts): congbao
      // writes "4/2023/NĐ-CP" where vanban.chinhphu.vn writes "04/2023/NĐ-CP".
      const byCitation =
        await this.documentRepo.findDocumentByEquivalentCitation(citation);
      if (byCitation) {
        return {
          documentId: null,
          changed: false,
          skippedReason: `citation "${citation}" already indexed (id ${byCitation.id}) — congbao.chinhphu.vn defers to whichever source already holds this citation; cross-source priority arbitration is the cascade orchestrator's job, not this repository's`,
        };
      }
    }

    if (!force && existing && existing.contentVersion === contentVersion) {
      return { documentId: existing.id, changed: false };
    }

    const enactedDate = parseVbplDate(parsed.attributes.issuedDateRaw);
    if (!enactedDate) {
      throw new Error(
        `Document ${citation} has no parseable "Ngày ban hành" — got "${parsed.attributes.issuedDateRaw}"`,
      );
    }

    const issuingBodyId = await this.documentRepo.resolveOrCreateIssuingBody(
      parsed.attributes.issuingBody,
    );

    const values = {
      citationId: citation,
      title: parsed.title,
      documentType: parsed.attributes.documentType,
      issuingBodyId,
      signerName: parsed.attributes.signerName,
      enactedDate,
      effectiveDate: parseVbplDate(parsed.attributes.effectiveDateRaw),
      // 'metadata_only' is exactly the case this column was designed for
      // (see document.schema.ts's own comment) — not expected in practice
      // for congbao (a genuine text-layer PDF is confirmed present for the
      // whole archive), but kept as a defensive fallback rather than assumed.
      indexScope: (parsed.fullText === null
        ? 'metadata_only'
        : 'full') as (typeof document.$inferInsert)['indexScope'],
      originalDocumentUrls: parsed.attachmentFileUrls,
      rawSource: {
        source: 'congbao.chinhphu.vn',
        fullText: parsed.fullText,
        extractionMethod: parsed.extractionMethod,
        originalText: parsed.textNormalization?.originalText ?? null,
        textNormalization: parsed.textNormalization
          ? {
              profile: parsed.textNormalization.profile,
              applied: parsed.textNormalization.applied,
            }
          : null,
        scrapedAt: new Date().toISOString(),
        sourceUrl: parsed.sourceUrl,
      },
      contentVersion,
    };

    if (existing) {
      await this.db
        .update(document)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(document.id, existing.id));
      return { documentId: existing.id, changed: true };
    }

    const [inserted] = await this.db
      .insert(document)
      .values(values)
      .returning({ id: document.id });
    return { documentId: inserted.id, changed: true };
  }
}
