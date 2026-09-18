import { randomUUID } from 'crypto';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { integer, text, sqliteTable } from 'drizzle-orm/sqlite-core';
import { ChinhPhuDocumentRepository } from './chinhphu-document.repository';
import { DocumentRepository } from './document.repository';
import type { ParsedChinhPhuDocument } from '../crawl/chinhphu-document.interface';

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
  // Plain text, NOT {mode:'json'} — see congbao-document.repository.spec.ts's
  // own comment on why (Postgres native .array() vs. a JSON array string).
  originalDocumentUrls: text('original_document_urls').notNull().default('{}'),
  contentVersion: text('content_version').notNull(),
  createdAt: text('created_at'),
  updatedAt: text('updated_at'),
});

let sqlite: Database;
let db: any;
let repo: ChinhPhuDocumentRepository;

const makeParsed = (
  overrides?: Partial<ParsedChinhPhuDocument>,
): ParsedChinhPhuDocument => ({
  sourceUrl: 'https://vanban.chinhphu.vn/?pageid=27160&docid=219000',
  title: 'Luật Test',
  attributes: {
    citation: '51/2024/QH15',
    documentType: 'Luật',
    issuingBody: 'Quốc hội',
    issuedDateRaw: '18/01/2024',
    signerName: 'Nguyễn Thị Kim Ngân',
    signerTitle: null,
    industry: null,
    field: null,
    effectiveDateRaw: null,
    expiryDateRaw: null,
    validityStatusRaw: null,
  },
  fullText: null,
  extractionMethod: null,
  attachmentFileUrls: ['https://cdn.chinhphu.vn/files/51-2024-qh15.pdf'],
  ...overrides,
});

describe('ChinhPhuDocumentRepository (SQLite integration)', () => {
  beforeAll(() => {
    sqlite = new Database(':memory:');
    sqlite.function('gen_random_uuid', () => randomUUID());
    sqlite.function('now', { deterministic: false }, () =>
      new Date().toISOString(),
    );
    // Same better-sqlite3 bind-value workaround as
    // congbao-document.repository.spec.ts's own comment explains in full —
    // document.schema.ts's real Postgres jsonb columns need serializing
    // before they reach better-sqlite3's driver; the boolean->0/1 leg below
    // is now only exercised by this file's own vestigial isConsolidated
    // mirror column (see its declaration below), since the real Postgres
    // column was dropped.
    const origPrepare = sqlite.prepare.bind(sqlite);
    const serializeVal = (v: any) => {
      if (typeof v === 'boolean') return v ? 1 : 0;
      return typeof v === 'object' && v !== null && !Buffer.isBuffer(v)
        ? JSON.stringify(v)
        : v;
    };
    (sqlite as any).prepare = (sql: string) => {
      const stmt = origPrepare(sql);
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
    repo = new ChinhPhuDocumentRepository(db, new DocumentRepository(db));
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
      expect(row.citation_id).toBe('51/2024/QH15');
      expect(row.index_scope).toBe('metadata_only');
      expect(JSON.parse(row.raw_source).source).toBe('vanban.chinhphu.vn');
    });

    it('is a no-op re-sync when content_version is unchanged', async () => {
      const first = await repo.upsertDocument(makeParsed());
      const second = await repo.upsertDocument(makeParsed());

      expect(second.changed).toBe(false);
      expect(second.documentId).toBe(first.documentId);
    });

    it('re-writes the row when force=true even though content_version is unchanged', async () => {
      const first = await repo.upsertDocument(makeParsed());
      const second = await repo.upsertDocument(makeParsed(), true);

      expect(second.changed).toBe(true);
      expect(second.documentId).toBe(first.documentId);
    });

    it('updates the row when content actually changed', async () => {
      const first = await repo.upsertDocument(makeParsed());
      const second = await repo.upsertDocument(
        makeParsed({ fullText: 'Điều 1. Nội dung mới.' }),
      );

      expect(second.changed).toBe(true);
      expect(second.documentId).toBe(first.documentId);
    });

    it('skips (does not insert) when another source already holds this citation', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, raw_source) VALUES ('doc-vbpl', '51/2024/QH15', 'Existing from vbpl.vn', 'Luật', 'ib-1', '2024-01-18', 'v1', '{"sourceUrl":"https://vbpl.vn/other-url"}')`,
      );

      const result = await repo.upsertDocument(makeParsed());

      expect(result.documentId).toBeNull();
      expect(result.skippedReason).toMatch(/already indexed/);
      const count = sqlite
        .prepare('SELECT COUNT(*) as cnt FROM document')
        .get() as any;
      expect(count.cnt).toBe(1);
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
      expect(bound).toBeInstanceOf(ChinhPhuDocumentRepository);
      expect(bound.getDb()).toBe(db);
    });
  });
});
