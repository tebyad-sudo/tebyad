import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { products } from '../../db/schema/index.js';
import { AccessService } from '../common-access.js';
import { BooksService } from './books.service.js';
import { PodcastsService } from './podcasts.service.js';
import { effectivePriceRial, saleActive } from './pricing.js';

export const PRODUCT_KINDS = ['course', 'channel', 'podcast', 'book', 'flashcard_deck'] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];
type Product = typeof products.$inferSelect;

/** Public listing changes rarely; a short cache keeps peak traffic off Postgres (DEC-071). */
const LIST_TTL_MS = 30_000;
const LIST_CACHE_MAX = 500;

function encodeCursor(p: { sortOrder: number; id: string }) {
  return Buffer.from(`${p.sortOrder}:${p.id}`).toString('base64url');
}
function decodeCursor(c: string): { sortOrder: number; id: string } {
  const [s, id] = Buffer.from(c, 'base64url').toString().split(':');
  const sortOrder = Number(s);
  if (!Number.isInteger(sortOrder) || !id || !/^[0-9a-f-]{36}$/.test(id)) {
    throw new ApiError(HttpStatus.BAD_REQUEST, 'BAD_CURSOR', 'نشانگر صفحه نامعتبر است');
  }
  return { sortOrder, id };
}

/** Money and dates as JSON-safe values; price is null when the product is not sold alone. */
export function priceView(p: Product, now = new Date()) {
  const sold = p.accessMode === 'purchase' || p.accessMode === 'subscription_or_purchase';
  const payable = effectivePriceRial(p, now);
  if (!sold || payable === null) return null;
  const onSale = saleActive(p, now);
  return { listRial: p.priceRial!.toString(), payableRial: payable.toString(), onSale, saleEndsAt: onSale ? (p.saleEndsAt?.toISOString() ?? null) : null };
}

export function productCard(p: Product) {
  return {
    id: p.id,
    kind: p.kind,
    slug: p.slug,
    title: p.title,
    summary: p.summary,
    coverUrl: p.coverPath,
    accessMode: p.accessMode,
    accessDays: p.accessDays,
    price: priceView(p),
  };
}

/** Learner-facing catalog of every product kind (ADR-0015). */
@Injectable()
export class CatalogService {
  private readonly cache = new Map<string, { at: number; value: unknown }>();

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: AccessService,
    private readonly podcasts: PodcastsService,
    private readonly books: BooksService,
  ) {}

  /** Drops cached listings; called by the catalog admin after every change. */
  invalidate() {
    this.cache.clear();
  }

  async list(kind: ProductKind, opts: { cursor?: string; limit: number }) {
    const key = `${kind}|${opts.cursor ?? ''}|${opts.limit}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < LIST_TTL_MS) return hit.value as { items: ReturnType<typeof productCard>[]; nextCursor: string | null };
    const after = opts.cursor ? decodeCursor(opts.cursor) : null;
    const rows = await this.db
      .select()
      .from(products)
      .where(
        and(
          eq(products.kind, kind),
          eq(products.isPublished, true),
          isNull(products.deletedAt),
          after ? or(gt(products.sortOrder, after.sortOrder), and(eq(products.sortOrder, after.sortOrder), sql`${products.id} > ${after.id}`)) : undefined,
        ),
      )
      .orderBy(asc(products.sortOrder), asc(products.id))
      .limit(opts.limit + 1);
    const page = rows.slice(0, opts.limit);
    const value = { items: page.map(productCard), nextCursor: rows.length > opts.limit ? encodeCursor(page[page.length - 1]!) : null };
    if (this.cache.size >= LIST_CACHE_MAX) this.cache.clear();
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  /**
   * One product with the caller's access. A soft-deleted product is still shown
   * to users who own it (removing it from the shop never takes it from buyers).
   */
  async get(slug: string, userId: string) {
    const [p] = await this.db.select().from(products).where(and(eq(products.slug, slug), eq(products.isPublished, true)));
    if (!p) throw new ApiError(HttpStatus.NOT_FOUND, 'PRODUCT_NOT_FOUND', 'محصول پیدا نشد');
    const access = await this.access.productAccess(userId, p.id);
    if (p.deletedAt && access.reason !== 'owned') throw new ApiError(HttpStatus.NOT_FOUND, 'PRODUCT_NOT_FOUND', 'محصول پیدا نشد');
    const extra =
      p.kind === 'podcast'
        ? { podcast: await this.podcasts.detail(p.id, access.canUse) }
        : p.kind === 'book'
          ? { book: await this.books.detail(p.id, access.canUse) }
          : {};
    return {
      ...productCard(p),
      description: p.description,
      gallery: p.gallery,
      access: { canUse: access.canUse, reason: access.reason, endsAt: access.endsAt?.toISOString() ?? null },
      ...extra,
    };
  }

  /** Products the caller owns (bought, granted or legacy), newest first. */
  async mine(userId: string) {
    const rows = await this.db.execute<{ id: string; ends_at: Date | null }>(sql`
      SELECT p.id, e.ends_at FROM product_entitlements e JOIN products p ON p.id = e.product_id
      WHERE e.user_id = ${userId} AND p.is_published
      ORDER BY e.updated_at DESC LIMIT 500`);
    if (rows.rows.length === 0) return [];
    const ids = rows.rows.map((r) => r.id);
    const full = await this.db.select().from(products).where(inArray(products.id, ids));
    const byId = new Map(full.map((p) => [p.id, p]));
    const now = Date.now();
    return rows.rows.map((r) => {
      const endsAt = r.ends_at === null ? null : new Date(r.ends_at);
      return { ...productCard(byId.get(r.id)!), endsAt: endsAt?.toISOString() ?? null, active: endsAt === null || endsAt.getTime() > now };
    });
  }
}
