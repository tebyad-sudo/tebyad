import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, rial, updatedAt } from './_common.js';
import { users } from './identity.js';
import { products } from './catalog.js';
import { accessSource } from './_enums.js';

/** Plans are defined by admins with price and duration (DEC-055). */
export const subscriptionPlans = pgTable(
  'subscription_plans',
  {
    id: id(),
    code: text('code').notNull(),
    title: text('title').notNull(),
    durationDays: integer('duration_days').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('subscription_plans_code_uq').on(t.code), check('plan_duration_positive', sql`${t.durationDays} > 0`)],
);

/** Price history: a price change is a new row, never an update (audit + reporting). */
export const planPrices = pgTable(
  'plan_prices',
  {
    id: id(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => subscriptionPlans.id),
    priceRial: rial('price_rial').notNull(),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull().defaultNow(),
    validTo: timestamp('valid_to', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('plan_prices_plan_idx').on(t.planId, t.validFrom), check('plan_price_nonnegative', sql`${t.priceRial} >= 0`)],
);

/**
 * Subscription periods are separate rows (finding #1 of the reference-doc review):
 * this makes renewals, churn and MRR computable and keeps history.
 * Access check = exists a period where now() between starts_at and ends_at and not revoked.
 */
export const subscriptionPeriods = pgTable(
  'subscription_periods',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    planId: uuid('plan_id').references(() => subscriptionPlans.id),
    source: accessSource('source').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    paymentId: uuid('payment_id').references(() => payments.id),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    index('subscription_periods_user_idx').on(t.userId, t.endsAt),
    check('period_order', sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

/** What a code can be used for (DEC-068). `product` codes name one product. */
export const discountScope = pgEnum('discount_scope', ['all', 'subscription', 'product']);

export const discountCodes = pgTable(
  'discount_codes',
  {
    id: id(),
    code: text('code').notNull(),
    percentOff: integer('percent_off'),
    amountOffRial: rial('amount_off_rial'),
    maxUses: integer('max_uses'),
    maxUsesPerUser: integer('max_uses_per_user').notNull().default(1),
    validFrom: timestamp('valid_from', { withTimezone: true }),
    validTo: timestamp('valid_to', { withTimezone: true }),
    isActive: boolean('is_active').notNull().default(true),
    scope: discountScope('scope').notNull().default('all'),
    productId: uuid('product_id').references(() => products.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('discount_codes_code_uq').on(sql`upper(${t.code})`),
    check(
      'discount_one_kind',
      sql`(${t.percentOff} IS NULL) <> (${t.amountOffRial} IS NULL)`,
    ),
    check('discount_percent_range', sql`${t.percentOff} IS NULL OR (${t.percentOff} BETWEEN 1 AND 100)`),
    check('discount_scope_product', sql`(${t.scope} = 'product') = (${t.productId} IS NOT NULL)`),
  ],
);

export const paymentPurpose = pgEnum('payment_purpose', ['subscription', 'course', 'wallet_topup', 'product']);
export const paymentStatus = pgEnum('payment_status', ['pending', 'paid', 'failed', 'cancelled']);

/**
 * Gateway payments. Each purchasable item has its own FK column (no free-text
 * item_id, finding #7) and an idempotency key prevents double processing.
 */
export const payments = pgTable(
  'payments',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    purpose: paymentPurpose('purpose').notNull(),
    planId: uuid('plan_id').references(() => subscriptionPlans.id),
    planPriceId: uuid('plan_price_id').references(() => planPrices.id),
    /** Product bought (purpose = product). Purpose `course` is unused since 0.5.0 (kept: enum values cannot be dropped). */
    productId: uuid('product_id').references(() => products.id),
    amountRial: rial('amount_rial').notNull(),
    discountRial: rial('discount_rial').notNull().default(sql`0`),
    discountCodeId: uuid('discount_code_id').references(() => discountCodes.id),
    /** Adapter name, e.g. "zarinpal". Provider is still open (DEC-050). */
    gateway: text('gateway').notNull(),
    gatewayAuthority: text('gateway_authority'),
    gatewayRefId: text('gateway_ref_id'),
    gatewayRaw: jsonb('gateway_raw'),
    status: paymentStatus('status').notNull().default('pending'),
    idempotencyKey: text('idempotency_key').notNull(),
    /** Marketing attribution down to the transaction (DEC-054). */
    utmTouchId: uuid('utm_touch_id'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('payments_idempotency_uq').on(t.idempotencyKey),
    uniqueIndex('payments_gateway_authority_uq').on(t.gateway, t.gatewayAuthority),
    index('payments_user_idx').on(t.userId, t.createdAt),
    check('payment_amount_nonnegative', sql`${t.amountRial} >= 0 AND ${t.discountRial} >= 0`),
    check(
      'payment_item_matches_purpose',
      sql`(${t.purpose}::text = 'subscription' AND ${t.planId} IS NOT NULL AND ${t.productId} IS NULL)
       OR (${t.purpose}::text = 'product' AND ${t.productId} IS NOT NULL AND ${t.planId} IS NULL)
       OR (${t.purpose}::text = 'wallet_topup' AND ${t.planId} IS NULL AND ${t.productId} IS NULL)`,
    ),
  ],
);

/** Every single use of a discount code (finding #5), so concurrent use is countable and auditable. */
export const discountRedemptions = pgTable(
  'discount_redemptions',
  {
    id: id(),
    discountCodeId: uuid('discount_code_id')
      .notNull()
      .references(() => discountCodes.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('discount_redemptions_payment_uq').on(t.paymentId),
    index('discount_redemptions_code_user_idx').on(t.discountCodeId, t.userId),
  ],
);

/** UTM first/last touch records (DEC-054). Linked to user after login, to payment on purchase. */
export const utmTouches = pgTable(
  'utm_touches',
  {
    id: id(),
    /** Random id kept in a first-party cookie before login. */
    anonymousId: text('anonymous_id').notNull(),
    userId: uuid('user_id').references(() => users.id),
    utmSource: text('utm_source'),
    utmMedium: text('utm_medium'),
    utmCampaign: text('utm_campaign'),
    utmTerm: text('utm_term'),
    utmContent: text('utm_content'),
    referrer: text('referrer'),
    landingPath: text('landing_path'),
    createdAt: createdAt(),
  },
  (t) => [index('utm_touches_anon_idx').on(t.anonymousId), index('utm_touches_user_idx').on(t.userId)],
);
