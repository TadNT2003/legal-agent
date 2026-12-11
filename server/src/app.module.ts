import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import {
  appConfig,
  chromadbConfig,
  neo4jConfig,
  opensearchConfig,
  postgresConfig,
} from './config/configuration';
import { envValidationSchema } from './config/env.validation';
import { lawDownloadConfig } from './utils/law-download.config';
import { LawDownloadModule } from './download/law-download.module';
import { LawCatalogModule } from './catalog/law-catalog.module';
import { RetrieveModule } from './retrieve/retrieve.module';
import { SyncModule } from './sync/sync.module';
import { ReferenceHealingModule } from './reference-healing/reference-healing.module';
import { CrawlModule } from './crawl/crawl.module';
import { crawlConfig } from './crawl/crawl.config';
import { jobQueueConfig } from './job-queue/job-queue.config';
import { OpenSearchModule } from './opensearch/opensearch.module';
import { opensearchProjectorConfig } from './opensearch/opensearch.config';
import { pipelineLogConfig } from './pipeline-log/pipeline-log.config';
import { documentProcessorConfig } from './text-extraction/document-processor.config';
import { referenceExtractionConfig } from './reference-extraction/reference-extraction.config';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      load: [
        appConfig,
        postgresConfig,
        opensearchConfig,
        neo4jConfig,
        chromadbConfig,
        lawDownloadConfig,
        crawlConfig,
        jobQueueConfig,
        opensearchProjectorConfig,
        pipelineLogConfig,
        documentProcessorConfig,
        referenceExtractionConfig,
      ],
      validationSchema: envValidationSchema,
      validationOptions: {
        abortEarly: false,
      },
    }),
    LawDownloadModule,
    LawCatalogModule,
    RetrieveModule,
    SyncModule,
    ReferenceHealingModule,
    OpenSearchModule,
    CrawlModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
