import { Module } from '@nestjs/common';
import { DbModule } from '../persistence/db.module';
import { DocumentRepository } from '../persistence/document.repository';
import { DocumentNodeRepository } from '../persistence/document-node.repository';
import { ReferenceExtractionModule } from '../reference-extraction/reference-extraction.module';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';

@Module({
  imports: [DbModule, ReferenceExtractionModule],
  controllers: [SyncController],
  providers: [DocumentRepository, DocumentNodeRepository, SyncService],
  exports: [SyncService],
})
export class SyncModule {}
