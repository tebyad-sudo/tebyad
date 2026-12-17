import { Controller, Delete, Get, HttpCode, HttpStatus, Injectable, Param, Put } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { bookmarks, clinicalArticles } from '../../db/schema/index.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';

/** Saved clinical articles per user (idempotent PUT/DELETE). */
@Injectable()
export class BookmarksService {
  constructor(@InjectDb() private readonly db: Db) {}

  list(userId: string) {
    return this.db
      .select({ articleId: bookmarks.articleId, title: clinicalArticles.title, summary: clinicalArticles.summary, createdAt: bookmarks.createdAt })
      .from(bookmarks)
      .innerJoin(clinicalArticles, and(eq(clinicalArticles.id, bookmarks.articleId), eq(clinicalArticles.status, 'published')))
      .where(eq(bookmarks.userId, userId))
      .orderBy(desc(bookmarks.createdAt))
      .limit(500);
  }

  async add(userId: string, articleId: string) {
    const [a] = await this.db.select({ id: clinicalArticles.id }).from(clinicalArticles).where(and(eq(clinicalArticles.id, articleId), eq(clinicalArticles.status, 'published'))).limit(1);
    if (!a) throw new ApiError(HttpStatus.NOT_FOUND, 'ARTICLE_NOT_FOUND', 'مطلب پیدا نشد');
    await this.db.insert(bookmarks).values({ userId, articleId }).onConflictDoNothing();
    return { bookmarked: true };
  }

  async remove(userId: string, articleId: string) {
    await this.db.delete(bookmarks).where(and(eq(bookmarks.userId, userId), eq(bookmarks.articleId, articleId)));
    return { bookmarked: false };
  }
}

@Controller('me/bookmarks')
export class BookmarksController {
  constructor(private readonly svc: BookmarksService) {}

  @Get()
  list(@CurrentAuth() a: AuthContext) {
    return this.svc.list(a.userId);
  }

  @Put(':articleId')
  @HttpCode(HttpStatus.OK)
  add(@CurrentAuth() a: AuthContext, @Param('articleId', { schema: z.uuid() }) id: string) {
    return this.svc.add(a.userId, id);
  }

  @Delete(':articleId')
  remove(@CurrentAuth() a: AuthContext, @Param('articleId', { schema: z.uuid() }) id: string) {
    return this.svc.remove(a.userId, id);
  }
}
