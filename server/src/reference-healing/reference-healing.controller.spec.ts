import { ReferenceHealingController } from './reference-healing.controller';
import type { DocumentLevelHealService } from './document-level-heal.service';
import type { DanglingReferenceAuditService } from './dangling-reference-audit.service';

function buildController() {
  const documentLevelHeal = { heal: jest.fn() };
  const audit = { list: jest.fn() };
  const controller = new ReferenceHealingController(
    documentLevelHeal as unknown as DocumentLevelHealService,
    audit as unknown as DanglingReferenceAuditService,
  );
  return { controller, documentLevelHeal, audit };
}

describe('ReferenceHealingController', () => {
  it('passes the optional citation through to the document-level heal', async () => {
    const { controller, documentLevelHeal } = buildController();

    await controller.healDocumentLevel({ citation: '45/2019/QH14' });
    await controller.healDocumentLevel({});

    expect(documentLevelHeal.heal).toHaveBeenNthCalledWith(1, '45/2019/QH14');
    expect(documentLevelHeal.heal).toHaveBeenNthCalledWith(2, undefined);
  });

  it("defaults the audit list to the 'document' bucket, first 100 rows", async () => {
    const { controller, audit } = buildController();

    await controller.listDangling({});

    expect(audit.list).toHaveBeenCalledWith({
      taxonomy: 'document',
      sourceDocumentId: undefined,
      referenceType: undefined,
      limit: 100,
      offset: 0,
    });
  });

  it('forwards explicit audit filters unchanged', async () => {
    const { controller, audit } = buildController();

    await controller.listDangling({
      taxonomy: 'node',
      sourceDocumentId: 'bd76b9be-5fb6-45c4-9e32-5d16b7866445',
      referenceType: 'amends',
      limit: 10,
      offset: 20,
    });

    expect(audit.list).toHaveBeenCalledWith({
      taxonomy: 'node',
      sourceDocumentId: 'bd76b9be-5fb6-45c4-9e32-5d16b7866445',
      referenceType: 'amends',
      limit: 10,
      offset: 20,
    });
  });
});
