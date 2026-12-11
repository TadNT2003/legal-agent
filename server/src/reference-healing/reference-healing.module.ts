import { Module } from '@nestjs/common';
import { DbModule } from '../persistence/db.module';
import { DocumentRepository } from '../persistence/document.repository';
import { DanglingReferenceAuditService } from './dangling-reference-audit.service';
import { DocumentLevelHealService } from './document-level-heal.service';
import { ReferenceHealingController } from './reference-healing.controller';

/**
 * Stage D (docs/plan/stage-d-implementation-plan.md). Only D1 so far:
 * ReferenceExtractionModule and the D2 queue/config join this module when
 * node-level healing lands. DocumentRepository is re-provided here, like in
 * every other top-level module, backed by DbModule's shared pool.
 *
 * Exports DocumentLevelHealService for crawl/'s end-of-batch heal (plan
 * milestone 3, which replaced DocumentRepository.healDanglingReferences).
 */
@Module({
  imports: [DbModule],
  controllers: [ReferenceHealingController],
  providers: [
    DocumentRepository,
    DocumentLevelHealService,
    DanglingReferenceAuditService,
  ],
  exports: [DocumentLevelHealService],
})
export class ReferenceHealingModule {}
