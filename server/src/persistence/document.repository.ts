import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import Fuse from 'fuse.js';
import {
  and,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  or,
  sql,
  SQL,
} from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type {
  ParsedVbplDocument,
  VbplChangeType,
  VbplReferenceType,
  VbplRelation,
  VbplSearchFilters,
  VbplSearchResult,
} from '../crawl/vbpl-document.interface';
import {
  extractCitationFromTitle,
  extractVbplInternalId,
  parseVbplDate,
} from '../crawl/vbpl.parser';
import { foldDiacritics } from '../utils/text-normalize.util';
import { DRIZZLE, type DrizzleDb } from './db.module';
import { document, issuingBody, documentReference } from './schema';
import { documentNode } from './schema/document-node.schema';
import { sanitizeOrdinalForLtree } from './document-node.repository';

/** Same threshold as utils/document-matcher.ts's own findByTitleFuzzy — kept
 * in sync deliberately, not re-derived, since both apply Fuse.js over a
 * foldDiacritics-normalized title with the same "closest match" intent. */
const TITLE_MATCH_THRESHOLD = 0.4;

/** `eq()` never matches NULL — use this for columns (like changeType) that are legitimately nullable. */
function nullSafeEq(column: AnyPgColumn, value: string | null) {
  return value === null ? isNull(column) : eq(column, value);
}

/** Rough issuing-body-name -> tier proxy for the required, not-null
 * `authority_rank` column. vbpl.vn's attributes tab gives us the issuing
 * body's *name*, not a rank — this is a best-effort heuristic (lower =
 * higher authority, mirroring Điều 4's tier ordering), not a verified
 * mapping. Revisit once a real classifier is needed. */
function estimateAuthorityRank(issuingBodyName: string): number {
  const name = issuingBodyName.toLowerCase();
  if (name.includes('ủy ban thường vụ quốc hội')) return 3;
  if (name === 'quốc hội' || name.includes('quốc hội')) return 2;
  if (name.includes('chủ tịch nước')) return 4;
  if (name.includes('thủ tướng')) return 6;
  if (name === 'chính phủ' || name.includes('chính phủ')) return 5;
  if (name.includes('hội đồng thẩm phán')) return 7;
  // Ministries, TANDTC/VKSNDTC/Kiểm toán nhà nước thông tư-issuing bodies.
  return 8;
}

function computeContentVersion(parsed: ParsedVbplDocument): string {
  const hash = createHash('sha256');
  hash.update(parsed.fullText ?? '');
  hash.update(parsed.attributes.citation);
  hash.update(parsed.title);
  hash.update(parsed.attributes.issuingBody);
  hash.update(parsed.attributes.validityStatusRaw ?? '');
  hash.update(parsed.attributes.effectiveDateRaw ?? '');
  hash.update(parsed.attributes.expiryDateRaw ?? '');
  hash.update(parsed.originalDocumentUrls.join(','));
  return hash.digest('hex');
}

/** Matches citation patterns in body text: "104/2016/QH13", "78/2025/NĐ-CP", "03/2009/TT-BNG", "203/2025/QH15", "216-NQ-QHK4". */
const CITATION_RE =
  /\b(\d{1,3}\/\d{4}\/(?:[A-Z]{2,5}(?:-\d+)?-CP|TT-[A-Z]{2,5}|QH\d+|NQ-[A-ZĐ]{1,3}\d+|QĐ-[A-Z]{2,5}))\b/;
const CITATION_RE_GLOBAL = new RegExp(CITATION_RE.source, 'g');

const VALIDITY_STATUS_MAP: Record<
  string,
  (typeof document.$inferInsert)['status']
> = {
  'chưa có hiệu lực': 'chua_co_hieu_luc',
  'còn hiệu lực': 'con_hieu_luc',
  'hết hiệu lực toàn bộ': 'het_hieu_luc',
  'hết hiệu lực': 'het_hieu_luc',
  'hết hiệu lực một phần': 'het_hieu_luc_mot_phan',
  'ngưng hiệu lực': 'ngung_hieu_luc',
  'tạm ngưng hiệu lực': 'ngung_hieu_luc',
};

/**
 * Only "Chưa có hiệu lực" has been directly confirmed against the live site
 * so far (see the law-index plan's implementation-time task list) — the
 * other 4 mappings are the best-guess Vietnamese phrasing for
 * docs/schema/legal-agent.dbml's validity_status enum values, not yet
 * cross-checked against real documents. Throws rather than guessing further
 * on an unrecognized (but present) string, matching this codebase's existing
 * fail-loud-on-unclassifiable convention (see law-tier-classifier.ts) — but
 * `raw === null` (vbpl.vn's attributes tab has no "Tình trạng hiệu lực" row
 * at all, confirmed live on some very-recently-issued documents) maps to
 * `null` rather than throwing, since that's a known upstream data gap, not
 * an unrecognized value.
 */
function mapValidityStatus(
  raw: string | null,
): (typeof document.$inferInsert)['status'] {
  if (raw === null) return null;
  const normalized = raw.trim().toLowerCase();
  const mapped = VALIDITY_STATUS_MAP[normalized];
  if (!mapped) {
    throw new Error(
      `Unrecognized vbpl.vn "Tình trạng hiệu lực" value: "${raw}" — add it to VALIDITY_STATUS_MAP in document.repository.ts.`,
    );
  }
  return mapped;
}

/** Minimal shape upsertRelations actually needs — see that method's own doc comment. */
export interface RelationSource {
  relations: VbplRelation[];
}

export interface UpsertResult {
  documentId: string | null;
  changed: boolean;
  /** Set (and documentId left null) when the document was not persisted — see upsertDocument's citation-collision handling. */
  skippedReason?: string;
}

export interface CitationGateResult {
  blocked: boolean;
  /** Set only when blocked. */
  reason?: string;
}

/** See checkCitationGate's own doc comment for why this is narrower than "any non-con_hieu_luc status". */
const GATE0_BLOCKING_STATUSES = new Set<
  NonNullable<(typeof document.$inferSelect)['status']>
>(['het_hieu_luc', 'het_hieu_luc_mot_phan', 'ngung_hieu_luc']);

export interface ReferenceRow {
  id: string;
  sourceDocumentId: string | null;
  sourceCitationId: string | null;
  sourceTitle: string | null;
  targetDocumentId: string | null;
  targetCitationId: string | null;
  targetTitle: string | null;
  referenceType: string;
  changeType: string | null;
  rawCitationText: string;
  createdAt: string;
}

/** Shape written into document.rawSource on every upsert (see upsertDocument
 * below) — kept here so searchLocalDocuments can read it back without an
 * `any` cast. Deliberately holds no date fields: "Ngày hết hiệu lực" now has
 * its own document.expiry_date column (migration 0005), alongside
 * enacted_date/effective_date, rather than being tucked into this jsonb
 * blob — dates are filtered and range-queried, which a real column does and
 * a jsonb key does not. */
interface DocumentRawSource {
  /** Null when vbpl.vn has no "Nội dung" tab for this document — see
   * ParsedVbplDocument.fullText. */
  fullText: string | null;
  scrapedAt: string;
  sourceUrl: string;
  consolidatesRawTitles: string[];
  consolidatedIntoRawTitles: string[];
}

