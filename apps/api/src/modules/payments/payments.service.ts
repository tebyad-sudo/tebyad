import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { discountFor } from '@tebyad/shared';
import { and, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { ENV, type Env } from '../../config/env.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import {
  discountCodes,
  discountRedemptions,
  payments,
  planPrices,
  subscriptionPeriods,
  subscriptionPlans,
  users,
  utmTouches,
} from '../../db/schema/index.js';
import { SettingsService } from '../settings/settings.service.js';
import { LedgerService, type Tx } from '../wallet/ledger.service.js';
import { PaymentGateway } from './gateway.js';
import type { CheckoutDto } from './payments.schemas.js';

type Payment = typeof payments.$inferSelect;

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
 * - Prices come from the server (plan_prices), never from the client.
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

      const { plan, price } = await this.currentPlanPrice(tx, dto.planId);
      const discount = dto.discountCode ? await this.reserveDiscount(tx, userId, dto.discountCode) : null;
      const discountRial = discount ? discountFor(price.priceRial, discount) : 0n;
      const payable = price.priceRial - discountRial;
      const via = payable === 0n ? 'none' : dto.useWallet ? 'wallet' : this.gateway.name;

      const [p] = await tx
        .insert(payments)
        .values({
          userId,
          purpose: 'subscription',
          planId: plan.id,
          planPriceId: price.id,
          amountRial: price.priceRial,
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
          { userId, amountRial: payable, revenueAccount: 'subscription_revenue', kind: 'subscription_purchase', idempotencyKey: `payment:${p!.id}`, paymentId: p!.id },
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
        description: created.purpose === 'wallet_topup' ? 'شارژ کیف پول طبیاد' : 'خرید اشتراک طبیاد',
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
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT 1 FROM ${payments} WHERE ${payments.id} = ${found.id} FOR UPDATE`);
      const [p] = await tx.select().from(payments).where(eq(payments.id, found.id));
      // "cancelled" = expired while the user was still at the gateway: still verify, the money may have arrived.
      if (!p || (p.status !== 'pending' && p.status !== 'cancelled')) return;
      const result = await this.gateway.verify({ authority, amountRial: p.amountRial - p.discountRial, query });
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
        const revenue = await this.ledger.systemAccountId('subscription_revenue', tx);
        await this.ledger.post(
          {
            kind: 'subscription_purchase',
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

  /** Validates a code and locks it until the transaction ends. */
  private async reserveDiscount(tx: Tx, userId: string, code: string) {
    const rows = await tx.execute<{ id: string }>(
      sql`SELECT id FROM ${discountCodes} WHERE upper(${discountCodes.code}) = upper(${code.trim()}) FOR UPDATE`,
    );
    const id = rows.rows[0]?.id;
    const invalid = () => new ApiError(HttpStatus.BAD_REQUEST, 'DISCOUNT_INVALID', 'کد تخفیف معتبر نیست');
    if (!id) throw invalid();
    const [d] = await tx.select().from(discountCodes).where(eq(discountCodes.id, id));
    const now = new Date();
    if (!d!.isActive || (d!.validFrom && d!.validFrom > now) || (d!.validTo && d!.validTo <= now)) throw invalid();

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
    return paid!;
  }

  private async release(tx: Tx, paymentId: string, status: 'failed' | 'cancelled') {
    await tx.update(payments).set({ status }).where(eq(payments.id, paymentId));
    await tx.delete(discountRedemptions).where(eq(discountRedemptions.paymentId, paymentId));
  }
}
