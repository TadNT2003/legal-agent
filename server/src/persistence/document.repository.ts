import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import Fuse from 'fuse.js';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
  SQL,
} from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type {
  ParsedVbplDocument,
  VbplSearchFilters,
  VbplSearchResult,
} from '../crawl/vbpl-document.interface';
import { extractVbplInternalId, parseVbplDate } from '../crawl/vbpl.parser';
import { foldDiacritics } from '../utils/text-normalize.util';
import {
  citationVariants,
  pickEquivalentCitationRow,
} from './citation-equivalence';
import { DRIZZLE, type DrizzleDb } from './db.module';
import { document, issuingBody, documentReference } from './schema';
import { documentNode } from './schema/document-node.schema';
import { sanitizeOrdinalForLtree } from './document-node.repository';

/**
 * Stage D audit buckets (docs/plan/stage-d-implementation-plan.md), defined
 * by what the stored columns can actually distinguish:
 * - `document`: target_document_id null, target_citation present — D1 can
 *   heal these once the target is scraped.
 * - `title_only`: target_document_id and target_citation both null — the
 *   LLM only saw a name; only D2 (re-extraction) can resolve these.
 * - `node`: target document resolved, target_node_id null. An UPPER BOUND
 *   on node-level dangling: it also contains every reference that never
 *   named a node at all (most has_basis/"Căn cứ" rows), because the
 *   original target locator isn't stored, so the two can't be told apart.
 */
export type DanglingTaxonomy = 'document' | 'title_only' | 'node';

export interface DanglingReferenceRow {
  id: string;
  sourceDocumentId: string | null;
  sourceNodeId: string | null;
  referenceType: (typeof documentReference.$inferSelect)['referenceType'];
  changeType: (typeof documentReference.$inferSelect)['changeType'];
  rawCitationText: string;
  targetCitation: string;
}

export interface DanglingReferenceListItem {
  id: string;
  sourceDocumentId: string | null;
  sourceCitation: string | null;
  sourceNodeId: string | null;
  targetDocumentId: string | null;
  targetCitation: string | null;
  referenceType: (typeof documentReference.$inferSelect)['referenceType'];
  changeType: (typeof documentReference.$inferSelect)['changeType'];
  rawCitationText: string;
  confidence: number | null;
  createdAt: Date;
}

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

