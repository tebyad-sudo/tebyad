import { z } from 'zod';
import { rialString } from '../payments/payments.schemas.js';
import { PRODUCT_KINDS } from './catalog.service.js';

/** External files must be https (no mixed content, no plain-http leaks of paid links). */
export const httpsUrl = z.url({ protocol: /^https$/, message: 'فقط نشانی https پذیرفته می‌شود' }).max(2000);
const isoDate = z.iso.datetime({ offset: true });

const productFields = {
  slug: z.string().regex(/^[a-z0-9-]{2,80}$/, 'نشانی فقط حروف کوچک انگلیسی، عدد و خط تیره'),
  title: z.string().trim().min(1).max(200),
  summary: z.string().trim().max(500).nullable().optional(),
  description: z.string().max(50_000).nullable().optional(),
  accessMode: z.enum(['free', 'subscription', 'purchase', 'subscription_or_purchase']),
  priceRial: rialString.nullable().optional(),
  salePriceRial: rialString.nullable().optional(),
  saleStartsAt: isoDate.nullable().optional(),
  saleEndsAt: isoDate.nullable().optional(),
  /** Access length after purchase; null = permanent. */
  accessDays: z.number().int().min(1).max(3650).nullable().optional(),
  isPublished: z.boolean().optional(),
  sortOrder: z.number().int().min(-100_000).max(100_000).optional(),
  // kind-specific
  certificateThresholdPercent: z.number().int().min(0).max(100).optional(),
  host: z.string().trim().max(200).nullable().optional(),
  author: z.string().trim().max(200).nullable().optional(),
  publisher: z.string().trim().max(200).nullable().optional(),
  pages: z.number().int().min(1).max(100_000).nullable().optional(),
};

/** Decks are created by the Anki import; every other kind here. */
export const productCreateSchema = z.strictObject({ kind: z.enum(PRODUCT_KINDS.filter((k) => k !== 'flashcard_deck') as ['course', 'channel', 'podcast', 'book']), ...productFields });
export type ProductCreate = z.infer<typeof productCreateSchema>;

export const productUpdateSchema = z.strictObject(productFields).partial();
export type ProductUpdate = z.infer<typeof productUpdateSchema>;

export const adminListQuery = z.object({
  kind: z.enum(PRODUCT_KINDS).optional(),
  q: z.string().trim().max(100).optional(),
  deleted: z.enum(['0', '1']).default('0'),
});

export const episodeSchema = z.strictObject({
  title: z.string().trim().min(1).max(300),
  descriptionHtml: z.string().max(20_000).nullable().optional(),
  durationSeconds: z.coerce.number().int().min(0).max(24 * 3600).nullable().optional(),
  isFreePreview: z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean()).optional(),
  sortOrder: z.coerce.number().int().min(0).max(100_000).optional(),
  publishedAt: isoDate.nullable().optional(),
  /** Instead of an uploaded file. */
  audioUrl: httpsUrl.nullable().optional(),
});
export type EpisodeInput = z.infer<typeof episodeSchema>;

export const bookLinkSchema = z.strictObject({ fileUrl: httpsUrl });

export const grantSchema = z.strictObject({ userId: z.uuid(), days: z.number().int().min(1).max(3650).nullable().default(null) });
export const gallerySchema = z.strictObject({ gallery: z.array(z.string().max(300)).max(20) });
