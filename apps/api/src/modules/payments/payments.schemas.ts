import { z } from 'zod';

/** Rial amounts travel as decimal strings (bigint-safe). */
export const rialString = z.string().regex(/^\d{1,15}$/, 'مبلغ نامعتبر است');
/** A price somebody pays: zero is a typing mistake (a free offer is a 100% discount code). */
const positiveRial = rialString.refine((v) => BigInt(v) > 0n, 'قیمت باید بیشتر از صفر باشد');

export const checkoutSchema = z.discriminatedUnion('purpose', [
  z.object({
    purpose: z.literal('subscription'),
    planId: z.uuid(),
    discountCode: z.string().trim().min(1).max(64).optional(),
    /** Pay the whole amount from the wallet (DEC-052). Partial wallet payment is not supported yet. */
    useWallet: z.boolean().default(false),
  }),
  z.object({
    /** A single product: course, channel, podcast, book or deck (ADR-0015). */
    purpose: z.literal('product'),
    productId: z.uuid(),
    discountCode: z.string().trim().min(1).max(64).optional(),
    useWallet: z.boolean().default(false),
  }),
  z.object({ purpose: z.literal('wallet_topup'), amountRial: rialString }),
]);
export type CheckoutDto = z.infer<typeof checkoutSchema>;

export const utmSchema = z.object({
  anonymousId: z.string().min(8).max(64),
  utmSource: z.string().max(200).optional(),
  utmMedium: z.string().max(200).optional(),
  utmCampaign: z.string().max(200).optional(),
  utmTerm: z.string().max(200).optional(),
  utmContent: z.string().max(200).optional(),
  referrer: z.string().max(1000).optional(),
  landingPath: z.string().max(1000).optional(),
});

// ---------------- admin ----------------

export const planCreateSchema = z.object({
  code: z.string().regex(/^[a-z0-9_-]{2,40}$/),
  title: z.string().trim().min(1).max(120),
  durationDays: z.number().int().min(1).max(3660),
  priceRial: positiveRial,
  sortOrder: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});
export const planUpdateSchema = planCreateSchema.omit({ code: true, priceRial: true });
export const priceSchema = z.object({ priceRial: positiveRial });

export const discountSchema = z
  .object({
    code: z.string().trim().regex(/^[A-Za-z0-9_-]{3,64}$/),
    percentOff: z.number().int().min(1).max(100).nullable().default(null),
    amountOffRial: rialString.nullable().default(null),
    maxUses: z.number().int().min(1).nullable().default(null),
    maxUsesPerUser: z.number().int().min(1).default(1),
    validFrom: z.iso.datetime({ offset: true }).nullable().default(null),
    validTo: z.iso.datetime({ offset: true }).nullable().default(null),
    isActive: z.boolean().default(true),
    /** all = any purchase; subscription = plans only; product = one product (productId). */
    scope: z.enum(['all', 'subscription', 'product']).default('all'),
    productId: z.uuid().nullable().default(null),
  })
  .refine((d) => (d.percentOff === null) !== (d.amountOffRial === null), { message: 'یا درصد یا مبلغ ثابت', path: ['percentOff'] })
  .refine((d) => (d.scope === 'product') === (d.productId !== null), { message: 'برای کد مخصوص یک محصول، محصول را انتخاب کنید', path: ['productId'] })
  .refine((d) => !d.validFrom || !d.validTo || new Date(d.validTo) > new Date(d.validFrom), { message: 'پایان اعتبار باید بعد از شروع آن باشد', path: ['validTo'] });
export type DiscountInput = z.infer<typeof discountSchema>;

export const grantSchema = z.object({ days: z.number().int().min(1).max(3660), note: z.string().trim().min(3).max(500) });

export const paymentsQuerySchema = z.object({
  status: z.enum(['pending', 'paid', 'failed', 'cancelled']).optional(),
  userId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
