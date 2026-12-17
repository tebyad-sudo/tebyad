import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AdminClinicalController } from './admin-clinical.controller.js';
import { AdminClinicalService } from './admin-clinical.service.js';
import { ArticleIndexer } from './article-indexer.js';
import { ClinicalController } from './clinical.controller.js';
import { ClinicalService } from './clinical.service.js';

@Module({
  imports: [UsersModule],
  controllers: [ClinicalController, AdminClinicalController],
  providers: [ClinicalService, AdminClinicalService, ArticleIndexer],
  exports: [ClinicalService, ArticleIndexer],
})
export class ClinicalModule {}
