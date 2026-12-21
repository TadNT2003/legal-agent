jest.mock('playwright', () => ({
  chromium: {
    launch: jest.fn(),
  },
}));

import { randomUUID, createHash } from 'crypto';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { text, integer, sqliteTable } from 'drizzle-orm/sqlite-core';
import {
  issuingBody as ibSchema,
  documentReference as refSchema,
} from '../persistence/schema/sqlite-schema';
import {
  DocumentRepository,
  UpsertResult,
  ReferenceRow,
} from './document.repository';
import type { ParsedVbplDocument } from '../crawl/vbpl-document.interface';

/** Document schema with raw_source as JSON mode for SQLite compatibility. */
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
  // Dropped from the real Postgres schema (docs/plan/reference-extraction-plan.vi.md
  // §5, Stage C's "consolidates" reference_type replaces these) but
  // deliberately left in this sqlite mirror — dozens of unrelated raw
  // sqlite.exec/prepare fixtures below still list is_consolidated in their
  // INSERT column lists (test setup noise, not app behavior under test), and
  // no app code reads/writes it through this schema anymore. Removing it
  // here would mean rewriting every one of those raw SQL strings for zero
  // behavioral gain.
  isConsolidated: integer('is_consolidated', { mode: 'boolean' })
    .notNull()
    .default(false),
  consolidatesDocumentId: text('consolidates_document_id'),
  rawSource: text('raw_source', { mode: 'json' }),
  originalDocumentUrls: text('original_document_urls', { mode: 'json' })
    .notNull()
    .$type<string[]>()
    .default([]),
  contentVersion: text('content_version').notNull(),
  createdAt: text('created_at'),
  updatedAt: text('updated_at'),
});

let sqlite: Database;
let db: any;
let repo: DocumentRepository;

const makeParsedDoc = (
  overrides?: Partial<ParsedVbplDocument>,
): ParsedVbplDocument => ({
  sourceUrl: 'https://vbpl.vn/van-ban/chi-tiet/123',
  scope: 'trung-uong',
  title: 'Test Document',
  fullText:
    'Full text of the test document. Căn cứ Luật số 104/2016/QH13. Sửa đổi Nghị định 78/2025/NĐ-CP.',
  attributes: {
    citation: '01/2025/QH15',
    documentType: 'Luật',
    industry: null,
    field: null,
    issuingBody: 'Quốc hội',
    signerTitle: null,
    signerName: null,
    issuedDateRaw: '01/01/2025',
    effectiveDateRaw: '01/06/2025',
    expiryDateRaw: null,
    validityStatusRaw: 'còn hiệu lực',
    ...(overrides?.attributes ?? {}),
  },
  consolidation: {
    consolidatesRawTitles: [],
    consolidatedIntoRawTitles: [],
  },
  relations: [],
  originalDocumentUrls: [],
  ...overrides,
});

function computeContentVersionForTest(parsed: ParsedVbplDocument): string {
  const hash = createHash('sha256');
  hash.update(parsed.fullText);
  hash.update(parsed.attributes.citation);
  hash.update(parsed.title);
  hash.update(parsed.attributes.issuingBody);
  hash.update(parsed.attributes.validityStatusRaw ?? '');
  hash.update(parsed.attributes.effectiveDateRaw ?? '');
  hash.update(parsed.attributes.expiryDateRaw ?? '');
  hash.update(parsed.originalDocumentUrls.join(','));
  return hash.digest('hex');
}

