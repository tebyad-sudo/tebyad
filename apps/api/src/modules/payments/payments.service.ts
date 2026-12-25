import { NotificationsService } from '../notifications/notifications.service.js';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { discountFor } from '@tebyad/shared';
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { ENV, type Env } from '../../config/env.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import {
  discountCodes,
  discountRedemptions,
  payments,
  planPrices,
  productEntitlements,
  products,
  subscriptionPeriods,
  subscriptionPlans,
  users,
  utmTouches,
} from '../../db/schema/index.js';
import { effectivePriceRial, extendAccess } from '../catalog/pricing.js';
import { SettingsService } from '../settings/settings.service.js';
import { LedgerService, type Tx } from '../wallet/ledger.service.js';
import { PaymentGateway } from './gateway.js';
import type { CheckoutDto } from './payments.schemas.js';

type Payment = typeof payments.$inferSelect;

/** Ledger accounts per purchase type. course_revenue holds every single-product sale (ADR-0015). */
/** How long the recovery job keeps retrying activation before crediting the wallet (DEC-081). */
export const RECOVERY_WINDOW_MS = 60 * 60 * 1000;

function revenueFor(purpose: Payment['purpose']) {
  return purpose === 'subscription'
    ? ({ revenueAccount: 'subscription_revenue', kind: 'subscription_purchase' } as const)
    : ({ revenueAccount: 'course_revenue', kind: 'course_purchase' } as const);
}

export interface CheckoutResult {
  paymentId: string;
  status: Payment['status'];
  /** Present when the user must go to the gateway. */
  redirectUrl: string | null;
  amountRial: string;
  discountRial: string;
  payableRial: string;
}

/**
 * Purchases (DEC-050..055).
 *
 * Money rules:
 * - Prices come from the server (plan_prices, products), never from the client.
 *   A product's sale price is frozen into the payment at checkout, so a sale that
 *   ends while the user is at the gateway does not change what they pay.
 * - A discount code is locked (FOR UPDATE) while its uses are counted, so two
 *   concurrent checkouts cannot exceed `max_uses`. Pending payments hold a use
 *   until they expire (PAYMENT_PENDING_TTL_MINUTES).
 * - The gateway callback is processed under a row lock and only once; the
 *   gateway's server-side verify() is the only proof of payment.
 * - Every paid payment is posted to the double-entry ledger with key `payment:<id>`,
 *   so retries never double-post and the daily reconcile can match them.
 * - No refunds (DEC-051).
 */
@Injectable()
export class PaymentsService {
  private readonly log = new Logger(PaymentsService.name);

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly gateway: PaymentGateway,
    private readonly ledger: LedgerService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  private callbackUrl(): string {
    return `${this.env.WEB_ORIGIN.replace(/\/$/, '')}/api/payments/callback`;
  }

  resultUrl(paymentId: string | null): string {
    const base = `${this.env.WEB_ORIGIN.replace(/\/$/, '')}/payments/result`;
    return paymentId ? `${base}?id=${paymentId}` : base;
  }

