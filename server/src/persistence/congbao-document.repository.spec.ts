import { randomUUID } from 'crypto';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { integer, text, sqliteTable } from 'drizzle-orm/sqlite-core';
import { CongbaoDocumentRepository } from './congbao-document.repository';
import { DocumentRepository } from './document.repository';
import type { ParsedCongbaoDocument } from '../crawl/congbao-document.interface';

const ibSchema = sqliteTable('issuing_body', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  nameEn: text('name_en'),
  authorityRank: integer('authority_rank').notNull(),
  scope: text('scope').notNull().default('national'),
  parentBodyId: text('parent_body_id'),
});

const docSchema = sqliteTable('document', {
  id: text('id').primaryKey(),
  citationId: text('citation_id').notNull().unique(),
  title: text('title').notNull(),
  documentType: text('document_type').notNull(),
  issuingBodyId: text('issuing_body_id').notNull(),
  industry: text('industry'),
  field: text('field'),
  signerName: text('signer_name'),
  signerTitle: text('signer_title'),
  enactedDate: text('enacted_date').notNull(),
  effectiveDate: text('effective_date'),
  expiryDate: text('expiry_date'),
  gazettePublishedDate: text('gazette_published_date'),
  status: text('status'),
  indexScope: text('index_scope').notNull().default('full'),
  // Deliberately kept even though document.schema.ts's real Postgres
  // isConsolidated/consolidatesDocumentId columns were dropped (Stage C
  // superseded the deterministic upsertRelations path that wrote them) —
  // this repository's own upsertDocument() never wrote these, so removing
  // them here has zero coverage value and isn't worth touching.
  isConsolidated: integer('is_consolidated', { mode: 'boolean' })
    .notNull()
    .default(false),
  consolidatesDocumentId: text('consolidates_document_id'),
  rawSource: text('raw_source', { mode: 'json' }),
  // Plain text, NOT {mode:'json'} — the real Postgres column is a native
  // .array(), whose mapToDriverValue produces a Postgres array-literal
  // string ("{a,b}"), not a JSON array ("[...]"). Declaring this as JSON
  // mode here would make any read-back (e.g. upsertDocument's own
  // "existing" lookup on a re-sync) try to JSON.parse a non-JSON string —
  // confirmed live, this is exactly what broke the re-sync tests below
  // before this was narrowed to plain text.
  originalDocumentUrls: text('original_document_urls').notNull().default('{}'),
  contentVersion: text('content_version').notNull(),
  createdAt: text('created_at'),
  updatedAt: text('updated_at'),
});

let sqlite: Database;
let db: any;
let repo: CongbaoDocumentRepository;

const makeParsed = (
  overrides?: Partial<ParsedCongbaoDocument>,
): ParsedCongbaoDocument => ({
  sourceUrl:
    'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-58-2014-nd-cp-5062.htm',
  title:
    'Nghị định số 58/2014/NĐ-CP quy định chức năng, nhiệm vụ, quyền hạn và cơ cấu tổ chức của Bộ Nội vụ.',
  attributes: {
    citation: '58/2014/NĐ-CP',
    documentType: 'Nghị định',
    issuingBody: 'CHÍNH PHỦ',
    issuedDateRaw: '16/06/2014',
    effectiveDateRaw: '05/08/2014',
    signerName: 'NGUYỄN TẤN DŨNG',
    signerTitle: null,
    industry: null,
    field: null,
    expiryDateRaw: null,
    validityStatusRaw: null,
  },
  fullText: 'Điều 1. Vị trí và chức năng...',
  extractionMethod: 'pdf',
  textNormalization: null,
  attachmentFileUrls: ['https://g7.cdnchinhphu.vn/api/download/stream?x'],
  relations: [],
  ...overrides,
});

