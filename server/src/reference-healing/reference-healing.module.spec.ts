import { Test, TestingModule } from '@nestjs/testing';
import { ReferenceHealingModule } from './reference-healing.module';
import { ReferenceHealingController } from './reference-healing.controller';
import { DocumentLevelHealService } from './document-level-heal.service';
import { DanglingReferenceAuditService } from './dangling-reference-audit.service';
import { DocumentRepository } from '../persistence/document.repository';
import { DRIZZLE } from '../persistence/db.module';
import { postgresConfig } from '../config/configuration';
import {
  createTestDb,
  createTables,
  dropTables,
  closeTestDb,
} from '../test/setup-test-db';

describe('ReferenceHealingModule', () => {
  let moduleRef: TestingModule;

  beforeEach(async () => {
    const testDb: unknown = createTestDb();
    createTables();

    moduleRef = await Test.createTestingModule({
      imports: [ReferenceHealingModule],
    })
      .overrideProvider(postgresConfig.KEY)
      .useValue({
        host: 'localhost',
        port: 5432,
        username: 'test',
        password: 'test',
        database: 'test',
      })
      .overrideProvider(DRIZZLE)
      .useValue(testDb)
      .compile();
  });

  afterEach(async () => {
    await moduleRef.close();
    dropTables();
    closeTestDb();
  });

  it('registers the controller and both services', () => {
    expect(moduleRef.get(ReferenceHealingController)).toBeInstanceOf(
      ReferenceHealingController,
    );
    expect(moduleRef.get(DocumentLevelHealService)).toBeInstanceOf(
      DocumentLevelHealService,
    );
    expect(moduleRef.get(DanglingReferenceAuditService)).toBeInstanceOf(
      DanglingReferenceAuditService,
    );
  });

  it('provides its own DocumentRepository backed by DbModule', () => {
    expect(moduleRef.get(DocumentRepository)).toBeInstanceOf(
      DocumentRepository,
    );
    expect(moduleRef.get(DRIZZLE)).toBeDefined();
  });
});