  async checkout(userId: string, dto: CheckoutDto, ctx: { idempotencyKey: string; anonymousId: string | null }): Promise<CheckoutResult> {
    const idempotencyKey = `${userId}:${ctx.idempotencyKey}`;
    const [existing] = await this.db.select().from(payments).where(eq(payments.idempotencyKey, idempotencyKey));
    if (existing) return this.toResult(existing);

    const created = await this.db.transaction(async (tx) => {
      const utmTouchId = await this.latestTouch(tx, userId, ctx.anonymousId);
      if (dto.purpose === 'wallet_topup') {
        const amount = BigInt(dto.amountRial);
        const { walletTopupMinRial: min, walletTopupMaxRial: max } = await this.settings.get();
        if (amount < min || (max !== null && amount > max)) {
          throw new ApiError(HttpStatus.BAD_REQUEST, 'TOPUP_AMOUNT_OUT_OF_RANGE', 'مبلغ شارژ خارج از محدوده مجاز است', {
            minRial: min.toString(),
            maxRial: max?.toString() ?? null,
          });
        }
        const [p] = await tx
          .insert(payments)
          .values({ userId, purpose: 'wallet_topup', amountRial: amount, gateway: this.gateway.name, idempotencyKey, utmTouchId })
          .returning();
        return p!;
      }

      const item =
        dto.purpose === 'product'
          ? { kind: 'product' as const, ...(await this.sellableProduct(tx, userId, dto.productId)) }
          : { kind: 'subscription' as const, ...(await this.currentPlanPrice(tx, dto.planId)) };
      const listRial = item.kind === 'product' ? item.priceRial : item.price.priceRial;
      const discount = dto.discountCode
        ? await this.reserveDiscount(tx, userId, dto.discountCode, item.kind === 'product' ? { kind: 'product', productId: item.productId } : { kind: 'subscription' })
        : null;
      const discountRial = discount ? discountFor(listRial, discount) : 0n;
      const payable = listRial - discountRial;
      const via = payable === 0n ? 'none' : dto.useWallet ? 'wallet' : this.gateway.name;

      const [p] = await tx
        .insert(payments)
        .values({
          userId,
          ...(item.kind === 'product'
            ? { purpose: 'product' as const, productId: item.productId }
            : { purpose: 'subscription' as const, planId: item.plan.id, planPriceId: item.price.id }),
          amountRial: listRial,
          discountRial,
          discountCodeId: discount?.id ?? null,
          gateway: via,
          idempotencyKey,
          utmTouchId,
        })
        .returning();
      if (discount) await tx.insert(discountRedemptions).values({ discountCodeId: discount.id, userId, paymentId: p!.id });

      if (via === 'wallet') {
        await this.ledger.spend(
          {
            userId,
            amountRial: payable,
            ...revenueFor(p!.purpose),
            idempotencyKey: `payment:${p!.id}`,
            paymentId: p!.id,
          },
          tx,
        );
      }
      if (via === 'wallet' || via === 'none') return this.markPaid(tx, p!, null, { via });
      return p!;
    });

    if (created.status !== 'pending') return this.toResult(created);

    // Talk to the gateway outside the DB transaction (network call).
    try {
      const [user] = await this.db.select({ mobile: users.mobile }).from(users).where(eq(users.id, userId));
      const res = await this.gateway.request({
        paymentId: created.id,
        amountRial: created.amountRial - created.discountRial,
        description: created.purpose === 'wallet_topup' ? 'شارژ کیف پول طبیاد' : created.purpose === 'product' ? 'خرید محتوای طبیاد' : 'خرید اشتراک طبیاد',
        callbackUrl: this.callbackUrl(),
        mobile: user!.mobile,
      });
      const [updated] = await this.db
        .update(payments)
        .set({ gatewayAuthority: res.authority, gatewayRaw: { redirectUrl: res.redirectUrl } })
        .where(eq(payments.id, created.id))
        .returning();
      return this.toResult(updated!);
    } catch (e) {
      this.log.error(`gateway request failed for payment ${created.id}: ${(e as Error).message}`);
      await this.db.transaction(async (tx) => this.release(tx, created.id, 'failed'));
      throw new ApiError(HttpStatus.BAD_GATEWAY, 'GATEWAY_UNAVAILABLE', 'اتصال به درگاه پرداخت برقرار نشد؛ دوباره تلاش کنید');
    }
  }