describe('CongbaoDocumentRepository (SQLite integration)', () => {
  beforeAll(() => {
    sqlite = new Database(':memory:');
    sqlite.function('gen_random_uuid', () => randomUUID());
    // document.schema.ts's real Postgres columns use .defaultNow() for
    // created_at/updated_at — drizzle's insert builder emits a literal
    // now() call for any column omitted from .values(), even against this
    // sqlite test double, so it needs a matching function registered (same
    // pattern as document.repository.integration.spec.ts/
    // document-node.repository.integration.spec.ts).
    sqlite.function('now', { deterministic: false }, () =>
      new Date().toISOString(),
    );
    // document.schema.ts's rawSource is a real Postgres jsonb() column —
    // its object->string mapping is a pg-dialect concern the sqlite-core
    // query builder never invokes, so a raw JS object still reaches
    // better-sqlite3's bind step here and it rejects anything that isn't a
    // number/string/bigint/buffer/null. Same workaround as
    // document.repository.integration.spec.ts: intercept bound values and
    // JSON.stringify plain objects before they reach the driver.
    const origPrepare = sqlite.prepare.bind(sqlite);
    const serializeVal = (v: any) => {
      // better-sqlite3 only binds numbers/strings/bigints/buffers/null.
      // isConsolidated below is a vestigial sqlite-mirror-only column (the
      // real Postgres document.isConsolidated/consolidatesDocumentId were
      // dropped once Stage C's LLM extraction replaced the deterministic
      // upsertRelations path that used to populate them — kept here only so
      // this file's docSchema still inserts/reads cleanly); this bool->0/1
      // conversion is generic and harmless to leave in regardless, same
      // treatment as jsonb/array-typed columns needing JSON.stringify below.
      if (typeof v === 'boolean') return v ? 1 : 0;
      return typeof v === 'object' && v !== null && !Buffer.isBuffer(v)
        ? JSON.stringify(v)
        : v;
    };
    (sqlite as any).prepare = (sql: string) => {
      const stmt = origPrepare(sql);
      // Captured once, before any reassignment below — better-sqlite3's own
      // .raw() mutates and returns *this same* statement object rather than
      // a distinct one, so re-fetching `.all`/`.get` off its return value
      // (the pattern document.repository.integration.spec.ts uses) resolves
      // back to this file's own already-wrapped stmt.all/stmt.get and runs
      // the statement a second time — harmless for a plain SELECT, but a
      // real second INSERT execution (confirmed live: a fresh-document
      // upsertDocument().returning() call ran twice, the second attempt
      // then failing to rebind an already-JSON-stringified value). Reusing
      // these true-native closures instead of re-deriving them from the
      // (aliased) raw-mode object avoids that entirely.
      const origRun = stmt.run.bind(stmt);
      const origAll = stmt.all.bind(stmt);
      const origGet = stmt.get.bind(stmt);
      const origRaw = stmt.raw.bind(stmt);
      stmt.run = (...args: any[]) => origRun(...args.map(serializeVal));
      stmt.all = (...args: any[]) => origAll(...args.map(serializeVal));
      stmt.get = (...args: any[]) => origGet(...args.map(serializeVal));
      stmt.raw = () => {
        origRaw();
        return {
          all: (...args: any[]) => origAll(...args.map(serializeVal)),
          get: (...args: any[]) => origGet(...args.map(serializeVal)),
        };
      };
      return stmt;
    };
    sqlite.exec(`
      CREATE TABLE issuing_body (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        name_en TEXT,
        authority_rank INTEGER NOT NULL,
        scope TEXT NOT NULL DEFAULT 'national',
        parent_body_id TEXT
      );
      CREATE TABLE document (
        id TEXT PRIMARY KEY,
        citation_id TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        document_type TEXT NOT NULL,
        issuing_body_id TEXT NOT NULL,
        industry TEXT,
        field TEXT,
        signer_name TEXT,
        signer_title TEXT,
        enacted_date TEXT NOT NULL,
        effective_date TEXT,
        expiry_date TEXT,
        gazette_published_date TEXT,
        status TEXT,
        index_scope TEXT NOT NULL DEFAULT 'full',
        is_consolidated INTEGER NOT NULL DEFAULT 0,
        consolidates_document_id TEXT,
        raw_source TEXT,
        original_document_urls TEXT NOT NULL DEFAULT '[]',
        content_version TEXT NOT NULL,
        created_at TEXT,
        updated_at TEXT
      );
    `);
    db = drizzle(sqlite, {
      schema: { issuingBody: ibSchema, document: docSchema },
    });
    repo = new CongbaoDocumentRepository(db, new DocumentRepository(db));
  });

  afterAll(() => {
    sqlite.close();
  });

  beforeEach(() => {
    sqlite.exec('DELETE FROM document');
    sqlite.exec('DELETE FROM issuing_body');
  });

  describe('upsertDocument', () => {
    it('inserts a new document, resolving a fresh issuing_body row', async () => {
      const result = await repo.upsertDocument(makeParsed());

      expect(result.changed).toBe(true);
      expect(result.documentId).toBeTruthy();

      const row = sqlite
        .prepare('SELECT * FROM document WHERE id = ?')
        .get(result.documentId) as any;
      expect(row.citation_id).toBe('58/2014/NĐ-CP');
      expect(row.document_type).toBe('Nghị định');
      expect(row.enacted_date).toBe('2014-06-16');
      expect(row.effective_date).toBe('2014-08-05');
      expect(row.index_scope).toBe('full');
      expect(JSON.parse(row.raw_source).source).toBe('congbao.chinhphu.vn');
      expect(JSON.parse(row.raw_source).sourceUrl).toBe(makeParsed().sourceUrl);

      const ib = sqlite
        .prepare('SELECT * FROM issuing_body WHERE id = ?')
        .get(row.issuing_body_id) as any;
      expect(ib.name).toBe('CHÍNH PHỦ');
    });

    it('is a no-op re-sync when content_version is unchanged', async () => {
      const first = await repo.upsertDocument(makeParsed());
      const second = await repo.upsertDocument(makeParsed());

      expect(second.changed).toBe(false);
      expect(second.documentId).toBe(first.documentId);
    });

    it('updates the row when content actually changed', async () => {
      const first = await repo.upsertDocument(makeParsed());
      const second = await repo.upsertDocument(
        makeParsed({ fullText: 'Điều 1. Nội dung mới đã sửa đổi.' }),
      );

      expect(second.changed).toBe(true);
      expect(second.documentId).toBe(first.documentId);
    });

    it('stores the original text and normalization profile alongside the normalized fullText', async () => {
      const normalization = {
        profile: 'congbao-pdf' as const,
        originalText: 'Điều 1. Vị trí\nvà chức năng...',
        applied: {
          doubledApostropheQuotes: 0,
          nfcNormalized: 0,
          blankLinesDropped: 0,
          wrappedReferencesJoined: 0,
          congbaoRunningHeadersStripped: 0,
          hardWrapsReflowed: 1,
        },
      };
      const result = await repo.upsertDocument(
        makeParsed({
          fullText: 'Điều 1. Vị trí và chức năng...',
          textNormalization: normalization,
        }),
      );

      const row = sqlite
        .prepare('SELECT raw_source FROM document WHERE id = ?')
        .get(result.documentId) as { raw_source: string };
      const rawSource = JSON.parse(row.raw_source);
      expect(rawSource.fullText).toBe('Điều 1. Vị trí và chức năng...');
      expect(rawSource.originalText).toBe(normalization.originalText);
      expect(rawSource.textNormalization).toEqual({
        profile: 'congbao-pdf',
        applied: normalization.applied,
      });
    });

    it('keys content_version on the original text, so a normalization-rule change alone is not a content change', async () => {
      const normalization = (fullText: string) => ({
        fullText,
        textNormalization: {
          profile: 'congbao-pdf' as const,
          originalText: 'Điều 1. Vị trí\nvà chức năng...',
          applied: {
            doubledApostropheQuotes: 0,
            nfcNormalized: 0,
            blankLinesDropped: 0,
            wrappedReferencesJoined: 0,
            congbaoRunningHeadersStripped: 0,
            hardWrapsReflowed: 0,
          },
        },
      });
      await repo.upsertDocument(
        makeParsed(normalization('Điều 1. Vị trí\nvà chức năng...')),
      );
      const second = await repo.upsertDocument(
        makeParsed(normalization('Điều 1. Vị trí và chức năng...')),
      );

      expect(second.changed).toBe(false);
    });

    it('reuses an existing issuing_body row rather than creating a duplicate', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-existing', 'CHÍNH PHỦ', 5, 'national')`,
      );

      const result = await repo.upsertDocument(makeParsed());

      const row = sqlite
        .prepare('SELECT issuing_body_id FROM document WHERE id = ?')
        .get(result.documentId) as any;
      expect(row.issuing_body_id).toBe('ib-existing');
      const count = sqlite
        .prepare(
          `SELECT COUNT(*) as cnt FROM issuing_body WHERE name = 'CHÍNH PHỦ'`,
        )
        .get() as any;
      expect(count.cnt).toBe(1);
    });

    it('skips (does not insert) when another source already holds this citation', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, raw_source) VALUES ('doc-vbpl', '58/2014/NĐ-CP', 'Existing from vbpl.vn', 'Nghị định', 'ib-1', '2014-06-16', 'v1', '{"sourceUrl":"https://vbpl.vn/other-url"}')`,
      );

      const result = await repo.upsertDocument(makeParsed());

      expect(result.documentId).toBeNull();
      expect(result.skippedReason).toMatch(/already indexed/);
      const count = sqlite
        .prepare('SELECT COUNT(*) as cnt FROM document')
        .get() as any;
      expect(count.cnt).toBe(1);
    });

    it('skips when another source holds the citation under another spelling (§35)', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'CHÍNH PHỦ', 5, 'national')`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, raw_source) VALUES ('doc-vanban', '04/2023/NĐ-CP', 'Existing from vanban', 'Nghị định', 'ib-1', '2023-02-13', 'v1', '{"sourceUrl":"https://vanban.chinhphu.vn/other-url"}')`,
      );
      const parsed = makeParsed();

      const result = await repo.upsertDocument({
        ...parsed,
        attributes: { ...parsed.attributes, citation: '4/2023/NĐ-CP' },
      });

      expect(result.documentId).toBeNull();
      expect(result.skippedReason).toMatch(/doc-vanban/);
    });

    it('re-writes the row when force=true even though content_version is unchanged', async () => {
      const first = await repo.upsertDocument(makeParsed());
      const second = await repo.upsertDocument(makeParsed(), true);

      expect(second.changed).toBe(true);
      expect(second.documentId).toBe(first.documentId);
    });

    it('throws when "Ngày ban hành" is unparseable', async () => {
      await expect(
        repo.upsertDocument(
          makeParsed({
            attributes: { ...makeParsed().attributes, issuedDateRaw: null },
          }),
        ),
      ).rejects.toThrow(/Ngày ban hành/);
    });
  });

  describe('withTx', () => {
    it('returns a repository bound to the given db handle, rebinding its own DocumentRepository too', () => {
      const bound = repo.withTx(db);
      expect(bound).toBeInstanceOf(CongbaoDocumentRepository);
      expect(bound.getDb()).toBe(db);
    });
  });
});
