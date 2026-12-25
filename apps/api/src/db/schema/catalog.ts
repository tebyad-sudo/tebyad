import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, rial, updatedAt } from './_common.js';
import { accessSource } from './_enums.js';
import { payments } from './billing.js';
import { users } from './identity.js';

/**
 * Everything a user can open or buy (DEC-066, ADR-0015). Content tables share
 * the product's primary key (courses.id = products.id, ...), so one product row
 * holds title, cover, pricing and publish state for every kind.
 */
export const productKind = pgEnum('product_kind', ['course', 'channel', 'podcast', 'book', 'flashcard_deck']);

/**
 * free                      everyone logged in
 * subscription              anyone with an active subscription period
 * purchase                  sold separately only
 * subscription_or_purchase  either of the two
 * A user who owns the product (product_entitlements) can always open it.
 */
export const accessMode = pgEnum('access_mode', ['free', 'subscription', 'purchase', 'subscription_or_purchase']);

export const products = pgTable(
  'products',
  {
    id: id(),
    kind: productKind('kind').notNull(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    /** One or two plain sentences for cards and lists. */
    summary: text('summary'),
    /** Sanitized rich HTML for the product page. */
    description: text('description'),
    /** URL path of the cover, served by the API (/api/media/products/... or /api/media/legacy/...). */
    coverPath: text('cover_path'),
    /** More product images (URL paths), in display order. */
    gallery: jsonb('gallery').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    accessMode: accessMode('access_mode').notNull().default('subscription'),
    /** List price; required when the product is sold (purchase modes). */
    priceRial: rial('price_rial'),
    /** Discounted price inside the sale window (both ends optional). */
    salePriceRial: rial('sale_price_rial'),
    saleStartsAt: timestamp('sale_starts_at', { withTimezone: true }),
    saleEndsAt: timestamp('sale_ends_at', { withTimezone: true }),
    /** Access length after a purchase, in days; null = permanent. */
    accessDays: integer('access_days'),
    isPublished: boolean('is_published').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    /** Soft delete: hidden everywhere, but owners keep what they bought. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('products_slug_uq').on(t.slug),
    index('products_listing_idx').on(t.kind, t.sortOrder, t.id).where(sql`${t.isPublished} AND ${t.deletedAt} IS NULL`),
    check('products_price_nonnegative', sql`(${t.priceRial} IS NULL OR ${t.priceRial} >= 0) AND (${t.salePriceRial} IS NULL OR ${t.salePriceRial} >= 0)`),
    check('products_sale_below_price', sql`${t.salePriceRial} IS NULL OR (${t.priceRial} IS NOT NULL AND ${t.salePriceRial} < ${t.priceRial})`),
    check('products_sale_window', sql`${t.saleStartsAt} IS NULL OR ${t.saleEndsAt} IS NULL OR ${t.saleEndsAt} > ${t.saleStartsAt}`),
    check('products_access_days', sql`${t.accessDays} IS NULL OR ${t.accessDays} > 0`),
    check('products_sold_has_price', sql`${t.accessMode} NOT IN ('purchase', 'subscription_or_purchase') OR ${t.priceRial} IS NOT NULL`),
  ],
);

/** What a user owns (bought, granted, or carried over from the previous system). */
export const productEntitlements = pgTable(
  'product_entitlements',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    source: accessSource('source').notNull(),
    paymentId: uuid('payment_id').references(() => payments.id),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull().defaultNow(),
    /** null = permanent. */
    endsAt: timestamp('ends_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.productId] }), index('product_entitlements_product_idx').on(t.productId)],
);

/**
 * Files of a product are either uploaded (a storage key under products/<id>/) or
 * an external https link the API redirects to after the access check (DEC-066).
 */
const oneSource = (key: unknown, url: unknown) => sql`NOT (${key} IS NOT NULL AND ${url} IS NOT NULL)`;

export const podcasts = pgTable('podcasts', {
  id: uuid('id')
    .primaryKey()
    .references(() => products.id),
  /** Host or narrator shown on the page. */
  host: text('host'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const podcastEpisodes = pgTable(
  'podcast_episodes',
  {
    id: id(),
    podcastId: uuid('podcast_id')
      .notNull()
      .references(() => podcasts.id),
    title: text('title').notNull(),
    descriptionHtml: text('description_html'),
    durationSeconds: integer('duration_seconds'),
    audioKey: text('audio_key'),
    audioUrl: text('audio_url'),
    /** Playable by every logged-in user, like the free sample episodes of courses. */
    isFreePreview: boolean('is_free_preview').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('podcast_episodes_podcast_idx').on(t.podcastId, t.sortOrder), check('podcast_episodes_one_source', oneSource(t.audioKey, t.audioUrl))],
);

export const books = pgTable(
  'books',
  {
    id: uuid('id')
      .primaryKey()
      .references(() => products.id),
    author: text('author'),
    publisher: text('publisher'),
    pages: integer('pages'),
    fileKey: text('file_key'),
    fileUrl: text('file_url'),
    /** Sample pages anyone logged in may read (uploaded only). */
    previewKey: text('preview_key'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check('books_one_source', oneSource(t.fileKey, t.fileUrl))],
);