/**
 * Shape written into document.rawSource on every upsert (see upsertDocument
 * below): `{ fullText: string | null, scrapedAt: string, sourceUrl: string }`.
 * Deliberately holds no date fields: "Ngày hết hiệu lực" now has its own
 * document.expiry_date column (migration 0005), alongside enacted_date/
 * effective_date, rather than being tucked into this jsonb blob — dates are
 * filtered and range-queried, which a real column does and a jsonb key does
 * not. No longer shrunk from a larger interface here — `consolidatesRawTitles`/
 * `consolidatedIntoRawTitles` were dropped once "hợp nhất" became a
 * `reference_type` (Stage C, docs/plan/reference-extraction-plan.vi.md).
 * Each reader (searchLocalDocuments, sync.service.ts's rebuildDocumentNodes)
 * casts this shape inline rather than importing a shared interface — no
 * consumer needs more than 1-2 of these 3 fields at a time.
 */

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

  /**
   * Matches across spellings of one citation ("04/2023/NĐ-CP" finds the
   * stored "4/2023/NĐ-CP") — see citation-equivalence.ts. Stage C's target
   * resolution and Stage D1's heal both go through here.
   */
  async findDocumentIdByCitation(citation: string): Promise<string | null> {
    return (await this.findDocumentByEquivalentCitation(citation))?.id ?? null;
  }

  /**
   * The stored document whose citation is `citation` or an equivalent
   * spelling of it (citation-equivalence.ts), preferring the exact spelling.
   * Also backs the "already indexed under this citation" guards, so a second
   * source can't add the same document under another spelling.
   */
  async findDocumentByEquivalentCitation(citation: string): Promise<{
    id: string;
    citationId: string;
    documentType: string;
    status: (typeof document.$inferSelect)['status'];
  } | null> {
    const variants = citationVariants(citation);
    const rows = await this.db.query.document.findMany({
      where: inArray(
        document.citationId,
        variants.map((v) => v.citation),
      ),
      columns: { id: true, citationId: true, documentType: true, status: true },
    });
    return pickEquivalentCitationRow(variants, rows);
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
    const existing = await this.findDocumentByEquivalentCitation(citation);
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
      originalDocumentUrls: parsed.originalDocumentUrls,
      rawSource: {
        fullText: parsed.fullText,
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
   * Stage D, D1 (docs/plan/stage-d-implementation-plan.md): dangling rows
   * that carry a target_citation — the only ones D1 can heal without the
   * LLM. Backed by document_reference_target_citation_idx. `targetCitation`
   * narrows the scan to one target (the single-citation heal).
   */
  async findDanglingByTargetCitation(
    targetCitation?: string,
  ): Promise<DanglingReferenceRow[]> {
    // A targeted scan covers every spelling of the citation; callers still
    // resolve each row through findDocumentIdByCitation, which applies the
    // Pháp-lệnh-only restriction (citation-equivalence.ts).
    const conditions = [
      isNull(documentReference.targetDocumentId),
      targetCitation
        ? inArray(
            documentReference.targetCitation,
            citationVariants(targetCitation).map((v) => v.citation),
          )
        : isNotNull(documentReference.targetCitation),
    ];
    return this.db
      .select({
        id: documentReference.id,
        sourceDocumentId: documentReference.sourceDocumentId,
        sourceNodeId: documentReference.sourceNodeId,
        referenceType: documentReference.referenceType,
        changeType: documentReference.changeType,
        rawCitationText: documentReference.rawCitationText,
        // Non-null by the WHERE above; the column type can't express that.
        targetCitation: sql<string>`${documentReference.targetCitation}`,
      })
      .from(documentReference)
      .where(and(...conditions));
  }

  /**
   * Points one dangling row at its now-scraped target document. Updating
   * target_document_id changes the row's dedup key (it is one of
   * insertLlmReference's 6 fields), so an equivalent resolved row may
   * already exist — e.g. Stage C was re-run on the source document
   * (`POST /sync/refs/extract-llm`) after the target got scraped, inserting
   * a resolved twin next to this stale dangling one. Updating anyway would
   * leave two identical references; instead the dangling row is deleted as
   * redundant ('merged'). Same select-then-write shape (no transaction) as
   * insertLlmReference.
   *
   * target_node_id stays null: the node locator the LLM originally saw is
   * not stored anywhere, so node-level resolution is D2's job.
   */
  async resolveDanglingReferenceTarget(
    row: Pick<
      DanglingReferenceRow,
      | 'id'
      | 'sourceDocumentId'
      | 'sourceNodeId'
      | 'referenceType'
      | 'changeType'
    >,
    targetDocumentId: string,
  ): Promise<'updated' | 'merged'> {
    const twin = await this.db.query.documentReference.findFirst({
      where: and(
        this.buildLlmReferenceDedupWhere({
          sourceDocumentId: row.sourceDocumentId,
          sourceNodeId: row.sourceNodeId,
          targetDocumentId,
          // Unused once targetDocumentId is set: a resolved target is
          // identified by its document id alone.
          targetCitation: null,
          targetNodeId: null,
          referenceType: row.referenceType,
          changeType: row.changeType,
        }),
        ne(documentReference.id, row.id),
      ),
      columns: { id: true },
    });

    if (twin) {
      await this.db
        .delete(documentReference)
        .where(eq(documentReference.id, row.id));
      return 'merged';
    }

    await this.db
      .update(documentReference)
      .set({ targetDocumentId })
      .where(eq(documentReference.id, row.id));
    return 'updated';
  }

  /**
   * Read-only audit list for Stage D (GET /reference-healing/dangling),
   * paginated. Buckets are defined by what the stored columns can actually
   * tell apart — see DanglingTaxonomy.
   */
  async listDanglingReferences(filters: {
    taxonomy: DanglingTaxonomy;
    sourceDocumentId?: string;
    referenceType?: (typeof documentReference.$inferSelect)['referenceType'];
    limit: number;
    offset: number;
  }): Promise<{ total: number; items: DanglingReferenceListItem[] }> {
    const conditions: SQL[] = [];
    switch (filters.taxonomy) {
      case 'document':
        conditions.push(
          isNull(documentReference.targetDocumentId),
          isNotNull(documentReference.targetCitation),
        );
        break;
      case 'title_only':
        conditions.push(
          isNull(documentReference.targetDocumentId),
          isNull(documentReference.targetCitation),
        );
        break;
      case 'node':
        conditions.push(
          isNotNull(documentReference.targetDocumentId),
          isNull(documentReference.targetNodeId),
        );
        break;
    }
    if (filters.sourceDocumentId) {
      conditions.push(
        eq(documentReference.sourceDocumentId, filters.sourceDocumentId),
      );
    }
    if (filters.referenceType) {
      conditions.push(
        eq(documentReference.referenceType, filters.referenceType),
      );
    }
    const where = and(...conditions);

    const [{ total }] = await this.db
      .select({ total: sql<number>`cast(count(*) as int)` })
      .from(documentReference)
      .where(where);

    const items = await this.db
      .select({
        id: documentReference.id,
        sourceDocumentId: documentReference.sourceDocumentId,
        sourceCitation: documentReference.sourceCitation,
        sourceNodeId: documentReference.sourceNodeId,
        targetDocumentId: documentReference.targetDocumentId,
        targetCitation: documentReference.targetCitation,
        referenceType: documentReference.referenceType,
        changeType: documentReference.changeType,
        rawCitationText: documentReference.rawCitationText,
        confidence: documentReference.confidence,
        createdAt: documentReference.createdAt,
      })
      .from(documentReference)
      .where(where)
      .orderBy(desc(documentReference.createdAt), asc(documentReference.id))
      .limit(filters.limit)
      .offset(filters.offset);

    return { total: Number(total), items };
  }

  /**
   * The dedup key shared by Stage C's insertLlmReference and Stage D's
   * resolveDanglingReferenceTarget — keep it the only definition, so a
   * change to what counts as "the same reference" applies to both. Source
   * ids are null-safe only for the D1 caller (legacy rows); Stage C always
   * passes non-null values, for which nullSafeEq is identical to eq.
   *
   * The target is identified by target_document_id once resolved, and by
   * target_citation only while it isn't. Without the citation fallback,
   * every unresolved reference from one node with the same type collapsed
   * into a single row ("Căn cứ Luật A; Căn cứ Luật B", neither in the
   * corpus yet, kept only A). The citation is deliberately NOT part of the
   * key once resolved: the same target reached once by citation and once by
   * title is one reference. Title-only unresolved references (no document,
   * no citation) still collapse — no stable identity is stored for them,
   * and raw_citation_text can't serve, since it varies between LLM runs and
   * Stage C re-runs on unchanged documents rely on this key to stay
   * idempotent.
   */
  private buildLlmReferenceDedupWhere(params: {
    sourceDocumentId: string | null;
    sourceNodeId: string | null;
    targetDocumentId: string | null;
    targetCitation: string | null;
    targetNodeId: string | null;
    referenceType: (typeof documentReference.$inferInsert)['referenceType'];
    changeType: (typeof documentReference.$inferInsert)['changeType'];
  }) {
    const target =
      params.targetDocumentId !== null
        ? eq(documentReference.targetDocumentId, params.targetDocumentId)
        : and(
            isNull(documentReference.targetDocumentId),
            nullSafeEq(documentReference.targetCitation, params.targetCitation),
          );
    return and(
      nullSafeEq(documentReference.sourceDocumentId, params.sourceDocumentId),
      nullSafeEq(documentReference.sourceNodeId, params.sourceNodeId),
      target,
      nullSafeEq(documentReference.targetNodeId, params.targetNodeId),
      eq(documentReference.referenceType, params.referenceType),
      nullSafeEq(documentReference.changeType, params.changeType ?? null),
    );
  }

  /**
   * Stage C's own insert path (docs/plan/reference-extraction-plan.vi.md
   * §4) — the sole document_reference writer now that the deterministic
   * path's own insertReferenceIfNotExists/insertReferenceIfNotExistsCheck
   * (4-field dedup key, predating source_node_id/target_node_id ever being
   * populated) were deleted alongside upsertRelations/extractTextReferences.
   * Key: source document + source node + target identity (document id,
   * or target_citation while unresolved — see buildLlmReferenceDedupWhere)
   * + target node + reference type + change type.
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
    confidence: number | null;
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