  /**
   * Gateway redirect back. Safe to call many times (browser refresh, gateway retries).
   * Returns the payment id for the result page, or null when the authority is unknown.
   */
  async handleCallback(query: Record<string, string>): Promise<string | null> {
    const authority = query['authority'] ?? query['Authority'];
    if (!authority) return null;
    const [found] = await this.db
      .select({ id: payments.id })
      .from(payments)
      .where(and(eq(payments.gateway, this.gateway.name), eq(payments.gatewayAuthority, authority)));
    if (!found) return null;

    try {
      await this.settle(found.id, authority, query);
    } catch (e) {
      // Gateway unreachable or slow: the payment stays pending; the result page polls and
      // the reconcile job (or the user's next refresh) verifies it again.
      this.log.warn(`callback verify failed for payment ${found.id}: ${String(e)}`);
    }
    return found.id;
  }

  private async settle(paymentId: string, authority: string, query: Record<string, string>) {
    const found = { id: paymentId };
    let verified = false;
    let refId: string | null = null;
    try {
      await this.settleTx(found, authority, query, (r) => {
        verified = true;
        refId = r;
      });
    } catch (e) {
      // Money taken at the gateway but our side failed: tell finance, support and the super
      // admin now (reference spec §8). The payment stays pending with verified_at set, so the
      // recovery job retries it and, if it still fails, credits the user's wallet (DEC-081).
      if (verified) {
        this.log.error(`payment ${paymentId} verified at gateway but activation failed: ${(e as Error).message}`);
        await this.db.update(payments).set({ verifiedAt: sql`coalesce(${payments.verifiedAt}, now())`, gatewayRefId: sql`coalesce(${payments.gatewayRefId}, ${refId})` }).where(eq(payments.id, paymentId));
        await this.notifications
          .alertStaff(['finance_admin', 'support_agent', 'super_admin'], 'payment_activation_failed', { key: `payment:${paymentId}`, paymentId })
          .catch((err: unknown) => this.log.error(`staff alert failed: ${String(err)}`));
      }
      throw e;
    }
    await this.noticeDuplicate(paymentId);
  }

  /** A product bought again while already owned for ever: markPaid moved the money to the wallet; tell the user and finance. */
  private async noticeDuplicate(paymentId: string) {
    const [p] = await this.db.select().from(payments).where(eq(payments.id, paymentId));
    const raw = (p?.gatewayRaw ?? {}) as Record<string, unknown>;
    if (!p || raw['creditedToWallet'] !== 'duplicate') return;
    await this.walletCreditNotices(p, 'خرید تکراری محصولی که قبلاً داشت');
  }

  private async walletCreditNotices(p: Payment, reason: string) {
    const toman = ((p.amountRial - p.discountRial) / 10n).toLocaleString('fa-IR');
    await this.notifications.notify(p.userId, 'payment_credited_wallet', { toman, paymentId: p.id }, ['in_app', 'sms']);
    await this.notifications
      .alertStaff(['finance_admin', 'super_admin'], 'payment_credited_wallet_staff', { key: `credit:${p.id}`, paymentId: p.id, toman, reason })
      .catch((err: unknown) => this.log.error(`staff alert failed: ${String(err)}`));
  }

  /**
   * Recovery (DEC-081), every 10 minutes: payments the gateway confirmed but we could not
   * activate. Each is activated again without a second gateway verify (verified_at proves it).
   * When it still fails after RECOVERY_WINDOW_MS, the money goes to the user's wallet, the
   * user gets an SMS and finance and the super admin are told.
   */
  async recoverVerified(now = new Date()): Promise<{ activated: number; credited: number }> {
    const rows = await this.db
      .select()
      .from(payments)
      .where(and(inArray(payments.status, ['pending', 'cancelled']), isNotNull(payments.verifiedAt), isNotNull(payments.gatewayAuthority)))
      .limit(200);
    let activated = 0;
    let credited = 0;
    for (const p of rows) {
      try {
        await this.settleTx({ id: p.id }, p.gatewayAuthority!, {}, () => undefined, true);
        const [after] = await this.db.select({ status: payments.status }).from(payments).where(eq(payments.id, p.id));
        if (after?.status === 'paid') {
          activated++;
          await this.noticeDuplicate(p.id);
          continue;
        }
      } catch (e) {
        this.log.warn(`recovery retry failed for payment ${p.id}: ${(e as Error).message}`);
      }
      if (now.getTime() - p.verifiedAt!.getTime() >= RECOVERY_WINDOW_MS && (await this.creditToWallet(p.id, 'activation_failed'))) {
        credited++;
        const [fresh] = await this.db.select().from(payments).where(eq(payments.id, p.id));
        await this.walletCreditNotices(fresh!, 'فعال‌سازی پس از پرداخت انجام نشد');
      }
    }
    if (activated || credited) this.log.log(`payment recovery: ${activated} activated, ${credited} credited to wallet`);
    return { activated, credited };
  }

