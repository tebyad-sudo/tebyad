import { Controller, Get, Param, Query } from '@nestjs/common';
import { z } from 'zod';
import { type AuthContext, CurrentAuth, Public } from '../auth/auth.guard.js';
import { CatalogService, PRODUCT_KINDS, type ProductKind } from './catalog.service.js';

export const slugParam = z.string().regex(/^[a-z0-9-]{2,80}$/);
const listQuery = z.object({ cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(50).default(20) });

@Controller('catalog')
export class CatalogController {
  constructor(private readonly svc: CatalogService) {}

  @Get('mine')
  mine(@CurrentAuth() auth: AuthContext) {
    return this.svc.mine(auth.userId);
  }

  @Get('item/:slug')
  item(@CurrentAuth() auth: AuthContext, @Param('slug', { schema: slugParam }) slug: string) {
    return this.svc.get(slug, auth.userId);
  }

  /** Public shop window: no login needed to browse. */
  @Public()
  @Get(':kind')
  list(@Param('kind', { schema: z.enum(PRODUCT_KINDS) }) kind: ProductKind, @Query({ schema: listQuery }) q: z.infer<typeof listQuery>) {
    return this.svc.list(kind, q);
  }
}
