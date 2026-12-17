import { Controller, Get, HttpStatus, Param, Query } from '@nestjs/common';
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

@Controller('clinical')
export class ClinicalController {
  constructor(
    private readonly clinical: ClinicalService,
    private readonly users: UsersService,
  ) {}

  /** Category tree is public (navigation, SEO); content needs an active subscription. */
  @Public()
  @Get('categories')
  categories() {
    return this.clinical.categoryTree();
  }

  @Get('search')
  search(@CurrentAuth() auth: AuthContext, @Query({ schema: searchQuerySchema }) query: z.infer<typeof searchQuerySchema>) {
    return this.clinical.search(query.q, { categoryId: query.categoryId, limit: query.limit, userId: auth.userId });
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