@Injectable()
export class DocumentRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  getDb(): DrizzleDb {
    return this.db;
  }

  /**
   * Returns a new repository instance bound to `tx` instead of the pooled
   * `db` — every method below reads `this.db`, so this is the whole
   * mechanism for making them participate in a caller's transaction (see
   * crawl.service.ts's syncDocument). No method needs its own `tx` parameter
   * threaded through as a result.
   */
  withTx(tx: DrizzleDb): DocumentRepository {
    return new DocumentRepository(tx);
  }

  async findDocumentIdByCitation(citation: string): Promise<string | null> {
    const row = await this.db.query.document.findFirst({
      where: eq(document.citationId, citation),
      columns: { id: true },
    });
    return row?.id ?? null;
  }

  /**
   * Fuzzy title match — Stage C's fallback resolution when a candidate has
   * no targetCitation, only a bare targetTitle
   * (docs/plan/reference-extraction-plan.vi.md §3). `document-matcher.ts`
   * (workflow-A's own fuzzy matcher) can't be reused directly — it's typed
   * against `ManifestEntry` and assumes the whole candidate set is already
   * loaded in memory, which doesn't scale to every `document.title` in
   * Postgres. Same threshold (0.4) and foldDiacritics/Fuse.js combination as
   * that file, applied over a small ILIKE-narrowed candidate set instead of
   * a fully in-memory list.
   *
   * The ILIKE pre-filter matches the query's own significant words (≥4
   * chars, up to 5) against the RAW (accented) `title` column — folding
   * diacritics before this step would break ILIKE, since the stored column
   * keeps its real accents; folding only happens afterward, symmetrically
   * on both sides, for the in-memory Fuse.js ranking pass. Known v1
   * limitation (§3): a query title sharing no ≥4-char word with the real
   * stored title (different phrasing/word order) returns no candidates at
   * all, even where Fuse.js would have found a good match given the full
   * set — upgrading to pg_trgm/GIN is the documented next step if this
   * proves too lossy; not built at this stage.
   */
  async findDocumentIdByTitle(title: string): Promise<string | null> {
    const keywords = title
      .trim()
      .split(/\s+/)
      .filter((word) => word.length >= 4)
      .slice(0, 5);
    if (keywords.length === 0) return null;

    const candidates = await this.db
      .select({ id: document.id, title: document.title })
      .from(document)
      .where(or(...keywords.map((word) => ilike(document.title, `%${word}%`))))
      .limit(100);
    if (candidates.length === 0) return null;

    const normalizedQuery = foldDiacritics(title).toLowerCase();
    const indexed = candidates.map((c) => ({
      id: c.id,
      normalizedTitle: foldDiacritics(c.title).toLowerCase(),
    }));
    const fuse = new Fuse(indexed, {
      keys: ['normalizedTitle'],
      includeScore: true,
      threshold: TITLE_MATCH_THRESHOLD,
    });
    const [best] = fuse.search(normalizedQuery);
    return best ? best.item.id : null;
  }

  /**
   * Node-level target resolution (docs/plan/reference-extraction-plan.vi.md
   * §3) — finds the document_node row inside `targetDocumentId`'s own tree
   * that matches an LLM-reported targetNodeLocator, via an ltree
   * pattern-match query (`path ~ '<pattern>'::lquery`). Confirmed by direct
   * code search (§3's own note) to be the FIRST ltree pattern-match query
   * anywhere in this codebase — document-node.repository.ts/
   * retrieve.service.ts only ever use `path` for `ORDER BY` and in-memory
   * tree building.
   *
   * `*` in the built lquery pattern matches "zero or more labels", so a
   * bare `dieu` locator (§2's node-level-but-not-deeper case) resolves
   * correctly whether the target Điều sits at document root or nested under
   * Phần/Chương/Mục/Tiểu mục. No trailing wildcard is added — the pattern
   * must match a path ENDING at the requested level, so a Khoản-level
   * locator resolves to the Khoản's own row, not one of its Điểm children.
   *
   * `diem` is only included when `khoan` is also present — a locator with
   * `diem` set but `khoan` null is malformed (a document_node path can
   * never have a `diem` segment without a `khoan` segment before it);
   * dropping the stray `diem` and resolving to the Điều/Khoản level instead
   * is safer than building a pattern no real path could ever match.
   *
   * Returns null — a node-level dangling reference, distinct from the
   * document-level dangling case (see docs/proposal/stage-d-dangling-ref-healing.md)
   * — when `locator.dieu` is missing entirely, or when no document_node row
   * actually matches the built pattern.
   */
  async findNodeIdByLocator(
    targetDocumentId: string,
    locator: { dieu: string | null; khoan: string | null; diem: string | null },
  ): Promise<string | null> {
    if (!locator.dieu) return null;

    const segments = [`dieu${sanitizeOrdinalForLtree(locator.dieu)}`];
    if (locator.khoan) {
      segments.push(`khoan${sanitizeOrdinalForLtree(locator.khoan)}`);
      if (locator.diem) {
        segments.push(`diem${sanitizeOrdinalForLtree(locator.diem)}`);
      }
    }
    const pattern = `*.${segments.join('.')}`;

    const rows = await this.db
      .select({ id: documentNode.id })
      .from(documentNode)
      .where(
        and(
          eq(documentNode.documentId, targetDocumentId),
          sql`${documentNode.path} ~ ${pattern}::lquery`,
        ),
      )
      .limit(1);

    return rows[0]?.id ?? null;
  }

  /**
   * Gate 0 (docs/plan/stage-a-implementation-plan.md, Phase 3) —
   * DocumentSyncCascadeService's genuinely pre-scrape short-circuit: a
   * cheap citation-only SELECT, no network/browser work, run before trying
   * any source.
   *
   * Blocks only on a genuinely terminal status — het_hieu_luc/
   * het_hieu_luc_mot_phan/ngung_hieu_luc (the exact triple
   * document.schema.ts's own `expiryDate` comment already calls "flag-worthy"
   * alongside a NULL expiry, i.e. settled) — not on any non-`con_hieu_luc`
   * status literally. Two real cases would break under the literal reading:
   * `status === null` is permanent for congbao/vanban-sourced rows (neither
   * source has a "Tình trạng hiệu lực" field at all) and also occurs for a
   * handful of very-recently-issued vbpl.vn documents (see that column's own
   * comment) — blocking on it would mean a citation a fallback source
   * resolves first can *never* be tried against vbpl.vn again, defeating the
   * cascade; `chua_co_hieu_luc` ("not yet in force") is a pending, not
   * terminal, state that needs at least one future re-sync to ever resolve.
   *
   * `force` does not bypass this gate — see syncByCitation's own comment on
   * why (force's job everywhere else in this codebase is narrowly "bypass
   * the content-version no-op," not citation-identity integrity).
   */
  async checkCitationGate(citation: string): Promise<CitationGateResult> {
    const existing = await this.db.query.document.findFirst({
      where: eq(document.citationId, citation),
      columns: { id: true, status: true },
    });
    if (
      !existing ||
      existing.status === null ||
      !GATE0_BLOCKING_STATUSES.has(existing.status)
    ) {
      return { blocked: false };
    }
    return {
      blocked: true,
      reason: `citation "${citation}" already resolved with status "${existing.status}" — Gate 0 short-circuits the cascade rather than re-scraping a settled citation`,
    };
  }

  async resolveOrCreateIssuingBody(name: string): Promise<string> {
    const existing = await this.db.query.issuingBody.findFirst({
      where: eq(issuingBody.name, name),
      columns: { id: true },
    });
    if (existing) return existing.id;

    const [inserted] = await this.db
      .insert(issuingBody)
      .values({ name, authorityRank: estimateAuthorityRank(name) })
      .onConflictDoNothing({ target: issuingBody.name })
      .returning({ id: issuingBody.id });
    if (inserted) return inserted.id;

    // Lost an insert race — the row exists now, fetch it.
    const raceWinner = await this.db.query.issuingBody.findFirst({
      where: eq(issuingBody.name, name),
      columns: { id: true },
    });
    if (!raceWinner)
      throw new Error(`Failed to resolve or create issuing_body "${name}"`);
    return raceWinner.id;
  }

  /**
   * Upserts the document row (skipping the write entirely if content_version
   * is unchanged) and its relations.
   *
   * `force` bypasses only that content_version short-circuit, re-writing every
   * column from the freshly scraped page. It exists for one narrow job: after a
   * new column is added, an ordinary re-scrape is a no-op — the hash is
   * computed from the page, not the row, so adding a column cannot change it —
   * and the new column would stay NULL forever. It does NOT relax the
   * citation-collision handling below, which runs first and is a correctness
   * guard rather than a caching optimization.
   *
   * Handles vbpl.vn citation collisions before doing anything else — see
   * docs/monitoring/law-index-flagged-documents.md §5/§6. vbpl.vn's citation
   * isn't actually unique for two known real cases: every pre-Đổi Mới law
   * predating the modern citation scheme is recorded as the literal string
   * "Không số" ("no number"), and a handful of pre-1998 batch instrument
   * numbers (e.g. "3-LCT/HĐNN7") were reused across genuinely different laws
   * passed in the same legislative session. `citation_id` is UNIQUE, so a
   * naive upsert-by-citation would silently overwrite whichever different
   * document currently holds that citation. Resolution:
   *   - This exact `sourceUrl` was already synced before (regardless of what
   *     citation it's currently stored under — matters once a document has
   *     been disambiguated per the next bullet, since vbpl.vn always
   *     reports its *bare* citation on every scrape, not whatever
   *     disambiguated form it was stored under) -> it's a re-sync of that
   *     same document, not a collision. Proceed normally, keeping its
   *     existing (possibly-disambiguated) citation.
   *   - Otherwise, if some *other* document already occupies this citation
   *     -> a real collision. If this document is not "còn hiệu lực" (in
   *     force), skip it entirely rather than clobber the existing row with
   *     dead law. If it *is* still in force, disambiguate by appending
   *     vbpl.vn's own internal document id to the citation
   *     (`"<citation> (vbpl-<id>)"`) so it gets its own row instead.
   */
  async upsertDocument(
    parsed: ParsedVbplDocument,
    force = false,
  ): Promise<UpsertResult> {
    const issuingBodyId = await this.resolveOrCreateIssuingBody(
      parsed.attributes.issuingBody,
    );
    const contentVersion = computeContentVersion(parsed);

    let citation = parsed.attributes.citation;
    const existing = await this.db.query.document.findFirst({
      where: sql`${document.rawSource}->>'sourceUrl' = ${parsed.sourceUrl}`,
    });

    if (!existing) {
      const byCitation = await this.db.query.document.findFirst({
        where: eq(document.citationId, citation),
      });
      if (byCitation) {
        const status = mapValidityStatus(parsed.attributes.validityStatusRaw);
        if (status !== 'con_hieu_luc') {
          return {
            documentId: null,
            changed: false,
            skippedReason: `citation "${citation}" already used by a different document (id ${byCitation.id}) and this one is not còn hiệu lực — skipped rather than overwritten`,
          };
        }
        const internalId = extractVbplInternalId(parsed.sourceUrl);
        if (!internalId) {
          throw new Error(
            `Citation collision on "${citation}" (${parsed.sourceUrl}) but no vbpl.vn internal id could be extracted to disambiguate it`,
          );
        }
        citation = `${citation} (vbpl-${internalId})`;
      }
    } else {
      // Re-sync of an already-known document — keep whatever citation it's
      // already stored under (bare or previously disambiguated).
      citation = existing.citationId;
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

    const isConsolidated =
      parsed.consolidation.consolidatesRawTitles.length > 0;
    const consolidatesDocumentId = await this.resolveFirstCitation(
      parsed.consolidation.consolidatesRawTitles,
    );

    const values = {
      citationId: citation,
      title: parsed.title,
      documentType: parsed.attributes.documentType,
      issuingBodyId,
      industry: parsed.attributes.industry,
      field: parsed.attributes.field,
      signerName: parsed.attributes.signerName,
      signerTitle: parsed.attributes.signerTitle,
      enactedDate,
      effectiveDate: parseVbplDate(parsed.attributes.effectiveDateRaw),
      // parseVbplDate already yields null for vbpl.vn's "--" empty-state
      // placeholder, so a document with no expiry simply stores NULL — the
      // open right endpoint, see document.schema.ts's column comment.
      expiryDate: parseVbplDate(parsed.attributes.expiryDateRaw),
      status: mapValidityStatus(parsed.attributes.validityStatusRaw),
      isConsolidated,
      consolidatesDocumentId,
      originalDocumentUrls: parsed.originalDocumentUrls,
      rawSource: {
        fullText: parsed.fullText,
        scrapedAt: new Date().toISOString(),
        sourceUrl: parsed.sourceUrl,
        consolidatesRawTitles: parsed.consolidation.consolidatesRawTitles,
        consolidatedIntoRawTitles:
          parsed.consolidation.consolidatedIntoRawTitles,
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

  /**
   * Update-only variant of upsertDocument. Fetches the document from the URL,
   * looks up the existing DB row by citationId, and updates in place.
   * Returns { notFound: true, citationId } if no matching document exists.
   * Returns { unchanged: true, ... } if content_version is the same — unless
   * `force` is set, which re-writes the row regardless and therefore never
   * reports `unchanged`. See upsertDocument's doc for why that escape hatch
   * exists and what it deliberately does not bypass.
   */
  async updateDocument(
    parsed: ParsedVbplDocument,
    force = false,
  ): Promise<
    | { notFound: true; citationId: string }
    | {
        notFound: false;
        unchanged: true;
        documentId: string;
        citationId: string;
      }
    | {
        notFound: false;
        unchanged: false;
        documentId: string;
        citationId: string;
        changed: boolean;
      }
  > {
    const citationId = parsed.attributes.citation;
    const existing = await this.db.query.document.findFirst({
      where: eq(document.citationId, citationId),
    });
    if (!existing) {
      return { notFound: true, citationId };
    }

    const contentVersion = computeContentVersion(parsed);
    if (!force && existing.contentVersion === contentVersion) {
      return {
        notFound: false,
        unchanged: true,
        documentId: existing.id,
        citationId,
      };
    }

    const result = await this.upsertDocument(parsed, force);
    return {
      notFound: false,
      unchanged: false,
      // upsertDocument can return a null documentId via its citation-collision
      // skip path, which keys off sourceUrl rather than citationId. We already
      // resolved the row by citationId above, so fall back to it rather than
      // widening this method's contract to string | null.
      documentId: result.documentId ?? existing.id,
      citationId,
      changed: result.changed,
    };
  }

  /**
   * Persists relations from the outbound (this-document-is-source) side only.
   * An inbound-labeled relation (e.g. "Văn bản được thay thế") is the exact
   * mirror of another document's outbound relation ("Văn bản thay thế") — if
   * that other document is already scraped we resolve and insert it now
   * (source = the other doc); if not, we skip rather than insert a
   * null-source row, and rely on that document's own future scrape to
   * report the same edge from its outbound side. This keeps every inserted
   * row anchored to a real, known document on at least one side.
   *
   * Parameter widened from the concrete `ParsedVbplDocument` to this minimal
   * structural interface (Phase 2 of docs/plan/stage-a-implementation-plan.md)
   * — the method only ever reads `parsed.relations`, so any source's own
   * parsed-document shape satisfies this as long as it already carries
   * `VbplRelation[]` (congbao.parser.ts maps its own 11-category taxonomy
   * onto the same shared reference/change-type vocabulary before calling
   * this, rather than this method growing a second relation-writer).
   */
  async upsertRelations(
    thisDocumentId: string,
    parsed: RelationSource,
  ): Promise<void> {
    for (const rel of parsed.relations) {
      if (rel.thisDocIsSource) {
        const targetId = rel.otherDocCitation
          ? await this.findDocumentIdByCitation(rel.otherDocCitation)
          : null;
        await this.insertReferenceIfNotExists({
          sourceDocumentId: thisDocumentId,
          targetDocumentId: targetId,
          referenceType: rel.referenceType,
          changeType: rel.changeType,
          rawCitationText: rel.otherDocRawText,
        });
        continue;
      }

      if (!rel.otherDocCitation) continue;
      const sourceId = await this.findDocumentIdByCitation(
        rel.otherDocCitation,
      );
      if (!sourceId) continue;
      await this.insertReferenceIfNotExists({
        sourceDocumentId: sourceId,
        targetDocumentId: thisDocumentId,
        referenceType: rel.referenceType,
        changeType: rel.changeType,
        rawCitationText: rel.otherDocRawText,
      });
    }
  }

  /** Re-resolves document_reference rows left dangling (target unresolved at scrape time) — call periodically, e.g. after each crawl batch. */
  async healDanglingReferences(): Promise<number> {
    const dangling = await this.db.query.documentReference.findMany({
      where: isNull(documentReference.targetDocumentId),
    });

    let healed = 0;
    for (const row of dangling) {
      const citation = extractCitationFromTitle(row.rawCitationText);
      if (!citation) continue;
      const targetId = await this.findDocumentIdByCitation(citation);
      if (!targetId) continue;
      await this.db
        .update(documentReference)
        .set({ targetDocumentId: targetId })
        .where(eq(documentReference.id, row.id));
      healed += 1;
    }
    return healed;
  }

  private async resolveFirstCitation(
    rawTitles: string[],
  ): Promise<string | null> {
    for (const title of rawTitles) {
      const citation = extractCitationFromTitle(title);
      if (!citation) continue;
      const id = await this.findDocumentIdByCitation(citation);
      if (id) return id;
    }
    return null;
  }

  private async insertReferenceIfNotExists(params: {
    sourceDocumentId: string;
    targetDocumentId: string | null;
    referenceType: VbplReferenceType;
    changeType: VbplChangeType;
    rawCitationText: string;
  }): Promise<void> {
    // Dedup key: once the target is resolved, (source, target, type, change)
    // identifies the edge; until then, (source, type, change, rawCitationText)
    // does, since target is null for every unresolved row on the same source.
    // changeType is null far more often than not (only `amends` ever sets
    // one) and eq() doesn't match NULL — nullSafeEq below handles that.
    const dedupWhere = params.targetDocumentId
      ? and(
          eq(documentReference.sourceDocumentId, params.sourceDocumentId),
          eq(documentReference.targetDocumentId, params.targetDocumentId),
          eq(documentReference.referenceType, params.referenceType),
          nullSafeEq(documentReference.changeType, params.changeType),
        )
      : and(
          eq(documentReference.sourceDocumentId, params.sourceDocumentId),
          isNull(documentReference.targetDocumentId),
          eq(documentReference.referenceType, params.referenceType),
          nullSafeEq(documentReference.changeType, params.changeType),
          eq(documentReference.rawCitationText, params.rawCitationText),
        );

    const existing = await this.db.query.documentReference.findFirst({
      where: dedupWhere,
      columns: { id: true },
    });
    if (existing) return;

    await this.db.insert(documentReference).values({
      sourceDocumentId: params.sourceDocumentId,
      targetDocumentId: params.targetDocumentId,
      referenceType: params.referenceType,
      changeType: params.changeType ?? undefined,
      rawCitationText: params.rawCitationText,
    });
  }

  /**
   * Like insertReferenceIfNotExists but returns true if the row already
   * existed, false if it was inserted. Used by reExtractTextReferences
   * to count newly inserted references.
   */
  private async insertReferenceIfNotExistsCheck(params: {
    sourceDocumentId: string;
    targetDocumentId: string | null;
    referenceType: VbplReferenceType;
    changeType: VbplChangeType;
    rawCitationText: string;
  }): Promise<boolean> {
    const dedupWhere = params.targetDocumentId
      ? and(
          eq(documentReference.sourceDocumentId, params.sourceDocumentId),
          eq(documentReference.targetDocumentId, params.targetDocumentId),
          eq(documentReference.referenceType, params.referenceType),
          nullSafeEq(documentReference.changeType, params.changeType),
        )
      : and(
          eq(documentReference.sourceDocumentId, params.sourceDocumentId),
          isNull(documentReference.targetDocumentId),
          eq(documentReference.referenceType, params.referenceType),
          nullSafeEq(documentReference.changeType, params.changeType),
          eq(documentReference.rawCitationText, params.rawCitationText),
        );

    const existing = await this.db.query.documentReference.findFirst({
      where: dedupWhere,
      columns: { id: true },
    });
    if (existing) return true;

    await this.db.insert(documentReference).values({
      sourceDocumentId: params.sourceDocumentId,
      targetDocumentId: params.targetDocumentId,
      referenceType: params.referenceType,
      changeType: params.changeType ?? undefined,
      rawCitationText: params.rawCitationText,
    });
    return false;
  }

  private buildLlmReferenceDedupWhere(params: {
    sourceDocumentId: string;
    sourceNodeId: string;
    targetDocumentId: string | null;
    targetNodeId: string | null;
    referenceType: (typeof documentReference.$inferInsert)['referenceType'];
    changeType: (typeof documentReference.$inferInsert)['changeType'];
  }) {
    return and(
      eq(documentReference.sourceDocumentId, params.sourceDocumentId),
      eq(documentReference.sourceNodeId, params.sourceNodeId),
      nullSafeEq(documentReference.targetDocumentId, params.targetDocumentId),
      nullSafeEq(documentReference.targetNodeId, params.targetNodeId),
      eq(documentReference.referenceType, params.referenceType),
      nullSafeEq(documentReference.changeType, params.changeType ?? null),
    );
  }

  /**
   * Stage C's own insert path (docs/plan/reference-extraction-plan.vi.md
   * §4) — deliberately a separate method from insertReferenceIfNotExists/
   * insertReferenceIfNotExistsCheck above, not a shared rewrite of them:
   * those two serve the deterministic path scheduled for deletion in a
   * later phase of the same plan, built around a 4-field dedup key that
   * predates source_node_id/target_node_id ever being populated. This
   * method's key is 6 fields (adds source_node_id/target_node_id, §4) — a
   * genuinely different shape, not just a superset of parameters, so
   * merging them would cost more in indirection than it would save.
   *
   * Returns true if a new row was inserted, false if an equivalent one
   * already existed — reference-extraction.service.ts uses this to count
   * how many references a given extraction pass actually added.
   */
  async insertLlmReference(params: {
    sourceDocumentId: string;
    sourceNodeId: string;
    targetDocumentId: string | null;
    targetNodeId: string | null;
    referenceType: (typeof documentReference.$inferInsert)['referenceType'];
    changeType: (typeof documentReference.$inferInsert)['changeType'];
    rawCitationText: string;
    sourceCitation: string;
    targetCitation: string | null;
    confidence: number;
  }): Promise<boolean> {
    const existing = await this.db.query.documentReference.findFirst({
      where: this.buildLlmReferenceDedupWhere(params),
      columns: { id: true },
    });
    if (existing) return false;

    await this.db.insert(documentReference).values({
      sourceDocumentId: params.sourceDocumentId,
      sourceNodeId: params.sourceNodeId,
      targetDocumentId: params.targetDocumentId,
      targetNodeId: params.targetNodeId,
      referenceType: params.referenceType,
      changeType: params.changeType ?? undefined,
      rawCitationText: params.rawCitationText,
      sourceCitation: params.sourceCitation,
      targetCitation: params.targetCitation,
      extractionMethod: 'llm',
      confidence: params.confidence,
    });
    return true;
  }

  /**
   * Extracts all text-based references: "Căn cứ" preamble lines as
   * `has_basis`, and inline body citations classified by surrounding
   * context keywords. Only inserts rows that don't already exist from
   * vbpl.vn data.
   */
  async extractTextReferences(
    thisDocumentId: string,
    parsed: ParsedVbplDocument,
  ): Promise<void> {
    // No "Nội dung" tab on vbpl.vn means no body text to parse references out
    // of (see ParsedVbplDocument.fullText) — nothing to extract, not an error.
    if (parsed.fullText === null) return;
    await this.extractPreambleReferences(thisDocumentId, parsed.fullText);
    await this.extractBodyReferences(
      thisDocumentId,
      parsed.fullText,
      parsed.attributes.citation,
    );
  }

  /**
   * Re-extracts text-based references for an existing document using its
   * stored raw_source fullText. Returns the count of new reference rows
   * inserted. Useful when a document was scraped before text extraction
   * logic existed or was improved, and new target documents have since
   * been indexed into the database.
   */
  async reExtractTextReferences(thisDocumentId: string): Promise<number> {
    const doc = await this.db.query.document.findFirst({
      where: eq(document.id, thisDocumentId),
      columns: { citationId: true, rawSource: true },
    });

    if (!doc) {
      throw new Error(`Document ${thisDocumentId} not found`);
    }

    const rawSource = doc.rawSource as DocumentRawSource | null;
    if (!rawSource?.fullText) {
      return 0;
    }

    const ownCitationId = doc.citationId;
    let inserted = 0;

    const preamble = this.extractPreambleBlock(rawSource.fullText);
    if (preamble) {
      const lines = preamble.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.toLowerCase().startsWith('căn cứ')) continue;
        const citation = this.extractCitationFromBody(trimmed);
        if (!citation) continue;
        const targetId = await this.findDocumentIdByCitation(citation);
        const existed = await this.insertReferenceIfNotExistsCheck({
          sourceDocumentId: thisDocumentId,
          targetDocumentId: targetId,
          referenceType: 'has_basis',
          changeType: null,
          rawCitationText: trimmed,
        });
        if (!existed) inserted += 1;
      }
    }

    const bodyStart = this.findBodyStart(rawSource.fullText);
    if (bodyStart !== -1) {
      const body = rawSource.fullText.substring(bodyStart);
      const matches = [...body.matchAll(CITATION_RE_GLOBAL)];
      const seen = new Set<string>();
      for (const m of matches) {
        const citation = m[0];
        if (citation === ownCitationId || seen.has(citation)) continue;

        const contextStart = Math.max(0, m.index - 80);
        const contextEnd = Math.min(
          body.length,
          (m.index || 0) + citation.length + 80,
        );
        const context = body.substring(contextStart, contextEnd).toLowerCase();

        const refType = this.classifyBodyReference(context);
        if (refType === null) continue;

        const targetId = await this.findDocumentIdByCitation(citation);
        const existed = await this.insertReferenceIfNotExistsCheck({
          sourceDocumentId: thisDocumentId,
          targetDocumentId: targetId,
          referenceType: refType,
          changeType: null,
          rawCitationText: context.trim(),
        });
        if (!existed) inserted += 1;
        seen.add(citation);
      }
    }

    return inserted;
  }

  private async extractPreambleReferences(
    thisDocumentId: string,
    fullText: string,
  ): Promise<void> {
    const preamble = this.extractPreambleBlock(fullText);
    if (!preamble) return;

    const lines = preamble.split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.toLowerCase().startsWith('căn cứ')) continue;
      const citation = this.extractCitationFromBody(trimmed);
      if (!citation) continue;
      const targetId = await this.findDocumentIdByCitation(citation);
      await this.insertReferenceIfNotExists({
        sourceDocumentId: thisDocumentId,
        targetDocumentId: targetId,
        referenceType: 'has_basis',
        changeType: null,
        rawCitationText: trimmed,
      });
    }
  }

  private extractPreambleBlock(fullText: string): string | null {
    const upper = fullText.toUpperCase();
    const docTypeMarkers = [
      'NGHỊ ĐỊNH',
      'LUẬT',
      'THÔNG TƯ',
      'QUYẾT ĐỊNH',
      'LỆNH',
      'PHÁP LỆNH',
      'NGHỊ QUYẾT',
    ];
    let docTypePos = -1;
    for (const marker of docTypeMarkers) {
      const idx = upper.indexOf(marker);
      if (idx !== -1 && (docTypePos === -1 || idx < docTypePos)) {
        docTypePos = idx;
      }
    }
    if (docTypePos === -1) return null;
    const afterDocType = fullText.substring(docTypePos);
    const firstChapter = afterDocType.search(
      /[\n\r]\s*CHƯƠNG\s*[\dIVXLC]+[.\s]/i,
    );
    if (firstChapter === -1) {
      return afterDocType.trim();
    }
    return afterDocType.substring(0, firstChapter).trim();
  }

  private extractCitationFromBody(text: string): string | null {
    const citation = extractCitationFromTitle(text);
    if (citation) return citation;
    const directMatch = text.match(CITATION_RE);
    return directMatch ? directMatch[0] : null;
  }

  /**
   * Scans the document body (post-preamble) for inline citations to other
   * documents. Each match is classified by contextual keywords surrounding
   * the citation: "sửa đổi"/"bãi bỏ"/"thay thế" → amends/repeals,
   * "quy định tại"/"theo Điều" → cites (default).
   */
  private async extractBodyReferences(
    thisDocumentId: string,
    fullText: string,
    ownCitationId: string,
  ): Promise<void> {
    const bodyStart = this.findBodyStart(fullText);
    if (bodyStart === -1) return;
    const body = fullText.substring(bodyStart);

    const matches = [...body.matchAll(CITATION_RE_GLOBAL)];
    const seen = new Set<string>();
    for (const m of matches) {
      const citation = m[0];
      if (citation === ownCitationId || seen.has(citation)) continue;

      const contextStart = Math.max(0, m.index - 80);
      const contextEnd = Math.min(
        body.length,
        (m.index || 0) + citation.length + 80,
      );
      const context = body.substring(contextStart, contextEnd).toLowerCase();

      const refType = this.classifyBodyReference(context);
      if (refType === null) continue;

      const targetId = await this.findDocumentIdByCitation(citation);
      await this.insertReferenceIfNotExists({
        sourceDocumentId: thisDocumentId,
        targetDocumentId: targetId,
        referenceType: refType,
        changeType: null,
        rawCitationText: context.trim(),
      });
      seen.add(citation);
    }
  }

  private findBodyStart(fullText: string): number {
    const chapterMatch = fullText.match(/[\n\r]\s*CHƯƠNG\s*[\dIVXLC]+[.\s]/i);
    return chapterMatch ? chapterMatch.index! + chapterMatch[0].length : -1;
  }

  private classifyBodyReference(context: string): VbplReferenceType | null {
    if (/sửa\s+đổi|bổ\s*sung/.test(context)) return 'amends';
    if (/bãi\s+bỏ|hết\s+hiệu\s+lực/.test(context)) return 'repeals';
    if (/thay\s+thế/.test(context)) return 'amends';
    if (/đính\s+chính/.test(context)) return 'corrects';
    if (/hướng\s+dẫn/.test(context)) return 'guides';
    return 'cites';
  }

  /**
   * Fetches document_reference rows for a given document, optionally
   * filtered by direction and reference type. Joins source/target
   * document metadata into each row.
   */
  async findReferences(
    documentId: string,
    direction: 'outgoing' | 'incoming' | 'all' = 'outgoing',
    referenceType?: string,
  ): Promise<{
    citationId: string;
    title: string;
    references: ReferenceRow[];
  }> {
    const docInfo = await this.db.query.document.findFirst({
      where: eq(document.id, documentId),
      columns: { citationId: true, title: true },
    });
    if (!docInfo) {
      throw new Error(`Document ${documentId} not found`);
    }

    const conditions: SQL[] = [];
    if (direction === 'outgoing') {
      conditions.push(eq(documentReference.sourceDocumentId, documentId));
    } else if (direction === 'incoming') {
      conditions.push(eq(documentReference.targetDocumentId, documentId));
    } else {
      const orResult = or(
        eq(documentReference.sourceDocumentId, documentId),
        eq(documentReference.targetDocumentId, documentId),
      );
      if (orResult) conditions.push(orResult);
    }
    if (referenceType) {
      conditions.push(
        eq(
          documentReference.referenceType,
          referenceType as (typeof documentReference.$inferInsert)['referenceType'],
        ),
      );
    }

    const where = conditions.length > 1 ? and(...conditions) : conditions[0];

    const refs = await this.db
      .select({
        id: documentReference.id,
        sourceDocumentId: documentReference.sourceDocumentId,
        targetDocumentId: documentReference.targetDocumentId,
        referenceType: documentReference.referenceType,
        changeType: documentReference.changeType,
        rawCitationText: documentReference.rawCitationText,
        createdAt: documentReference.createdAt,
      })
      .from(documentReference)
      .where(where)
      .orderBy(documentReference.createdAt);

    const sourceIds = refs
      .map((r) => r.sourceDocumentId)
      .filter((id): id is string => id !== null && id !== documentId);
    const targetIds = refs
      .map((r) => r.targetDocumentId)
      .filter((id): id is string => id !== null && id !== documentId);
    const allRelatedIds = [...new Set([...sourceIds, ...targetIds])];

    const docMap = new Map<string, { citationId: string; title: string }>();
    docMap.set(documentId, {
      citationId: docInfo.citationId,
      title: docInfo.title,
    });
    if (allRelatedIds.length > 0) {
      const relatedDocs = await this.db
        .select({
          id: document.id,
          citationId: document.citationId,
          title: document.title,
        })
        .from(document)
        .where(inArray(document.id, allRelatedIds));
      for (const d of relatedDocs) {
        docMap.set(d.id, { citationId: d.citationId, title: d.title });
      }
    }

    const references: ReferenceRow[] = refs.map((ref) => {
      const src = ref.sourceDocumentId
        ? (docMap.get(ref.sourceDocumentId) ?? null)
        : null;
      const tgt = ref.targetDocumentId
        ? (docMap.get(ref.targetDocumentId) ?? null)
        : null;
      return {
        id: ref.id,
        sourceDocumentId: ref.sourceDocumentId,
        sourceCitationId: src?.citationId ?? null,
        sourceTitle: src?.title ?? null,
        targetDocumentId: ref.targetDocumentId,
        targetCitationId: tgt?.citationId ?? null,
        targetTitle: tgt?.title ?? null,
        referenceType: ref.referenceType,
        changeType: ref.changeType,
        rawCitationText: ref.rawCitationText,
        createdAt: ref.createdAt.toISOString(),
      };
    });

    return {
      citationId: docInfo.citationId,
      title: docInfo.title,
      references,
    };
  }

  /**
   * Search locally synced documents in Postgres. Converts dd/mm/yyyy date
   * strings to yyyy-MM-dd for DB comparison.
   */
  async searchLocalDocuments(
    // `expiredFrom`/`expiredTo` were omitted here until document.expiry_date
    // existed (migration 0005) — there was no column to range-filter on.
    // `documentGroups` stays omitted: it's a vbpl.vn sidebar facet ("Nhóm văn
    // bản") with no counterpart column in this schema.
    filters: Omit<VbplSearchFilters, 'documentGroups'>,
  ): Promise<VbplSearchResult> {
    const conditions: SQL[] = [];

    if (filters.keyword) {
      const wildcard = filters.exactPhrase ? '' : '%';
      const keywordLike = `${wildcard}${filters.keyword}${wildcard}`;
      // searchScope determines which fields the keyword is matched against.
      // Default (tieu-de) matches title + citation. noi-dung searches the full
      // text stored in raw_source. so-hieu searches citation only.
      const scope = filters.searchScope ?? 'tieu-de';
      const matches: SQL[] = [];
      if (scope === 'noi-dung') {
        matches.push(sql`raw_source->>'fullText' ILIKE ${keywordLike}`);
      }
      if (scope === 'tieu-de') {
        matches.push(ilike(document.title, keywordLike));
        matches.push(ilike(document.citationId, keywordLike));
      }
      if (scope === 'so-hieu') {
        matches.push(ilike(document.citationId, keywordLike));
      }
      if (matches.length > 0) {
        // or() is typed as SQL | undefined generically (empty-args case).
        const keywordCondition = or(...matches);
        if (keywordCondition) conditions.push(keywordCondition);
      }
    }

    if (filters.documentTypes?.length) {
      // Not sql`${col} = ANY(${array}::text[])` — drizzle's sql template
      // spreads a JS array into multiple bind params (`($1, $2)`), which
      // Postgres parses as a record literal, not an array; casting that to
      // text[] fails with "cannot cast type record to text[]" (confirmed
      // live, reproducible with any array length). inArray() generates a
      // correct `IN ($1, $2, ...)` instead.
      conditions.push(inArray(document.documentType, filters.documentTypes));
    }

    if (filters.issuingBodies?.length) {
      conditions.push(inArray(issuingBody.name, filters.issuingBodies));
    }

    if (filters.validityStatus) {
      const mappedStatus =
        VALIDITY_STATUS_MAP[filters.validityStatus.toLowerCase()];
      if (mappedStatus) {
        conditions.push(eq(document.status, mappedStatus));
      }
    }

    if (filters.issuedFrom) {
      const date = parseVbplDate(filters.issuedFrom);
      if (date) conditions.push(gte(document.enactedDate, date));
    }
    if (filters.issuedTo) {
      const date = parseVbplDate(filters.issuedTo);
      if (date) conditions.push(lte(document.enactedDate, date));
    }
    if (filters.effectiveFrom) {
      const date = parseVbplDate(filters.effectiveFrom);
      if (date) conditions.push(gte(document.effectiveDate, date));
    }
    if (filters.effectiveTo) {
      const date = parseVbplDate(filters.effectiveTo);
      if (date) conditions.push(lte(document.effectiveDate, date));
    }
    // Advertised by SearchDocumentsDto (and honoured by the vbpl.vn crawl
    // search) but silently ignored here until expiry_date existed to filter on.
    // A NULL expiry_date is excluded by both bounds on purpose: a document
    // still in force has no expiry to fall inside a requested range.
    if (filters.expiredFrom) {
      const date = parseVbplDate(filters.expiredFrom);
      if (date) conditions.push(gte(document.expiryDate, date));
    }
    if (filters.expiredTo) {
      const date = parseVbplDate(filters.expiredTo);
      if (date) conditions.push(lte(document.expiryDate, date));
    }

    const where = conditions.length ? and(...conditions) : undefined;
    const pageSize = filters.pageSize ?? 10;
    const page = filters.page ?? 1;
    const offset = (page - 1) * pageSize;

    const [rows, total] = await Promise.all([
      this.db
        .select({
          id: document.id,
          citationId: document.citationId,
          title: document.title,
          documentType: document.documentType,
          issuingBody: issuingBody.name,
          enactedDate: document.enactedDate,
          effectiveDate: document.effectiveDate,
          expiryDate: document.expiryDate,
          status: document.status,
          // Only sourceUrl (not the whole rawSource JSONB, which also carries
          // the full document text) is actually needed below — selecting the
          // full column here was loading the entire body text for every row
          // of a paginated list just to read one nested field out of it.
          sourceUrl: sql<string>`raw_source->>'sourceUrl'`,
        })
        .from(document)
        .innerJoin(issuingBody, eq(document.issuingBodyId, issuingBody.id))
        .where(where)
        .orderBy(sql`${document.enactedDate} DESC`)
        .limit(pageSize)
        .offset(offset),
      (async () => {
        const result = await this.db
          .select({ count: sql<number>`count(*)` })
          .from(document)
          .innerJoin(issuingBody, eq(document.issuingBodyId, issuingBody.id))
          .where(where);
        return Number(result[0].count);
      })(),
    ]);

    return {
      total,
      page,
      pageSize,
      items: rows.map((row: (typeof rows)[number]) => {
        // sourceUrl is written unconditionally by upsertDocument as part of
        // rawSource — a missing one means a corrupted/pre-dating row, not a
        // case to paper over with a guess: citation_id (e.g. "51/2024/QH15")
        // is not interchangeable with vbpl.vn's internal document id that its
        // URLs actually key on (confirmed live — see vbpl.parser.ts's
        // buildSearchResultUrl), so fabricating one from it would be wrong.
        if (!row.sourceUrl) {
          throw new Error(
            `document ${row.id} (citation ${row.citationId}) has no rawSource.sourceUrl`,
          );
        }

        return {
          documentId: row.id,
          sourceUrl: row.sourceUrl,
          citation: row.citationId,
          title: row.title,
          documentType: row.documentType,
          issuingBody: row.issuingBody,
          issuedDate: row.enactedDate
            ? formatDateFromYYYYMMDD(row.enactedDate)
            : null,
          effectiveDate: row.effectiveDate
            ? formatDateFromYYYYMMDD(row.effectiveDate)
            : null,
          // NULL here means "no closing end" (still in force), not "unknown" —
          // see document.schema.ts's expiryDate comment.
          expiryDate: row.expiryDate
            ? formatDateFromYYYYMMDD(row.expiryDate)
            : null,
          validityStatus: mapDbStatusToDisplay(row.status),
        };
      }),
    };
  }

  /** Find a single document by UUID. */
  async findOneById(documentId: string): Promise<{
    id: string;
    citationId: string;
    title: string;
    documentType: string;
    issuingBody: string;
    industry: string | null;
    field: string | null;
    signerName: string | null;
    signerTitle: string | null;
    enactedDate: string | null;
    effectiveDate: string | null;
    gazettePublishedDate: string | null;
    status: (typeof document.$inferSelect)['status'];
    isConsolidated: boolean;
    consolidatesDocumentId: string | null;
    sourceUrl: string;
  } | null> {
    const [row] = await this.db
      .select({
        id: document.id,
        citationId: document.citationId,
        title: document.title,
        documentType: document.documentType,
        issuingBody: issuingBody.name,
        industry: document.industry,
        field: document.field,
        signerName: document.signerName,
        signerTitle: document.signerTitle,
        enactedDate: document.enactedDate,
        effectiveDate: document.effectiveDate,
        gazettePublishedDate: document.gazettePublishedDate,
        status: document.status,
        isConsolidated: document.isConsolidated,
        consolidatesDocumentId: document.consolidatesDocumentId,
        rawSource: document.rawSource,
      })
      .from(document)
      .innerJoin(issuingBody, eq(document.issuingBodyId, issuingBody.id))
      .where(eq(document.id, documentId));

    if (!row) return null;

    const rawSource = row.rawSource as { sourceUrl?: string } | null;
    return {
      id: row.id,
      citationId: row.citationId,
      title: row.title,
      documentType: row.documentType,
      issuingBody: row.issuingBody,
      industry: row.industry,
      field: row.field,
      signerName: row.signerName,
      signerTitle: row.signerTitle,
      enactedDate: row.enactedDate,
      effectiveDate: row.effectiveDate,
      gazettePublishedDate: row.gazettePublishedDate,
      status: row.status,
      isConsolidated: row.isConsolidated,
      consolidatesDocumentId: row.consolidatesDocumentId,
      sourceUrl: rawSource?.sourceUrl ?? '',
    };
  }

  /** List issuing bodies with optional keyword/scope filters and document counts. */
  async findIssuingBodies(filters: {
    keyword?: string;
    scope?: 'national' | 'local';
  }): Promise<{
    items: Array<{
      id: string;
      name: string;
      nameEn: string | null;
      authorityRank: number;
      scope: 'national' | 'local';
      parentBodyId: string | null;
      documentCount: number;
    }>;
    total: number;
  }> {
    const conditions: SQL[] = [];

    if (filters.keyword) {
      conditions.push(ilike(issuingBody.name, `%${filters.keyword}%`));
    }

    if (filters.scope) {
      conditions.push(eq(issuingBody.scope, filters.scope));
    }

    const rows = await this.db
      .select({
        id: issuingBody.id,
        name: issuingBody.name,
        nameEn: issuingBody.nameEn,
        authorityRank: issuingBody.authorityRank,
        scope: issuingBody.scope,
        parentBodyId: issuingBody.parentBodyId,
        documentCount: sql<number>`count(${document.id})`,
      })
      .from(issuingBody)
      .leftJoin(document, eq(issuingBody.id, document.issuingBodyId))
      .where(conditions.length ? and(...conditions) : undefined)
      .groupBy(
        issuingBody.id,
        issuingBody.name,
        issuingBody.nameEn,
        issuingBody.authorityRank,
        issuingBody.scope,
        issuingBody.parentBodyId,
      )
      .orderBy(issuingBody.authorityRank, issuingBody.name);

    return {
      items: rows.map((row) => ({
        ...row,
        documentCount: Number(row.documentCount),
      })),
      total: rows.length,
    };
  }

  /** Build the same WHERE conditions as searchLocalDocuments, reuse for delete-by-search. */
  private buildSearchConditions(
    filters: Omit<
      VbplSearchFilters,
      'documentGroups' | 'expiredFrom' | 'expiredTo'
    >,
  ): SQL | undefined {
    const conditions: SQL[] = [];

    if (filters.keyword) {
      const wildcard = filters.exactPhrase ? '' : '%';
      const keywordLike = `${wildcard}${filters.keyword}${wildcard}`;
      const scope = filters.searchScope ?? 'tieu-de';
      const matches: SQL[] = [];
      if (scope === 'noi-dung') {
        matches.push(sql`raw_source->>'fullText' ILIKE ${keywordLike}`);
      }
      if (scope === 'tieu-de') {
        matches.push(ilike(document.title, keywordLike));
        matches.push(ilike(document.citationId, keywordLike));
      }
      if (scope === 'so-hieu') {
        matches.push(ilike(document.citationId, keywordLike));
      }
      if (matches.length > 0) {
        const keywordCondition = or(...matches);
        if (keywordCondition) conditions.push(keywordCondition);
      }
    }

    if (filters.documentTypes?.length) {
      conditions.push(inArray(document.documentType, filters.documentTypes));
    }
    if (filters.issuingBodies?.length) {
      conditions.push(inArray(issuingBody.name, filters.issuingBodies));
    }
    if (filters.validityStatus) {
      const mappedStatus =
        VALIDITY_STATUS_MAP[filters.validityStatus.toLowerCase()];
      if (mappedStatus) {
        conditions.push(eq(document.status, mappedStatus));
      }
    }
    if (filters.issuedFrom) {
      const date = parseVbplDate(filters.issuedFrom);
      if (date) conditions.push(gte(document.enactedDate, date));
    }
    if (filters.issuedTo) {
      const date = parseVbplDate(filters.issuedTo);
      if (date) conditions.push(lte(document.enactedDate, date));
    }
    if (filters.effectiveFrom) {
      const date = parseVbplDate(filters.effectiveFrom);
      if (date) conditions.push(gte(document.effectiveDate, date));
    }
    if (filters.effectiveTo) {
      const date = parseVbplDate(filters.effectiveTo);
      if (date) conditions.push(lte(document.effectiveDate, date));
    }

    return conditions.length ? and(...conditions) : undefined;
  }

  /** Return all document IDs matching the given search filters. */
  async findDocumentIdsByFilters(
    filters: Omit<
      VbplSearchFilters,
      'documentGroups' | 'expiredFrom' | 'expiredTo'
    >,
  ): Promise<string[]> {
    const where = this.buildSearchConditions(filters);
    const rows = await this.db
      .select({ id: document.id })
      .from(document)
      .innerJoin(issuingBody, eq(document.issuingBodyId, issuingBody.id))
      .where(where);
    return rows.map((r) => r.id);
  }

  /**
   * Delete a single document by UUID with cascade: removes document_node rows,
   * document_reference rows (both source and target), and the document itself.
   */
  async deleteDocumentById(documentId: string): Promise<{
    documentId: string;
    citationId: string;
    nodesDeleted: number;
    referencesDeleted: number;
  }> {
    const doc = await this.db.query.document.findFirst({
      where: eq(document.id, documentId),
      columns: { id: true, citationId: true },
    });
    if (!doc) {
      throw new NotFoundException(`Document with ID "${documentId}" not found`);
    }

    const citationId = doc.citationId;

    const nodesDeleted = await this.db
      .delete(documentNode)
      .where(eq(documentNode.documentId, documentId))
      .returning({ id: documentNode.id });

    const refsDeleted = await this.db
      .delete(documentReference)
      .where(
        or(
          eq(documentReference.sourceDocumentId, documentId),
          eq(documentReference.targetDocumentId, documentId),
        ),
      )
      .returning({ id: documentReference.id });

    await this.db.delete(document).where(eq(document.id, documentId));

    return {
      documentId,
      citationId,
      nodesDeleted: nodesDeleted.length,
      referencesDeleted: refsDeleted.length,
    };
  }

  /** Delete multiple documents by UUID array with cascade. */
  async deleteDocumentsByIds(documentIds: string[]): Promise<
    Array<{
      documentId: string;
      citationId: string;
      nodesDeleted: number;
      referencesDeleted: number;
    }>
  > {
    const results: Array<{
      documentId: string;
      citationId: string;
      nodesDeleted: number;
      referencesDeleted: number;
    }> = [];

    for (const id of documentIds) {
      try {
        results.push(await this.deleteDocumentById(id));
      } catch {
        results.push({
          documentId: id,
          citationId: '',
          nodesDeleted: 0,
          referencesDeleted: 0,
        });
      }
    }

    return results;
  }
}

/** Convert yyyy-MM-dd (DB date string mode) to dd/mm/yyyy display format. */
function formatDateFromYYYYMMDD(dateStr: string): string {
  const [year, month, day] = dateStr.split('-');
  return `${day}/${month}/${year}`;
}

/** Map DB enum value back to Vietnamese display label. */
function mapDbStatusToDisplay(
  status: (typeof document.$inferSelect)['status'],
): string {
  const reverseMap: Record<string, string> = {
    chua_co_hieu_luc: 'Chưa có hiệu lực',
    con_hieu_luc: 'Còn hiệu lực',
    het_hieu_luc: 'Hết hiệu lực',
    het_hieu_luc_mot_phan: 'Hết hiệu lực một phần',
    ngung_hieu_luc: 'Ngưng hiệu lực',
  };
  return status ? (reverseMap[status] ?? status) : 'Chưa xác định';
}
