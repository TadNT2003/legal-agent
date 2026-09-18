import {
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  real,
  index,
} from 'drizzle-orm/pg-core';
import { document } from './document.schema';
import { documentNode } from './document-node.schema';

// Extended beyond docs/schema/legal-agent.dbml's 8 values — see the
// law-index plan's Context section for the full vbpl.vn-vs-DBML gap
// analysis this resolves. Notably: `guides`/`has_basis`/`explains`/
// `promulgates` added (vbpl.vn tracks each as its own distinct relation
// category vs. all colliding into `implements`/nothing).
//
// `consolidates` — history: a `consolidated_by` value was dropped early on as
// "redundant with document.isConsolidated/consolidatesDocumentId", back when
// consolidation tracking lived on `document` itself, separate from this
// table. `reference-extraction-plan.vi.md`'s Stage C reintroduces it here
// under a different name and direction (`consolidates`, not
// `consolidated_by`: a VBHN document declares in its own full text which
// source documents it consolidates — the only direction extractable from
// text, regardless of scrape order) once `document.isConsolidated`/
// `consolidatesDocumentId` are retired (dropped in a later migration, once
// Stage C's deterministic-extraction replacement ships — see that plan's §8
// rollout phases).
export const referenceTypeEnum = pgEnum('reference_type', [
  'cites',
  'amends',
  'repeals',
  'corrects',
  'implements',
  'guides',
  'has_basis',
  'explains',
  'promulgates',
  'consolidates',
  // Not sourced from vbpl.vn's Lược đồ tab — kept for the future LLM-based
  // definition-extraction use case database-design.md designed it for.
  'defines_term',
]);

// Only 3 values (vs. DBML's 4: replace/add/repeal/suspend) — `repeal` is
// redundant with the standalone `repeals` reference_type above; `add` isn't
// distinguishable from a generic `amends` at document-level granularity (that
// distinction only becomes knowable once document_node lands). `suspend` is
// split into suspend_execution ("đình chỉ thi hành", Điều 3.1) and
// suspend_effect ("tạm ngưng hiệu lực", Điều 56) — legally distinct concepts
// vbpl.vn itself tracks as separate relation categories.
export const changeTypeEnum = pgEnum('change_type', [
  'replace',
  'suspend_execution',
  'suspend_effect',
]);

export const extractionMethodEnum = pgEnum('extraction_method', [
  'deterministic',
  'llm',
]);

