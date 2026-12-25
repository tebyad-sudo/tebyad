import { Controller, Get, HttpStatus, Inject, Param, Query } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { type AuthContext, CurrentAuth, Public } from '../auth/auth.guard.js';
import { UsersService } from '../users/users.service.js';
import { ClinicalService } from './clinical.service.js';

const searchQuerySchema = z.object({
  q: z.string().min(1).max(200),
  categoryId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

const offlineSyncSchema = z.object({
  /** Server time from the previous complete sync; omitted for a full download. */
  since: z.iso.datetime().optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(10).max(500).default(200),
});

function parseCursor(cursor: string | undefined): { updatedAt: Date; id: string } | null {
  if (!cursor) return null;
  const [ts, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const updatedAt = new Date(ts ?? '');
  if (Number.isNaN(updatedAt.getTime()) || !z.uuid().safeParse(id).success) {
    throw new ApiError(HttpStatus.BAD_REQUEST, 'BAD_CURSOR', 'نشانگر صفحه نامعتبر است');
  }
  return { updatedAt, id: id! };
}

@Controller('clinical')
export class ClinicalController {
  constructor(
    private readonly clinical: ClinicalService,
    private readonly users: UsersService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Category tree is public (navigation, SEO); content needs an active subscription. */
  @Public()
  @Get('categories')
  categories() {
    return this.clinical.categoryTree();
  }

  /** Articles of a category subtree, most viewed first (paged). */
  @Public()
  @Get('categories/:id/articles')
  categoryArticles(@Param('id', { schema: z.uuid() }) id: string, @Query({ schema: pageQuerySchema }) q: z.infer<typeof pageQuerySchema>) {
    return this.clinical.categoryArticles(id, q.page, q.pageSize);
  }

  @Get('search')
  search(@CurrentAuth() auth: AuthContext, @Query({ schema: searchQuerySchema }) query: z.infer<typeof searchQuerySchema>) {
    return this.clinical.search(query.q, { categoryId: query.categoryId, limit: query.limit, userId: auth.userId });
  }

  /**
   * Offline library download (TASK-003). The device stores articles in IndexedDB and
   * locks them after `accessEndsAt` or when it has not synced for `offlineMaxDays`.
   * Clients keep `nextSince` of the first page and pass it as `since` next time.
   */
  @Get('offline/sync')
  async offlineSync(@CurrentAuth() auth: AuthContext, @Query({ schema: offlineSyncSchema }) q: z.infer<typeof offlineSyncSchema>) {
    const access = await this.users.currentAccess(auth.userId);
    if (!access.active) {
      throw new ApiError(HttpStatus.PAYMENT_REQUIRED, 'SUBSCRIPTION_REQUIRED', 'برای دسترسی آفلاین اشتراک فعال لازم است');
    }
    const serverTime = new Date();
    const changes = await this.clinical.offlineChanges({ since: q.since ? new Date(q.since) : null, after: parseCursor(q.cursor), limit: q.limit });
    // Overlap of 2 minutes covers transactions that started before serverTime but committed after this read.
    const nextSince = new Date(serverTime.getTime() - 120_000);
    return { serverTime, nextSince, accessEndsAt: access.endsAt, offlineMaxDays: this.env.OFFLINE_MAX_DAYS, ...changes };
  }

  @Get('articles/:id')
  async article(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string) {
    const access = await this.users.currentAccess(auth.userId);
    if (!access.active) {
      throw new ApiError(HttpStatus.PAYMENT_REQUIRED, 'SUBSCRIPTION_REQUIRED', 'برای مشاهده این مطلب اشتراک فعال لازم است');
    }
    return this.clinical.getPublishedArticle(id);
  }
}