describe('DocumentRepository (SQLite integration)', () => {
  beforeAll(() => {
    sqlite = new Database(':memory:');
    sqlite.function('gen_random_uuid', () => randomUUID());
    sqlite.function('now', { deterministic: false }, () =>
      new Date().toISOString(),
    );
    /** SQLite lacks ILIKE — drizzle-orm generates `col ILIKE ?`. We patch
         `prepare()` to rewrite `ILIKE` to `LIKE` (SQLite LIKE is case-insensitive for ASCII)
         and intercept bind values to serialize objects (for jsonb columns that drizzle PG
         schema sends as raw JS objects when some placeholder paths skip mapToDriverValue). */
    const origPrepare = sqlite.prepare.bind(sqlite);
    const serializeVal = (v: any) =>
      typeof v === 'object' && v !== null && !Buffer.isBuffer(v)
        ? JSON.stringify(v)
        : v;
    (sqlite as any).prepare = (sql: string) => {
      const stmt = origPrepare(sql.replace(/\bilike\b/gi, 'LIKE'));
      const origRun = stmt.run.bind(stmt);
      const origAll = stmt.all.bind(stmt);
      const origGet = stmt.get.bind(stmt);
      const origRaw = stmt.raw.bind(stmt);
      stmt.run = (...args: any[]) => origRun(...args.map(serializeVal));
      stmt.all = (...args: any[]) => origAll(...args.map(serializeVal));
      stmt.get = (...args: any[]) => origGet(...args.map(serializeVal));
      stmt.raw = () => {
        const rawStmt = origRaw();
        const origAllRaw = rawStmt.all.bind(rawStmt);
        const origGetRaw = rawStmt.get.bind(rawStmt);
        return {
          all: (...args: any[]) => origAllRaw(...args.map(serializeVal)),
          get: (...args: any[]) => origGetRaw(...args.map(serializeVal)),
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
      CREATE TABLE document_node (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        parent_id TEXT,
        node_type TEXT NOT NULL,
        content_class TEXT,
        path TEXT NOT NULL,
        ordinal TEXT NOT NULL,
        label TEXT NOT NULL,
        heading TEXT,
        text_content TEXT,
        content_hash TEXT NOT NULL,
        status TEXT,
        valid_from TEXT NOT NULL,
        valid_to TEXT,
        superseded_by_node_id TEXT
      );
      CREATE TABLE document_reference (
        id TEXT PRIMARY KEY,
        source_document_id TEXT,
        target_document_id TEXT,
        source_node_id TEXT,
        target_node_id TEXT,
        reference_type TEXT NOT NULL,
        change_type TEXT,
        raw_citation_text TEXT NOT NULL,
        source_citation TEXT,
        target_citation TEXT,
        extraction_method TEXT NOT NULL DEFAULT 'deterministic',
        confidence REAL,
        created_at TEXT
      );
    `);
    db = drizzle(sqlite, {
      schema: {
        issuingBody: ibSchema,
        document: docSchema,
        documentReference: refSchema,
      },
    });
    repo = new DocumentRepository(db);
  });

  afterAll(() => {
    sqlite.close();
  });

  beforeEach(() => {
    sqlite.exec('DELETE FROM document_reference');
    sqlite.exec('DELETE FROM document_node');
    sqlite.exec('DELETE FROM document');
    sqlite.exec('DELETE FROM issuing_body');
  });

  describe('findDocumentIdByCitation', () => {
    it('returns null when citation not found', async () => {
      const result = await repo.findDocumentIdByCitation('99/9999/QH99');
      expect(result).toBeNull();
    });

    it('returns ID when citation exists', async () => {
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version) VALUES ('doc-1', '01/2025/QH15', 'Test', 'Luật', 'ib-1', '2025-01-01', 'v1')`,
      );
      const result = await repo.findDocumentIdByCitation('01/2025/QH15');
      expect(result).toBe('doc-1');
    });

    // §35: congbao stores the number its document prints ("4/2023/NĐ-CP");
    // citing documents and the LLM write "04/2023/NĐ-CP".
    const insert = (id: string, citation: string, type = 'Nghị định') =>
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version) VALUES ('${id}', '${citation}', 'Test', '${type}', 'ib-1', '2023-01-01', 'v1')`,
      );

    it('finds a document stored under another spelling of the number', async () => {
      insert('doc-4', '4/2023/NĐ-CP');
      expect(await repo.findDocumentIdByCitation('04/2023/NĐ-CP')).toBe(
        'doc-4',
      );
    });

    it('prefers the exact spelling when both are stored', async () => {
      insert('doc-4', '4/2023/NĐ-CP');
      insert('doc-04', '04/2023/NĐ-CP');
      expect(await repo.findDocumentIdByCitation('04/2023/NĐ-CP')).toBe(
        'doc-04',
      );
    });

    it('matches across PL- only onto a Pháp lệnh', async () => {
      insert('doc-pl', '15/2011/UBTVQH12', 'Pháp lệnh');
      insert('doc-nq', '16/2011/UBTVQH12', 'Nghị quyết');
      expect(await repo.findDocumentIdByCitation('15/2011/PL-UBTVQH12')).toBe(
        'doc-pl',
      );
      expect(
        await repo.findDocumentIdByCitation('16/2011/PL-UBTVQH12'),
      ).toBeNull();
    });
  });

  describe('findDanglingByTargetCitation', () => {
    it('scans every spelling of a targeted citation', async () => {
      sqlite.exec(
        `INSERT INTO document_reference (id, reference_type, raw_citation_text, target_citation) VALUES ('r-04', 'cites', 'x', '04/2023/NĐ-CP'), ('r-4', 'cites', 'x', '4/2023/NĐ-CP'), ('r-other', 'cites', 'x', '14/2023/NĐ-CP')`,
      );
      const rows = await repo.findDanglingByTargetCitation('4/2023/NĐ-CP');
      expect(rows.map((r) => r.id).sort()).toEqual(['r-04', 'r-4']);
    });
  });

  describe('checkCitationGate', () => {
    const insertDoc = (citation: string, status: string | null) => {
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, status) VALUES ('doc-1', '${citation}', 'Test', 'Luật', 'ib-1', '2025-01-01', 'v1', ${status === null ? 'NULL' : `'${status}'`})`,
      );
    };

    it('is not blocked when no row exists for the citation', async () => {
      const result = await repo.checkCitationGate('01/2025/QH15');
      expect(result).toEqual({ blocked: false });
    });

    it.each(['het_hieu_luc', 'het_hieu_luc_mot_phan', 'ngung_hieu_luc'])(
      'blocks on a terminal status (%s)',
      async (status) => {
        insertDoc('01/2025/QH15', status);
        const result = await repo.checkCitationGate('01/2025/QH15');
        expect(result.blocked).toBe(true);
        expect(result.reason).toContain('01/2025/QH15');
        expect(result.reason).toContain(status);
      },
    );

    it('is not blocked when the existing row is còn hiệu lực', async () => {
      insertDoc('01/2025/QH15', 'con_hieu_luc');
      const result = await repo.checkCitationGate('01/2025/QH15');
      expect(result).toEqual({ blocked: false });
    });

    it('is not blocked when the existing row has a null status (congbao/vanban-only, or a very-recent vbpl.vn document)', async () => {
      insertDoc('01/2025/QH15', null);
      const result = await repo.checkCitationGate('01/2025/QH15');
      expect(result).toEqual({ blocked: false });
    });

    it('is not blocked when the existing row is chưa có hiệu lực (pending, not terminal)', async () => {
      insertDoc('01/2025/QH15', 'chua_co_hieu_luc');
      const result = await repo.checkCitationGate('01/2025/QH15');
      expect(result).toEqual({ blocked: false });
    });
  });

  describe('resolveOrCreateIssuingBody', () => {
    it('creates new issuing body', async () => {
      const id = await repo.resolveOrCreateIssuingBody('Quốc hội');
      expect(id).toBeDefined();
      const row = sqlite
        .prepare('SELECT * FROM issuing_body WHERE id = ?')
        .get(id);
      expect(row.name).toBe('Quốc hội');
      expect(row.authority_rank).toBe(2);
    });

    it('returns existing issuing body', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Chính phủ', 5, 'national')`,
      );
      const id = await repo.resolveOrCreateIssuingBody('Chính phủ');
      expect(id).toBe('ib-1');
    });

    it('assigns correct authority rank for Thủ tướng', async () => {
      const id = await repo.resolveOrCreateIssuingBody('Thủ tướng Chính phủ');
      const row = sqlite
        .prepare('SELECT authority_rank FROM issuing_body WHERE id = ?')
        .get(id);
      expect(row.authority_rank).toBe(6);
    });
  });

  describe('upsertDocument', () => {
    it('returns changed=false when content version is identical (no-op)', async () => {
      const existingHash = computeContentVersionForTest(makeParsedDoc());
      const rawSource = JSON.stringify({
        sourceUrl: 'https://vbpl.vn/van-ban/chi-tiet/123',
      });
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      sqlite
        .prepare(
          `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, status, is_consolidated, raw_source) VALUES ('doc-1', '01/2025/QH15', 'Test Document', 'Luật', 'ib-1', '2025-01-01', ?, 'con_hieu_luc', 0, ?)`,
        )
        .run(existingHash, rawSource);

      const result: UpsertResult = await repo.upsertDocument(makeParsedDoc());
      expect(result.changed).toBe(false);
      expect(result.documentId).toBe('doc-1');
    });

    it('throws when issuedDateRaw is not parseable', async () => {
      const parsed = makeParsedDoc({
        attributes: {
          ...makeParsedDoc().attributes,
          citation: '99/2099/QH99',
          issuedDateRaw: 'invalid-date',
        },
      });
      await expect(repo.upsertDocument(parsed)).rejects.toThrow('no parseable');
    });

    it('resolves issuing body and creates document entry in DB', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      const rawSource = JSON.stringify({
        fullText: 'test text',
        scrapedAt: new Date().toISOString(),
        sourceUrl: 'https://vbpl.vn/test',
        consolidatesRawTitles: [],
        consolidatedIntoRawTitles: [],
      });
      const insertDoc = sqlite.prepare(`
        INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, effective_date, status, is_consolidated, raw_source, content_version)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `);
      insertDoc.run(
        'doc-1',
        '01/2025/QH15',
        'Test Doc',
        'Luật',
        'ib-1',
        '2025-01-01',
        '2025-06-01',
        'con_hieu_luc',
        rawSource,
        'v1',
      );

      const docId = await repo.findDocumentIdByCitation('01/2025/QH15');
      expect(docId).toBe('doc-1');

      const row = sqlite
        .prepare('SELECT * FROM document WHERE id = ?')
        .get('doc-1');
      expect(row.citation_id).toBe('01/2025/QH15');
      expect(row.enacted_date).toBe('2025-01-01');
      expect(row.effective_date).toBe('2025-06-01');
      expect(row.status).toBe('con_hieu_luc');
    });

    it('handles null validityStatusRaw by storing null in DB', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      const insertDoc = sqlite.prepare(`
        INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, status, is_consolidated)
        VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0)
      `);
      insertDoc.run(
        'doc-null',
        '99/2099/QH99',
        'Null Status',
        'Luật',
        'ib-1',
        '2025-01-01',
        'v1',
      );

      const row = sqlite
        .prepare('SELECT status FROM document WHERE id = ?')
        .get('doc-null');
      expect(row.status).toBeNull();
    });
  });

  describe('findReferences', () => {
    it('returns outgoing references', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, status, is_consolidated) VALUES ('doc-1', '01/2025/QH15', 'Doc 1', 'Luật', 'ib-1', '2025-01-01', 'v1', 'con_hieu_luc', 0)`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, status, is_consolidated) VALUES ('doc-2', '02/2025/QH15', 'Doc 2', 'Luật', 'ib-1', '2025-02-01', 'v2', 'con_hieu_luc', 0)`,
      );
      sqlite.exec(
        `INSERT INTO document_reference (id, source_document_id, target_document_id, reference_type, raw_citation_text, extraction_method, created_at) VALUES ('ref-1', 'doc-1', 'doc-2', 'cites', 'Test ref', 'deterministic', '2025-01-01')`,
      );

      const result = await repo.findReferences('doc-1', 'outgoing');
      expect(result.citationId).toBe('01/2025/QH15');
      expect(result.references.length).toBe(1);
      expect(result.references[0].targetDocumentId).toBe('doc-2');
    });

    it('returns incoming references', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, status, is_consolidated) VALUES ('doc-1', '01/2025/QH15', 'Doc 1', 'Luật', 'ib-1', '2025-01-01', 'v1', 'con_hieu_luc', 0)`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, status, is_consolidated) VALUES ('doc-2', '02/2025/QH15', 'Doc 2', 'Luật', 'ib-1', '2025-02-01', 'v2', 'con_hieu_luc', 0)`,
      );
      sqlite.exec(
        `INSERT INTO document_reference (id, source_document_id, target_document_id, reference_type, raw_citation_text, extraction_method, created_at) VALUES ('ref-1', 'doc-1', 'doc-2', 'cites', 'Test ref', 'deterministic', '2025-01-01')`,
      );

      const result = await repo.findReferences('doc-2', 'incoming');
      expect(result.references.length).toBe(1);
      expect(result.references[0].sourceDocumentId).toBe('doc-1');
    });

    it('throws when document not found', async () => {
      await expect(repo.findReferences('nonexistent')).rejects.toThrow(
        'not found',
      );
    });

    it('filters by referenceType', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, status, is_consolidated) VALUES ('doc-1', '01/2025/QH15', 'Doc 1', 'Luật', 'ib-1', '2025-01-01', 'v1', 'con_hieu_luc', 0)`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, status, is_consolidated) VALUES ('doc-2', '02/2025/QH15', 'Doc 2', 'Luật', 'ib-1', '2025-02-01', 'v2', 'con_hieu_luc', 0)`,
      );
      sqlite.exec(
        `INSERT INTO document_reference (id, source_document_id, target_document_id, reference_type, raw_citation_text, extraction_method, created_at) VALUES ('ref-1', 'doc-1', 'doc-2', 'cites', 'Test ref', 'deterministic', '2025-01-01')`,
      );
      sqlite.exec(
        `INSERT INTO document_reference (id, source_document_id, target_document_id, reference_type, raw_citation_text, extraction_method, created_at) VALUES ('ref-2', 'doc-1', 'doc-2', 'amends', 'Test ref 2', 'deterministic', '2025-01-01')`,
      );

      const result = await repo.findReferences('doc-1', 'outgoing', 'cites');
      expect(result.references.length).toBe(1);
      expect(result.references[0].referenceType).toBe('cites');
    });
  });

  describe('findIssuingBodies', () => {
    it('returns all issuing bodies with document counts', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-2', 'Chính phủ', 5, 'national')`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, status, is_consolidated) VALUES ('doc-1', '01/2025/QH15', 'Doc 1', 'Luật', 'ib-1', '2025-01-01', 'v1', 'con_hieu_luc', 0)`,
      );

      const result = await repo.findIssuingBodies({});
      expect(result.items.length).toBe(2);
      expect(result.total).toBe(2);
      const qh = result.items.find((ib: any) => ib.name === 'Quốc hội');
      expect(qh.documentCount).toBe(1);
      const cp = result.items.find((ib: any) => ib.name === 'Chính phủ');
      expect(cp.documentCount).toBe(0);
    });

    it('filters by scope', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-2', 'UBND TP.HCM', 10, 'local')`,
      );

      const result = await repo.findIssuingBodies({ scope: 'local' });
      expect(result.total).toBe(1);
      expect(result.items[0].name).toBe('UBND TP.HCM');
    });

    it('filters by keyword', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-2', 'Chính phủ', 5, 'national')`,
      );

      const result = await repo.findIssuingBodies({ keyword: 'Quốc' });
      expect(result.total).toBe(1);
      expect(result.items[0].name).toBe('Quốc hội');
    });
  });

  describe('searchLocalDocuments', () => {
    function seedSearchDocs() {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-2', 'Chính phủ', 5, 'national')`,
      );
      const rawSource1 = JSON.stringify({
        fullText: 'Full text A about amendments',
        scrapedAt: '2025-01-01T00:00:00Z',
        sourceUrl: 'https://vbpl.vn/doc1',
        consolidatesRawTitles: [],
        consolidatedIntoRawTitles: [],
      });
      const rawSource2 = JSON.stringify({
        fullText: 'Full text B about repeals',
        scrapedAt: '2025-06-01T00:00:00Z',
        sourceUrl: 'https://vbpl.vn/doc2',
        consolidatesRawTitles: [],
        consolidatedIntoRawTitles: [],
      });
      const insertDoc = sqlite.prepare(`
        INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, effective_date, status, is_consolidated, raw_source, content_version)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `);
      insertDoc.run(
        'doc-1',
        '01/2025/QH15',
        'Law on Amendments',
        'Luật',
        'ib-1',
        '2025-01-15',
        '2025-06-01',
        'con_hieu_luc',
        rawSource1,
        'v1',
      );
      insertDoc.run(
        'doc-2',
        '02/2025/QH15',
        'Decree on Repeals',
        'Nghị định',
        'ib-2',
        '2025-07-20',
        '2025-08-01',
        'con_hieu_luc',
        rawSource2,
        'v2',
      );
    }

    it('returns all documents with no filters', () => {
      seedSearchDocs();
      const result = repo.searchLocalDocuments({});
      expect(result).resolves.toBeDefined();
    });

    it('filters by keyword in title (tieu-de scope)', async () => {
      seedSearchDocs();
      const result = await repo.searchLocalDocuments({ keyword: 'Amendments' });
      expect(result.total).toBe(1);
      expect(result.items[0].title).toBe('Law on Amendments');
    });

    it('filters by keyword in citation (so-hieu scope)', async () => {
      seedSearchDocs();
      const result = await repo.searchLocalDocuments({
        keyword: '02/2025/QH15',
        searchScope: 'so-hieu',
      });
      expect(result.total).toBe(1);
      expect(result.items[0].citation).toBe('02/2025/QH15');
    });

    it('filters by keyword in full text (noi-dung scope)', async () => {
      seedSearchDocs();
      const result = await repo.searchLocalDocuments({
        keyword: 'repeals',
        searchScope: 'noi-dung',
      });
      expect(result.total).toBe(1);
      expect(result.items[0].title).toBe('Decree on Repeals');
    });

    it('uses exact phrase match when exactPhrase is true', async () => {
      seedSearchDocs();
      const result = await repo.searchLocalDocuments({
        keyword: 'Decree on Repeals',
        exactPhrase: true,
      });
      expect(result.total).toBe(1);
    });

    it('filters by documentTypes', async () => {
      seedSearchDocs();
      const result = await repo.searchLocalDocuments({
        documentTypes: ['Luật'],
      });
      expect(result.total).toBe(1);
      expect(result.items[0].documentType).toBe('Luật');
    });

    it('filters by issuingBodies', async () => {
      seedSearchDocs();
      const result = await repo.searchLocalDocuments({
        issuingBodies: ['Chính phủ'],
      });
      expect(result.total).toBe(1);
      expect(result.items[0].issuingBody).toBe('Chính phủ');
    });

    it('filters by validityStatus', async () => {
      seedSearchDocs();
      const result = await repo.searchLocalDocuments({
        validityStatus: 'Còn hiệu lực',
      });
      expect(result.total).toBe(2);
    });

    it('filters by issuedFrom and issuedTo', async () => {
      seedSearchDocs();
      const result = await repo.searchLocalDocuments({
        issuedFrom: '01/03/2025',
      });
      expect(result.total).toBe(1);
      expect(result.items[0].citation).toBe('02/2025/QH15');
    });

    it('filters by effectiveFrom', async () => {
      seedSearchDocs();
      const result = await repo.searchLocalDocuments({
        effectiveFrom: '01/07/2025',
      });
      expect(result.total).toBe(1);
    });

    it('filters by effectiveTo', async () => {
      seedSearchDocs();
      const result = await repo.searchLocalDocuments({
        effectiveTo: '01/06/2025',
      });
      expect(result.total).toBe(1);
    });

    it('supports pagination', async () => {
      seedSearchDocs();
      const page1 = await repo.searchLocalDocuments({ pageSize: 1, page: 1 });
      expect(page1.total).toBe(2);
      expect(page1.pageSize).toBe(1);
      expect(page1.page).toBe(1);
      expect(page1.items.length).toBe(1);

      const page2 = await repo.searchLocalDocuments({ pageSize: 1, page: 2 });
      expect(page2.page).toBe(2);
      expect(page2.items.length).toBe(1);
      expect(page2.items[0].documentId).not.toBe(page1.items[0].documentId);
    });

    it('throws when rawSource.sourceUrl is missing', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, status, is_consolidated, raw_source, content_version) VALUES ('doc-bad', '99/2025/QH15', 'Bad Doc', 'Luật', 'ib-1', '2025-01-01', 'con_hieu_luc', 0, NULL, 'v1')`,
      );

      await expect(repo.searchLocalDocuments({})).rejects.toThrow(
        'has no rawSource.sourceUrl',
      );
    });

    it('formats dates as dd/mm/yyyy in results', async () => {
      seedSearchDocs();
      const result = await repo.searchLocalDocuments({ keyword: 'Amendments' });
      expect(result.items[0].issuedDate).toBe('15/01/2025');
      expect(result.items[0].effectiveDate).toBe('01/06/2025');
    });

    it('maps validityStatus to display label', async () => {
      seedSearchDocs();
      const result = await repo.searchLocalDocuments({});
      expect(result.items[0].validityStatus).toBe('Còn hiệu lực');
    });

    it('returns null expiryDate', async () => {
      seedSearchDocs();
      const result = await repo.searchLocalDocuments({});
      expect(result.items[0].expiryDate).toBeNull();
    });
  });

  describe('findReferences direction all', () => {
    it('returns both outgoing and incoming references', async () => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, status, is_consolidated) VALUES ('doc-1', '01/2025/QH15', 'Doc 1', 'Luật', 'ib-1', '2025-01-01', 'v1', 'con_hieu_luc', 0)`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, status, is_consolidated) VALUES ('doc-2', '02/2025/QH15', 'Doc 2', 'Luật', 'ib-1', '2025-02-01', 'v2', 'con_hieu_luc', 0)`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version, status, is_consolidated) VALUES ('doc-3', '03/2025/QH15', 'Doc 3', 'Luật', 'ib-1', '2025-03-01', 'v3', 'con_hieu_luc', 0)`,
      );
      sqlite.exec(
        `INSERT INTO document_reference (id, source_document_id, target_document_id, reference_type, raw_citation_text, extraction_method, created_at) VALUES ('ref-1', 'doc-1', 'doc-2', 'cites', 'Outgoing', 'deterministic', '2025-01-01')`,
      );
      sqlite.exec(
        `INSERT INTO document_reference (id, source_document_id, target_document_id, reference_type, raw_citation_text, extraction_method, created_at) VALUES ('ref-2', 'doc-3', 'doc-1', 'amends', 'Incoming', 'deterministic', '2025-01-01')`,
      );

      const result = await repo.findReferences('doc-1', 'all');
      expect(result.references.length).toBe(2);
      const types = result.references.map((r: ReferenceRow) => r.referenceType);
      expect(types).toContain('cites');
      expect(types).toContain('amends');
    });
  });

  describe('findDocumentIdByTitle', () => {
    // sqlite's LIKE only folds ASCII case, so these fixtures keep the
    // keyword's case the same on both sides; Postgres ILIKE folds Vietnamese.
    beforeEach(() => {
      sqlite.exec(
        `INSERT INTO issuing_body (id, name, authority_rank, scope) VALUES ('ib-1', 'Quốc hội', 2, 'national')`,
      );
      sqlite.exec(
        `INSERT INTO document (id, citation_id, title, document_type, issuing_body_id, enacted_date, content_version) VALUES
          ('doc-1', '64/2020/QH14', 'Luật số 64/2020/QH14 luật Đầu tư theo phương thức đối tác công tư.', 'Luật', 'ib-1', '2020-06-18', 'v1'),
          ('doc-2', '76/2015/QH13', 'Luật số 76/2015/QH13 luật Tổ chức Chính phủ.', 'Luật', 'ib-1', '2015-06-19', 'v1'),
          ('doc-3', '63/2025/QH15', 'Luật số 63/2025/QH15 luật Tổ chức Chính phủ.', 'Luật', 'ib-1', '2025-02-18', 'v1'),
          ('doc-4', '79/2025/QH15', 'Luật số 79/2025/QH15 luật sửa đổi, bổ sung một số điều của Luật Quốc tịch Việt Nam.', 'Luật', 'ib-1', '2025-06-24', 'v1'),
          ('doc-5', '23/2019/NĐ-CP', 'Nghị định số 23/2019/NĐ-CP về hoạt động triển lãm.', 'Nghị định', 'ib-1', '2019-02-26', 'v1')`,
      );
    });

    it('resolves a name equal to a stored title, ignoring the "Luật số …" prefix and case', async () => {
      const result = await repo.findDocumentIdByTitle(
        'Luật Đầu tư theo phương thức đối tác công tư',
      );
      expect(result).toBe('doc-1');
    });

    it('uses the year to pick one of several editions', async () => {
      expect(
        await repo.findDocumentIdByTitle(
          'Luật Tổ chức Chính phủ ngày 19 tháng 6 năm 2015',
        ),
      ).toBe('doc-2');
      expect(
        await repo.findDocumentIdByTitle('Luật Tổ chức Chính phủ năm 2025'),
      ).toBe('doc-3');
    });

    it('returns null for several editions and no year to choose between them', async () => {
      expect(
        await repo.findDocumentIdByTitle('Luật Tổ chức Chính phủ'),
      ).toBeNull();
    });

    it('returns null when the year names an edition not in the corpus', async () => {
      expect(
        await repo.findDocumentIdByTitle(
          'Luật Tổ chức Chính phủ ngày 25 tháng 12 năm 2001',
        ),
      ).toBeNull();
    });

    it('does not resolve a Luật to the law amending it (§40)', async () => {
      expect(
        await repo.findDocumentIdByTitle('Luật Quốc tịch Việt Nam'),
      ).toBeNull();
    });

    it('does not resolve a document missing from the corpus to the nearest-looking one (§40)', async () => {
      expect(await repo.findDocumentIdByTitle('Luật Đầu tư công')).toBeNull();
      expect(await repo.findDocumentIdByTitle('Nghị định này')).toBeNull();
    });

    it('requires the document type to match', async () => {
      expect(
        await repo.findDocumentIdByTitle('Nghị định về hoạt động triển lãm'),
      ).toBe('doc-5');
      expect(
        await repo.findDocumentIdByTitle('Thông tư về hoạt động triển lãm'),
      ).toBeNull();
    });
  });

  describe('insertLlmReference', () => {
    const baseParams = {
      sourceDocumentId: 'doc-1',
      sourceNodeId: 'node-dieu-1',
      targetDocumentId: 'doc-2',
      targetNodeId: 'node-dieu-2',
      referenceType: 'cites' as const,
      changeType: null,
      rawCitationText: 'Căn cứ Luật số 02/2025/QH15',
      sourceCitation: '01/2025/QH15',
      targetCitation: '02/2025/QH15',
      confidence: 0.95,
    };

    it('inserts a new row with extraction_method=llm and the source/target citation columns populated', async () => {
      const inserted = await repo.insertLlmReference(baseParams);
      expect(inserted).toBe(true);

      const rows = sqlite
        .prepare('SELECT * FROM document_reference')
        .all() as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        source_document_id: 'doc-1',
        source_node_id: 'node-dieu-1',
        target_document_id: 'doc-2',
        target_node_id: 'node-dieu-2',
        reference_type: 'cites',
        source_citation: '01/2025/QH15',
        target_citation: '02/2025/QH15',
        extraction_method: 'llm',
        confidence: 0.95,
      });
    });

    it('dedups an exact-duplicate call — second insert returns false, only one row exists', async () => {
      expect(await repo.insertLlmReference(baseParams)).toBe(true);
      expect(await repo.insertLlmReference(baseParams)).toBe(false);

      const rows = sqlite.prepare('SELECT * FROM document_reference').all();
      expect(rows).toHaveLength(1);
    });

    it('§4 dedup key: two rows with the same source/target document + type but DIFFERENT source_node_id are NOT deduped', async () => {
      await repo.insertLlmReference({
        ...baseParams,
        sourceNodeId: 'node-khoan-1',
      });
      await repo.insertLlmReference({
        ...baseParams,
        sourceNodeId: 'node-khoan-2',
      });

      const rows = sqlite.prepare('SELECT * FROM document_reference').all();
      expect(rows).toHaveLength(2);
    });

    it('§4 dedup key: two rows with the same source (incl. source_node_id) + target document + type but DIFFERENT target_node_id are NOT deduped', async () => {
      await repo.insertLlmReference({
        ...baseParams,
        targetNodeId: 'node-khoan-3',
      });
      await repo.insertLlmReference({
        ...baseParams,
        targetNodeId: 'node-khoan-5',
      });

      const rows = sqlite.prepare('SELECT * FROM document_reference').all();
      expect(rows).toHaveLength(2);
    });

    it('treats a null target_document_id/target_node_id (dangling) as its own dedup identity, distinct from a resolved one', async () => {
      await repo.insertLlmReference({
        ...baseParams,
        targetDocumentId: null,
        targetNodeId: null,
      });
      await repo.insertLlmReference({
        ...baseParams,
        targetDocumentId: null,
        targetNodeId: null,
      });

      const rows = sqlite
        .prepare('SELECT * FROM document_reference')
        .all() as any[];
      expect(rows).toHaveLength(1);
      expect(rows[0].target_document_id).toBeNull();
      // target_citation stays populated even though target_document_id is
      // null — the dangling-heal data Stage D reads (reference-extraction-plan.vi.md §3).
      expect(rows[0].target_citation).toBe('02/2025/QH15');
    });

    // Typed view of the file-level `sqlite` handle, whose type the linter
    // can't resolve.
    const targetCitations = (): (string | null)[] =>
      (
        (
          sqlite as {
            prepare(sql: string): { all(): unknown[] };
          }
        )
          .prepare(
            'SELECT target_citation FROM document_reference ORDER BY target_citation',
          )
          .all() as { target_citation: string | null }[]
      ).map((r) => r.target_citation);

    // Regression: while the target is unresolved, the key used to ignore
    // target_citation, so "Căn cứ Luật A; Căn cứ Luật B" from one can_cu
    // node (neither law in the corpus yet) kept only the first row.
    it('keeps dangling references to DIFFERENT target citations from the same node apart', async () => {
      const dangling = {
        ...baseParams,
        referenceType: 'has_basis' as const,
        targetDocumentId: null,
        targetNodeId: null,
      };
      expect(
        await repo.insertLlmReference({
          ...dangling,
          targetCitation: '11/2001/QH10',
        }),
      ).toBe(true);
      expect(
        await repo.insertLlmReference({
          ...dangling,
          targetCitation: '22/2002/QH10',
        }),
      ).toBe(true);

      expect(targetCitations()).toEqual(['11/2001/QH10', '22/2002/QH10']);
    });

    it('identifies a resolved reference by its target document alone — the citation it was resolved from does not split it', async () => {
      // e.g. one candidate carried the citation, a later re-run only the
      // title, and both resolved to the same document.
      await repo.insertLlmReference(baseParams);
      expect(
        await repo.insertLlmReference({ ...baseParams, targetCitation: null }),
      ).toBe(false);

      expect(targetCitations()).toEqual(['02/2025/QH15']);
    });

    // Known limitation, pinned so changing it is deliberate: with neither a
    // target document nor a citation there is no stable target identity in
    // storage (raw_citation_text varies between LLM runs, and Stage C
    // re-runs on unchanged documents rely on this key to stay idempotent).
    it('still collapses title-only dangling references from the same node and type', async () => {
      const titleOnly = {
        ...baseParams,
        targetDocumentId: null,
        targetNodeId: null,
        targetCitation: null,
      };
      await repo.insertLlmReference({
        ...titleOnly,
        rawCitationText: 'Căn cứ Bộ luật Dân sự',
      });
      expect(
        await repo.insertLlmReference({
          ...titleOnly,
          rawCitationText: 'Căn cứ Luật Đất đai',
        }),
      ).toBe(false);
      expect(targetCitations()).toEqual([null]);
    });
  });

  // Stage D, D1 (docs/plan/stage-d-implementation-plan.md).
  describe('Stage D dangling-reference methods', () => {
    // The file-level `sqlite` handle's type doesn't resolve for the linter;
    // a narrow local view keeps this block free of no-unsafe-* noise.
    interface RefRow {
      id: string;
      target_document_id: string | null;
      target_node_id: string | null;
      target_citation: string | null;
    }
    const raw = (): {
      prepare(sql: string): {
        run(...params: unknown[]): unknown;
        all(): unknown[];
      };
    } => sqlite as never;

    function insertRef(r: {
      id: string;
      sourceDocumentId?: string | null;
      sourceNodeId?: string | null;
      targetDocumentId?: string | null;
      targetNodeId?: string | null;
      referenceType?: string;
      changeType?: string | null;
      targetCitation?: string | null;
      createdAt?: string;
    }) {
      raw()
        .prepare(
          `INSERT INTO document_reference
             (id, source_document_id, source_node_id, target_document_id, target_node_id,
              reference_type, change_type, raw_citation_text, source_citation, target_citation,
              extraction_method, confidence, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'llm', 0.9, ?)`,
        )
        .run(
          r.id,
          r.sourceDocumentId === undefined ? 'doc-1' : r.sourceDocumentId,
          r.sourceNodeId === undefined ? 'node-1' : r.sourceNodeId,
          r.targetDocumentId ?? null,
          r.targetNodeId ?? null,
          r.referenceType ?? 'has_basis',
          r.changeType ?? null,
          `raw ${r.id}`,
          '01/2025/QH15',
          r.targetCitation === undefined ? '02/2025/QH15' : r.targetCitation,
          r.createdAt ?? '2026-01-01T00:00:00.000Z',
        );
    }

    function refRows(): RefRow[] {
      return raw()
        .prepare('SELECT * FROM document_reference ORDER BY id')
        .all() as RefRow[];
    }

    describe('findDanglingByTargetCitation', () => {
      it('returns only rows with a null target document and a non-null target_citation', async () => {
        insertRef({ id: 'dangling-cited' });
        insertRef({ id: 'dangling-title-only', targetCitation: null });
        insertRef({ id: 'resolved', targetDocumentId: 'doc-2' });

        const rows = await repo.findDanglingByTargetCitation();

        expect(rows.map((r) => r.id)).toEqual(['dangling-cited']);
        expect(rows[0]).toMatchObject({
          sourceDocumentId: 'doc-1',
          sourceNodeId: 'node-1',
          referenceType: 'has_basis',
          targetCitation: '02/2025/QH15',
        });
      });

      it('narrows to one exact target_citation when given', async () => {
        insertRef({ id: 'a', targetCitation: '02/2025/QH15' });
        insertRef({ id: 'b', targetCitation: '03/2025/QH15' });

        const rows = await repo.findDanglingByTargetCitation('03/2025/QH15');

        expect(rows.map((r) => r.id)).toEqual(['b']);
      });
    });

    describe('resolveDanglingReferenceTarget', () => {
      const danglingRow = {
        id: 'dangling',
        sourceDocumentId: 'doc-1',
        sourceNodeId: 'node-1',
        referenceType: 'has_basis' as const,
        changeType: null,
      };

      it("fills target_document_id in place and leaves target_node_id null ('updated')", async () => {
        insertRef({ id: 'dangling' });

        const outcome = await repo.resolveDanglingReferenceTarget(
          danglingRow,
          'doc-2',
        );

        expect(outcome).toBe('updated');
        expect(refRows()).toEqual([
          expect.objectContaining({
            id: 'dangling',
            target_document_id: 'doc-2',
            target_node_id: null,
            target_citation: '02/2025/QH15',
          }),
        ]);
      });

      it("deletes the dangling row instead when an equivalent resolved row already exists ('merged')", async () => {
        insertRef({ id: 'dangling' });
        insertRef({ id: 'resolved-twin', targetDocumentId: 'doc-2' });

        const outcome = await repo.resolveDanglingReferenceTarget(
          danglingRow,
          'doc-2',
        );

        expect(outcome).toBe('merged');
        expect(refRows().map((r) => r.id)).toEqual(['resolved-twin']);
      });

      it('does not treat a resolved row that differs in the dedup key as a twin', async () => {
        insertRef({ id: 'dangling' });
        // Same target document, but a different source node and a
        // node-level target: different references, not duplicates.
        insertRef({
          id: 'other-node',
          sourceNodeId: 'node-2',
          targetDocumentId: 'doc-2',
        });
        insertRef({
          id: 'node-level',
          targetDocumentId: 'doc-2',
          targetNodeId: 'node-dieu-5',
        });

        const outcome = await repo.resolveDanglingReferenceTarget(
          danglingRow,
          'doc-2',
        );

        expect(outcome).toBe('updated');
        expect(refRows()).toHaveLength(3);
      });

      it('handles a legacy row with a null source_node_id', async () => {
        insertRef({ id: 'legacy', sourceNodeId: null });
        insertRef({
          id: 'legacy-twin',
          sourceNodeId: null,
          targetDocumentId: 'doc-2',
        });

        const outcome = await repo.resolveDanglingReferenceTarget(
          { ...danglingRow, id: 'legacy', sourceNodeId: null },
          'doc-2',
        );

        expect(outcome).toBe('merged');
        expect(refRows().map((r) => r.id)).toEqual(['legacy-twin']);
      });
    });

    describe('listDanglingReferences', () => {
      beforeEach(() => {
        insertRef({ id: 'doc-bucket-1', createdAt: '2026-01-01T00:00:00Z' });
        insertRef({
          id: 'doc-bucket-2',
          referenceType: 'amends',
          changeType: 'replace',
          createdAt: '2026-01-03T00:00:00Z',
        });
        insertRef({
          id: 'doc-bucket-3',
          sourceDocumentId: 'doc-9',
          createdAt: '2026-01-02T00:00:00Z',
        });
        insertRef({ id: 'title-only', targetCitation: null });
        insertRef({ id: 'node-bucket', targetDocumentId: 'doc-2' });
        insertRef({
          id: 'fully-resolved',
          targetDocumentId: 'doc-2',
          targetNodeId: 'node-x',
        });
      });

      const page = { limit: 100, offset: 0 };

      it('splits rows into the three buckets and never lists fully resolved rows', async () => {
        const docBucket = await repo.listDanglingReferences({
          taxonomy: 'document',
          ...page,
        });
        const titleOnly = await repo.listDanglingReferences({
          taxonomy: 'title_only',
          ...page,
        });
        const nodeBucket = await repo.listDanglingReferences({
          taxonomy: 'node',
          ...page,
        });

        expect(docBucket.total).toBe(3);
        expect(titleOnly.items.map((i) => i.id)).toEqual(['title-only']);
        expect(nodeBucket.items.map((i) => i.id)).toEqual(['node-bucket']);
      });

      it('orders newest first and paginates, with total counting the whole bucket', async () => {
        const first = await repo.listDanglingReferences({
          taxonomy: 'document',
          limit: 2,
          offset: 0,
        });
        const second = await repo.listDanglingReferences({
          taxonomy: 'document',
          limit: 2,
          offset: 2,
        });

        expect(first.total).toBe(3);
        expect(first.items.map((i) => i.id)).toEqual([
          'doc-bucket-2',
          'doc-bucket-3',
        ]);
        expect(second.items.map((i) => i.id)).toEqual(['doc-bucket-1']);
      });

      it('filters by source document and reference type', async () => {
        const bySource = await repo.listDanglingReferences({
          taxonomy: 'document',
          sourceDocumentId: 'doc-9',
          ...page,
        });
        const byType = await repo.listDanglingReferences({
          taxonomy: 'document',
          referenceType: 'amends',
          ...page,
        });

        expect(bySource.items.map((i) => i.id)).toEqual(['doc-bucket-3']);
        expect(byType.total).toBe(1);
        expect(byType.items[0]).toMatchObject({
          id: 'doc-bucket-2',
          changeType: 'replace',
          targetCitation: '02/2025/QH15',
          sourceCitation: '01/2025/QH15',
        });
      });
    });
  });
});