export const documentReference = pgTable(
  'document_reference',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceDocumentId: uuid('source_document_id').references(() => document.id),
    targetDocumentId: uuid('target_document_id').references(() => document.id),
    // Re-added now that document_node exists (was previously omitted per this
    // file's own comment — "re-add once that table exists"). Node-level
    // resolution (parsing "khoản 2 Điều 5 của ..." down to an exact
    // document_node row) ships as part of Stage C
    // (reference-extraction-plan.vi.md §3) — these columns go from always-null
    // to routinely populated once that lands.
    //
    // ON DELETE differs by direction on purpose (reference-extraction-plan.vi.md
    // §3's "ON DELETE" decision): a `document_node` tree gets deleted and
    // reinserted wholesale on every re-sync (`syncNodes()`) or explicit
    // `POST /sync/nodes/rebuild` — with no `onDelete` clause (the prior state
    // of this file), Postgres's default `NO ACTION` would throw a live FK
    // violation the moment any row here pointed at a node about to be deleted,
    // the instant these columns stop being permanently null.
    // - source_node_id → CASCADE: safe because Stage C is required to run
    //   again immediately after every node rebuild that reports
    //   `nodeSyncOutcome === 'synced'` (§3/§6b) — a cascaded delete here is
    //   regenerated within the same request, not a real loss.
    // - target_node_id → SET NULL: the target document/node tree may belong
    //   to a *different* document than the one being rebuilt, with no Stage C
    //   re-run of its own queued — nulling only this column (keeping
    //   target_document_id/target_citation intact) turns it into the
    //   "node-level dangling" case Stage D must heal separately, instead of
    //   losing the row's document-level resolution too.
    sourceNodeId: uuid('source_node_id').references(() => documentNode.id, {
      onDelete: 'cascade',
    }),
    targetNodeId: uuid('target_node_id').references(() => documentNode.id, {
      onDelete: 'set null',
    }),
    referenceType: referenceTypeEnum('reference_type').notNull(),
    changeType: changeTypeEnum('change_type'),
    rawCitationText: text('raw_citation_text').notNull(),
    // Citation string of the source/target document, populated by Stage C
    // (reference-extraction-plan.vi.md §3) alongside every row it writes —
    // always available for the source (the document being walked is already
    // known), and always populated for the target even when target_document_id
    // is null (dangling), specifically so Stage D can heal from it later
    // without re-deriving a citation out of free-form raw_citation_text.
    // source_citation's exact consumer/role beyond "readily available data"
    // is still unconfirmed (see the plan) — not invented here.
    sourceCitation: text('source_citation'),
    targetCitation: text('target_citation'),
    extractionMethod: extractionMethodEnum('extraction_method')
      .notNull()
      .default('deterministic'),
    confidence: real('confidence'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  // Performance indexes for the scraper's hot paths. Must live in this
  // extraConfig callback, not as standalone `index(...).on(documentReference.x)`
  // exports — the columns handed to a standalone `.on()` call are plain
  // PgColumn instances with no `defaultConfig`, which crashes
  // (`"undefined" is not valid JSON` inside drizzle-orm's IndexBuilderOn.on,
  // confirmed live: it JSON.parses `it.defaultConfig`) the moment this module
  // loads. Only the `table` passed into this callback carries the
  // ExtraConfigColumn wrapper that actually has `defaultConfig`.
  //
  // The resolved-edge and unresolved-edge *unique* indexes from 0000 were
  // dropped in 0001 due to the NULL-in-unique-index footgun (see below), but
  // plain (non-unique) indexes on the same columns are safe and dramatically
  // speed up the per-document heal and insertLlmReference's dedup selects
  // (document.repository.ts — Stage C's write path, reference-extraction-plan.vi.md,
  // which replaced the old insertReferenceIfNotExists/upsertRelations pair
  // these indexes were originally added for).
  //
  // source_node_id/target_node_id added 2026-08-07 alongside
  // document_node's own new indexes — same missing-index-on-an-FK-column
  // pathology: deleting a document_node row makes Postgres check these two
  // columns for a still-referencing document_reference row, and without an
  // index that check is a full table scan per deleted row.
  (table) => [
    index('document_reference_source_doc_idx').on(table.sourceDocumentId),
    index('document_reference_target_doc_idx').on(table.targetDocumentId),
    index('document_reference_source_node_idx').on(table.sourceNodeId),
    index('document_reference_target_node_idx').on(table.targetNodeId),
    // Backs Stage D's dangling-reference heal scan
    // (`WHERE target_document_id IS NULL AND target_citation IS NOT NULL`,
    // reference-extraction-plan.vi.md §5) — without it that scan is a full
    // table scan that gets slower as document_reference grows.
    index('document_reference_target_citation_idx').on(table.targetCitation),
  ],
);

// Deliberately no DB-level unique index for dedup here. A pair of partial
// unique indexes (source/target/type/changeType WHERE target IS NULL, and
// its mirror) was tried first and hit a real Postgres footgun, confirmed
// against a live re-scrape: standard unique indexes never treat two NULLs as
// equal, so rows with a null changeType — the common case, since only
// `amends` ever sets one — never actually conflicted, and duplicates piled
// up on every re-sync. The proper DB-level fix needs `NULLS NOT DISTINCT`,
// which drizzle-orm's `uniqueIndex` builder can't express for a *partial*
// index in the installed version. Deduping at the application layer instead —
// document.repository.ts's insertLlmReference (Stage C's write path) uses the
// same select-then-insert pattern its resolveOrCreateIssuingBody already
// does — sidesteps the whole class of NULL-in-unique-index subtleties.
