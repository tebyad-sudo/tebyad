import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AdminClinicalController } from './admin-clinical.controller.js';
import { AdminClinicalService } from './admin-clinical.service.js';
import { ArticleIndexer } from './article-indexer.js';
import { BookmarksController, BookmarksService } from './bookmarks.js';
import { AdminClinicalMediaController, ClinicalMediaController, ClinicalMediaService } from './clinical-media.js';
import { ClinicalController } from './clinical.controller.js';
import { ClinicalService } from './clinical.service.js';
import { embeddingProviders, QUERY_EMBEDDER } from './embedding.js';

@Module({
  imports: [UsersModule],
  controllers: [ClinicalController, AdminClinicalController, AdminClinicalMediaController, ClinicalMediaController, BookmarksController],
  providers: [ClinicalService, AdminClinicalService, ClinicalMediaService, ArticleIndexer, BookmarksService, ...embeddingProviders],
  exports: [ClinicalService, ArticleIndexer, QUERY_EMBEDDER],
})
export class ClinicalModule {}
