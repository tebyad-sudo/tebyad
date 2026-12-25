import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { CatalogController } from './catalog.controller.js';
import { BooksService } from './books.service.js';
import { CatalogService } from './catalog.service.js';
import { ProductMediaController } from './media.controller.js';
import { PodcastsService } from './podcasts.service.js';

@Module({
  imports: [UsersModule],
  controllers: [CatalogController, ProductMediaController],
  providers: [CatalogService, PodcastsService, BooksService],
  exports: [CatalogService, PodcastsService, BooksService],
})
export class CatalogModule {}