  /** Moves a confirmed payment's money to the user's wallet instead of the purchase. Idempotent with the purchase itself (same ledger key). */
  private async creditToWallet(paymentId: string, reason: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT 1 FROM ${payments} WHERE ${payments.id} = ${paymentId} FOR UPDATE`);
      const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId));
      if (!p || (p.status !== 'pending' && p.status !== 'cancelled')) return false;
      const payable = p.amountRial - p.discountRial;
      const clearing = await this.ledger.systemAccountId('gateway_clearing', tx);
      const wallet = await this.ledger.userWalletAccountId(p.userId, tx);
      await this.ledger.post(
        {
          kind: 'adjustment',
          idempotencyKey: `payment:${p.id}`,
          paymentId: p.id,
          description: 'برگشت پرداخت به کیف پول (فعال‌سازی ناموفق)',
          lines: [
            { accountId: clearing, amountRial: payable },
            { accountId: wallet, amountRial: -payable },
          ],
        },
        tx,
      );
      await tx.delete(discountRedemptions).where(eq(discountRedemptions.paymentId, p.id));
      await tx
        .update(payments)
        .set({ status: 'paid', paidAt: new Date(), gatewayRaw: { creditedToWallet: reason, before: p.gatewayRaw ?? null } })
        .where(eq(payments.id, p.id));
      return true;
    });
  }

  /**
   * `alreadyVerified`: the gateway confirmed this payment earlier (verified_at is set), so
   * it is not asked again. A second verify can answer "already verified" or time out, and
   * must never turn money we hold into a failed payment.
   */
  private async settleTx(found: { id: string }, authority: string, query: Record<string, string>, onVerified: (refId: string) => void, alreadyVerified = false) {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT 1 FROM ${payments} WHERE ${payments.id} = ${found.id} FOR UPDATE`);
      const [p] = await tx.select().from(payments).where(eq(payments.id, found.id));
      // "cancelled" = expired while the user was still at the gateway: still verify, the money may have arrived.
      if (!p || (p.status !== 'pending' && p.status !== 'cancelled')) return;
      const result = alreadyVerified && p.verifiedAt ? { ok: true as const, refId: p.gatewayRefId ?? `recovered:${p.id}`, raw: { recovered: true } } : await this.gateway.verify({ authority, amountRial: p.amountRial - p.discountRial, query });
      if (result.ok) onVerified(result.refId);
      if (!result.ok) {
        await tx.update(payments).set({ status: 'failed', gatewayRaw: { reason: result.reason, raw: result.raw } }).where(eq(payments.id, p.id));
        await tx.delete(discountRedemptions).where(eq(discountRedemptions.paymentId, p.id));
        return;
      }
      if (p.status === 'cancelled' && p.discountCodeId) {
        // The use was released on expiry; take it again (may exceed max_uses by one, logged for the reconcile report).
        await tx.insert(discountRedemptions).values({ discountCodeId: p.discountCodeId, userId: p.userId, paymentId: p.id }).onConflictDoNothing();
      }
      const payable = p.amountRial - p.discountRial;
      const clearing = await this.ledger.systemAccountId('gateway_clearing', tx);
      if (p.purpose === 'wallet_topup') {
        const wallet = await this.ledger.userWalletAccountId(p.userId, tx);
        await this.ledger.post(
          {
            kind: 'wallet_topup',
            idempotencyKey: `payment:${p.id}`,
            paymentId: p.id,
            lines: [
              { accountId: clearing, amountRial: payable },
              { accountId: wallet, amountRial: -payable },
            ],
          },
          tx,
        );
      } else {
        const { revenueAccount, kind } = revenueFor(p.purpose);
        const revenue = await this.ledger.systemAccountId(revenueAccount, tx);
        await this.ledger.post(
          {
            kind,
            idempotencyKey: `payment:${p.id}`,
            paymentId: p.id,
            lines: [
              { accountId: clearing, amountRial: payable },
              { accountId: revenue, amountRial: -payable },
            ],
          },
          tx,
        );
      }
      await this.markPaid(tx, p, result.refId, result.raw);
    });
  }

  async getOwn(userId: string, paymentId: string) {
    const [p] = await this.db.select().from(payments).where(and(eq(payments.id, paymentId), eq(payments.userId, userId)));
    if (!p) throw new ApiError(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'پرداخت پیدا نشد');
    return { ...this.toResult(p), purpose: p.purpose, refId: p.gatewayRefId, paidAt: p.paidAt, createdAt: p.createdAt };
  }

  async listOwn(userId: string) {
    const rows = await this.db.select().from(payments).where(eq(payments.userId, userId)).orderBy(desc(payments.createdAt)).limit(100);
    return rows.map((p) => ({ ...this.toResult(p), purpose: p.purpose, refId: p.gatewayRefId, paidAt: p.paidAt, createdAt: p.createdAt }));
  }

  /** Cancels unpaid gateway payments older than the TTL and frees their discount uses. */
  async expirePending(): Promise<number> {
    const cutoff = new Date(Date.now() - this.env.PAYMENT_PENDING_TTL_MINUTES * 60_000);
    return this.db.transaction(async (tx) => {
      const expired = await tx
        .update(payments)
        .set({ status: 'cancelled' })
        .where(and(eq(payments.status, 'pending'), lte(payments.createdAt, cutoff)))
        .returning({ id: payments.id });
      if (expired.length > 0) {
        await tx.delete(discountRedemptions).where(inArray(discountRedemptions.paymentId, expired.map((e) => e.id)));
      }
      return expired.length;
    });
  }

  // ---------------------------------------------------------------- helpers

  private toResult(p: Payment): CheckoutResult {
    const raw = p.gatewayRaw as { redirectUrl?: string } | null;
    return {
      paymentId: p.id,
      status: p.status,
      redirectUrl: p.status === 'pending' ? (raw?.redirectUrl ?? null) : null,
      amountRial: p.amountRial.toString(),
      discountRial: p.discountRial.toString(),
      payableRial: (p.amountRial - p.discountRial).toString(),
    };
  }

  private async currentPlanPrice(tx: Tx, planId: string) {
    const now = new Date();
    const [row] = await tx
      .select({ plan: subscriptionPlans, price: planPrices })
      .from(subscriptionPlans)
      .innerJoin(
        planPrices,
        and(eq(planPrices.planId, subscriptionPlans.id), lte(planPrices.validFrom, now), or(isNull(planPrices.validTo), gt(planPrices.validTo, now))),
      )
      .where(and(eq(subscriptionPlans.id, planId), eq(subscriptionPlans.isActive, true)))
      .orderBy(desc(planPrices.validFrom))
      .limit(1);
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, 'PLAN_NOT_FOUND', 'این پلن در دسترس نیست');
    return row;
  }

  /**
   * A product the user may buy now, with the price to charge (sale price inside
   * its window). Free and subscription-only products are not sold one by one,
   * and a permanent owner cannot buy again; a time-limited owner may renew.
   */
  private async sellableProduct(tx: Tx, userId: string, productId: string) {
    const [prod] = await tx
      .select()
      .from(products)
      .where(and(eq(products.id, productId), eq(products.isPublished, true), isNull(products.deletedAt)));
    if (!prod) throw new ApiError(HttpStatus.NOT_FOUND, 'PRODUCT_NOT_FOUND', 'محصول پیدا نشد');
    const priceRial = effectivePriceRial(prod, new Date());
    if ((prod.accessMode !== 'purchase' && prod.accessMode !== 'subscription_or_purchase') || priceRial === null) {
      throw new ApiError(HttpStatus.CONFLICT, 'NOT_FOR_SALE', 'این محصول جداگانه فروخته نمی‌شود');
    }
    const [own] = await tx
      .select({ endsAt: productEntitlements.endsAt })
      .from(productEntitlements)
      .where(and(eq(productEntitlements.userId, userId), eq(productEntitlements.productId, productId)));
    if (own && own.endsAt === null) throw new ApiError(HttpStatus.CONFLICT, 'ALREADY_OWNED', 'این محصول را قبلاً خریده‌اید');
    return { productId: prod.id, priceRial };
  }

  /** Validates a code for what is being bought and locks it until the transaction ends. */
  private async reserveDiscount(tx: Tx, userId: string, code: string, target: { kind: 'subscription' } | { kind: 'product'; productId: string }) {
    const rows = await tx.execute<{ id: string }>(
      sql`SELECT id FROM ${discountCodes} WHERE upper(${discountCodes.code}) = upper(${code.trim()}) FOR UPDATE`,
    );
    const id = rows.rows[0]?.id;
    const invalid = () => new ApiError(HttpStatus.BAD_REQUEST, 'DISCOUNT_INVALID', 'کد تخفیف معتبر نیست');
    if (!id) throw invalid();
    const [d] = await tx.select().from(discountCodes).where(eq(discountCodes.id, id));
    const now = new Date();
    if (d!.userId && d!.userId !== userId) throw invalid();
    if (!d!.isActive || (d!.validFrom && d!.validFrom > now) || (d!.validTo && d!.validTo <= now)) throw invalid();
    const fits =
      d!.scope === 'all' ||
      (d!.scope === 'subscription' && target.kind === 'subscription') ||
      (d!.scope === 'product' && target.kind === 'product' && d!.productId === target.productId);
    if (!fits) throw new ApiError(HttpStatus.BAD_REQUEST, 'DISCOUNT_NOT_APPLICABLE', 'این کد تخفیف برای این خرید نیست');

    const [uses] = await tx
      .select({
        total: sql<number>`count(*)::int`,
        mine: sql<number>`count(*) FILTER (WHERE ${discountRedemptions.userId} = ${userId})::int`,
      })
      .from(discountRedemptions)
      .innerJoin(payments, eq(payments.id, discountRedemptions.paymentId))
      .where(and(eq(discountRedemptions.discountCodeId, id), inArray(payments.status, ['pending', 'paid'])));
    if (d!.maxUses !== null && uses!.total >= d!.maxUses) throw new ApiError(HttpStatus.BAD_REQUEST, 'DISCOUNT_EXHAUSTED', 'ظرفیت این کد تخفیف تمام شده است');
    if (uses!.mine >= d!.maxUsesPerUser) throw new ApiError(HttpStatus.BAD_REQUEST, 'DISCOUNT_ALREADY_USED', 'شما قبلاً از این کد استفاده کرده‌اید');
    return { id: d!.id, percentOff: d!.percentOff, amountOffRial: d!.amountOffRial };
  }

  private async latestTouch(tx: Tx, userId: string, anonymousId: string | null): Promise<string | null> {
    const [t] = await tx
      .select({ id: utmTouches.id })
      .from(utmTouches)
      .where(anonymousId ? or(eq(utmTouches.userId, userId), eq(utmTouches.anonymousId, anonymousId)) : eq(utmTouches.userId, userId))
      .orderBy(desc(utmTouches.createdAt))
      .limit(1);
    return t?.id ?? null;
  }

  /** Marks paid and grants what was bought. Subscriptions stack after the current access ends. */
  private async markPaid(tx: Tx, p: Payment, refId: string | null, raw: unknown): Promise<Payment> {
    const [paid] = await tx
      .update(payments)
      .set({ status: 'paid', paidAt: new Date(), gatewayRefId: refId, gatewayRaw: raw as object })
      .where(eq(payments.id, p.id))
      .returning();
    if (p.purpose === 'subscription') {
      const [plan] = await tx.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, p.planId!));
      const now = new Date();
      const [last] = await tx
        .select({ endsAt: subscriptionPeriods.endsAt })
        .from(subscriptionPeriods)
        .where(and(eq(subscriptionPeriods.userId, p.userId), isNull(subscriptionPeriods.revokedAt), gt(subscriptionPeriods.endsAt, now)))
        .orderBy(desc(subscriptionPeriods.endsAt))
        .limit(1);
      const startsAt = last ? last.endsAt : now;
      await tx.insert(subscriptionPeriods).values({
        userId: p.userId,
        planId: plan!.id,
        source: p.gateway === 'wallet' ? 'wallet_purchase' : 'purchase',
        startsAt,
        endsAt: new Date(startsAt.getTime() + plan!.durationDays * 86_400_000),
        paymentId: p.id,
      });
    }
    if (p.purpose === 'product') {
      // Lock the user's row for this product so two payments settling together both count.
      const own = await tx.execute<{ ends_at: Date | null }>(
        sql`SELECT ends_at FROM ${productEntitlements} WHERE user_id = ${p.userId} AND product_id = ${p.productId} FOR UPDATE`,
      );
      const [prod] = await tx.select({ accessDays: products.accessDays }).from(products).where(eq(products.id, p.productId!));
      const now = new Date();
      const current = own.rows[0] ? { endsAt: own.rows[0].ends_at === null ? null : new Date(own.rows[0].ends_at) } : null;
      if (current && current.endsAt === null && p.gateway !== 'wallet' && p.gateway !== 'none') {
        // Already owned for ever (two gateway payments for the same product): the money goes to the wallet (DEC-081).
        const payable = p.amountRial - p.discountRial;
        const revenue = await this.ledger.systemAccountId('course_revenue', tx);
        const wallet = await this.ledger.userWalletAccountId(p.userId, tx);
        await this.ledger.post(
          {
            kind: 'adjustment',
            idempotencyKey: `duplicate:${p.id}`,
            paymentId: p.id,
            description: 'خرید تکراری؛ برگشت به کیف پول',
            lines: [
              { accountId: revenue, amountRial: payable },
              { accountId: wallet, amountRial: -payable },
            ],
          },
          tx,
        );
        const [dup] = await tx
          .update(payments)
          .set({ gatewayRaw: { creditedToWallet: 'duplicate', raw: (raw ?? null) as object } })
          .where(eq(payments.id, p.id))
          .returning();
        return dup!;
      }
      const endsAt = extendAccess(current, prod!.accessDays, now);
      const source = p.gateway === 'wallet' ? 'wallet_purchase' : 'purchase';
      await tx
        .insert(productEntitlements)
        .values({ userId: p.userId, productId: p.productId!, source, paymentId: p.id, startsAt: now, endsAt })
        .onConflictDoUpdate({
          target: [productEntitlements.userId, productEntitlements.productId],
          set: { source, paymentId: p.id, endsAt, updatedAt: now },
        });
    }
    return paid!;
  }

  private async release(tx: Tx, paymentId: string, status: 'failed' | 'cancelled') {
    await tx.update(payments).set({ status }).where(eq(payments.id, paymentId));
    await tx.delete(discountRedemptions).where(eq(discountRedemptions.paymentId, paymentId));
  }
}
