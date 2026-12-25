import { Controller, Get, HttpStatus, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { productEntitlements, products } from '../../db/schema/index.js';
import { type AuthContext, CurrentAuth, Public } from '../auth/auth.guard.js';
import { AccessService } from '../common-access.js';
import { StorageProvider } from '../storage/storage.js';
import { BooksService } from './books.service.js';
import { PodcastsService } from './podcasts.service.js';
import { PRODUCT_FILE, productFileKey, productPublicKey, sendStored } from './product-files.js';

const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'MEDIA_NOT_FOUND', 'فایل پیدا نشد');

/**
 * Product files (DEC-066). Every protected file passes AccessService first; a
 * free-preview episode or a book's sample is open to every logged-in user. An
 * external link is never shown to the client before the check: the API answers
 * 302 to it only after access is confirmed.
 */
@Controller('media/products/:productId')
export class ProductMediaController {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: AccessService,
    private readonly storage: StorageProvider,
    private readonly podcasts: PodcastsService,
    private readonly books: BooksService,
  ) {}

  /** Published, or removed from the shop but owned by the caller. */
  private async product(productId: string, userId: string) {
    const [p] = await this.db.select({ id: products.id, kind: products.kind, isPublished: products.isPublished, deletedAt: products.deletedAt }).from(products).where(eq(products.id, productId));
    if (!p || !p.isPublished) throw notFound();
    if (p.deletedAt) {
      const [own] = await this.db
        .select({ u: productEntitlements.userId })
        .from(productEntitlements)
        .where(and(eq(productEntitlements.productId, productId), eq(productEntitlements.userId, userId)));
      if (!own) throw notFound();
    }
    return p;
  }

  /** Covers and gallery images: public, cached forever (content-hash names). */
  @Public()
  @Get('public/:file')
  async publicFile(
    @Param('productId', { schema: z.uuid() }) productId: string,
    @Param('file', { schema: z.string().regex(PRODUCT_FILE) }) file: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await sendStored(this.storage, productPublicKey(productId, file), res, { rangeHeader: req.headers.range, cache: 'public' });
  }

  @Get('link')
  async link(
    @CurrentAuth() auth: AuthContext,
    @Param('productId', { schema: z.uuid() }) productId: string,
    @Query('episode', { schema: z.uuid().optional() }) episodeId: string | undefined,
    @Res() res: Response,
  ) {
    const p = await this.product(productId, auth.userId);
    let url: string | null = null;
    if (p.kind === 'podcast' && episodeId) {
      const e = await this.podcasts.episode(productId, episodeId);
      if (!e?.audioUrl) throw notFound();
      if (!e.isFreePreview) await this.access.requireProduct(auth.userId, productId);
      url = e.audioUrl;
    } else if (p.kind === 'book') {
      const b = await this.books.row(productId);
      if (!b?.fileUrl) throw notFound();
      await this.access.requireProduct(auth.userId, productId);
      url = b.fileUrl;
    }
    if (!url) throw notFound();
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, url);
  }

  @Get(':file')
  async file(
    @CurrentAuth() auth: AuthContext,
    @Param('productId', { schema: z.uuid() }) productId: string,
    @Param('file', { schema: z.string().regex(PRODUCT_FILE) }) file: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const p = await this.product(productId, auth.userId);
    const key = productFileKey(productId, file);
    let open = false;
    if (p.kind === 'podcast') open = (await this.podcasts.episodeByKey(productId, key))?.isFreePreview ?? false;
    if (p.kind === 'book') open = (await this.books.row(productId))?.previewKey === key;
    if (!open) await this.access.requireProduct(auth.userId, productId);
    await sendStored(this.storage, key, res, { rangeHeader: req.headers.range, cache: 'private' });
  }
}
