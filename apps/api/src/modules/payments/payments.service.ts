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
import { lockUserAccess, nextPeriodStart } from '../billing/access-lock.js';
import { effectivePriceRial, extendAccess } from '../catalog/pricing.js';
import { SettingsService } from '../settings/settings.service.js';
import { LedgerService, type Tx } from '../wallet/ledger.service.js';
import { type GatewayAnswer, PaymentGateway } from './gateway.js';
import type { CheckoutDto } from './payments.schemas.js';

type Payment = typeof payments.$inferSelect;

/** How long the recovery job keeps retrying activation before crediting the wallet (DEC-081). */
export const RECOVERY_WINDOW_MS = 60 * 60 * 1000;
/** A payment without a callback is asked about after this; most users are back from the gateway by then. */
const INQUIRE_AFTER_MS = 5 * 60 * 1000;
/** After this many inquiries in a row without a reply the gateway is taken as down for this run. */
const GATEWAY_DOWN_AFTER = 3;
/** While the gateway gives no clear answer a payment is kept open this long, then finance is told. */
const UNANSWERED_MAX_MS = 24 * 60 * 60 * 1000;
/** Statuses a confirmed payment may still be settled from. */
const SETTLEABLE = ['pending', 'cancelled', 'failed'] as const;

/** Ledger accounts per purchase type. course_revenue holds every single-product sale (ADR-0015). */
/** Why a confirmed payment was credited to the wallet by applyPaid(); shown to finance. */
const CREDIT_REASONS: Record<string, string | undefined> = {
  duplicate: 'خرید تکراری محصولی که قبلاً داشت',
  discount_already_used: 'پرداخت با کد تخفیفی که پیش‌تر استفاده شده بود',
};

function isUniqueViolation(e: unknown, constraint: string): boolean {
  const pg = ((e as { cause?: unknown }).cause ?? e) as { code?: string; constraint?: string };
  return pg.code === '23505' && pg.constraint === constraint;
}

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
 * - The gateway is asked outside any DB transaction; its answer is then applied under
 *   a row lock and only once. Its server-side answer is the only proof of payment.
 * - A payment is failed only on a clear "no money" answer. Timeouts and temporary errors
 *   leave it pending; the expiry job asks again (also when the browser never came back).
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

    const create = () => this.db.transaction(async (tx) => {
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
    let created: Payment;
    try {
      created = await create();
    } catch (e) {
      // The same request sent twice at the same moment: the other one won, answer with its payment.
      const [twin] = isUniqueViolation(e, 'payments_idempotency_uq') ? await this.db.select().from(payments).where(eq(payments.idempotencyKey, idempotencyKey)) : [];
      if (!twin) throw e;
      return this.toResult(twin);
    }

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
      // the expiry job (or the user's next refresh) asks again.
      this.log.warn(`callback verify failed for payment ${found.id}: ${String(e)}`);
    }
    return found.id;
  }

  /**
   * Asks the gateway (outside any transaction: it can take seconds) and applies the answer.
   * `query` = the browser came back with it; null = we ask on our own.
   */
  private async settle(paymentId: string, authority: string, query: Record<string, string> | null): Promise<GatewayAnswer | null> {
    const [p] = await this.db.select().from(payments).where(eq(payments.id, paymentId));
    // "cancelled" = expired while the user was still at the gateway: still ask, the money may have arrived.
    if (!p || (p.status !== 'pending' && p.status !== 'cancelled')) return null;
    const amountRial = p.amountRial - p.discountRial;
    const answer = query ? await this.gateway.verify({ authority, amountRial, query }) : await this.gateway.inquire({ authority, amountRial });
    if (!answer.ok) {
      // Without a callback "not paid" may only mean "not paid yet"; expiry decides about those.
      if (query && answer.final) await this.markFailed(paymentId, answer);
      return answer;
    }
    try {
      await this.applyPaid(paymentId, answer);
    } catch (e) {
      // Money taken at the gateway but our side failed: tell finance, support and the super
      // admin now (reference spec §8). The payment stays pending with verified_at set, so the
      // recovery job retries it and, if it still fails, credits the user's wallet (DEC-081).
      this.log.error(`payment ${paymentId} verified at gateway but activation failed: ${(e as Error).message}`);
      await this.markVerified(this.db, paymentId, answer.refId);
      await this.notifications
        .alertStaff(['finance_admin', 'support_agent', 'super_admin'], 'payment_activation_failed', { key: `payment:${paymentId}`, paymentId })
        .catch((err: unknown) => this.log.error(`staff alert failed: ${String(err)}`));
      throw e;
    }
    await this.noticeCredited(paymentId);
    return answer;
  }

  private async markVerified(db: Db | Tx, paymentId: string, refId: string) {
    await db
      .update(payments)
      .set({ verifiedAt: sql`coalesce(${payments.verifiedAt}, now())`, gatewayRefId: sql`coalesce(${payments.gatewayRefId}, ${refId})` })
      .where(eq(payments.id, paymentId));
  }

  private async markFailed(paymentId: string, answer: { reason: string; raw: unknown }) {
    await this.db.transaction(async (tx) => {
      // Not when a parallel request already settled it, or the money was confirmed earlier.
      const failed = await tx
        .update(payments)
        .set({ status: 'failed', gatewayRaw: { reason: answer.reason, raw: answer.raw } })
        .where(and(eq(payments.id, paymentId), inArray(payments.status, ['pending', 'cancelled']), isNull(payments.verifiedAt)))
        .returning({ id: payments.id });
      if (failed.length > 0) await tx.delete(discountRedemptions).where(eq(discountRedemptions.paymentId, paymentId));
    });
  }

  /** The money went to the wallet instead of the purchase (see CREDIT_REASONS): tell the user and finance. */
  private async noticeCredited(paymentId: string) {
    const [p] = await this.db.select().from(payments).where(eq(payments.id, paymentId));
    const raw = (p?.gatewayRaw ?? {}) as Record<string, unknown>;
    const reason = CREDIT_REASONS[String(raw['creditedToWallet'])];
    if (p && reason) await this.walletCreditNotices(p, reason);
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
      .where(and(inArray(payments.status, [...SETTLEABLE]), isNotNull(payments.verifiedAt), isNotNull(payments.gatewayAuthority)))
      .limit(200);
    let activated = 0;
    let credited = 0;
    for (const p of rows) {
      try {
        await this.applyPaid(p.id, { refId: p.gatewayRefId ?? `recovered:${p.id}`, raw: { recovered: true } });
        const [after] = await this.db.select({ status: payments.status }).from(payments).where(eq(payments.id, p.id));
        if (after?.status === 'paid') {
          activated++;
          await this.noticeCredited(p.id);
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
  private async creditToWallet(paymentId: string, reason: string, outer?: Tx): Promise<boolean> {
    const run = async (tx: Tx) => {
      await tx.execute(sql`SELECT 1 FROM ${payments} WHERE ${payments.id} = ${paymentId} FOR UPDATE`);
      const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId));
      if (!p || p.status === 'paid') return false;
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
    };
    return outer ? run(outer) : this.db.transaction(run);
  }

  /**
   * Books money the gateway confirmed and grants the purchase, once. Called with a fresh
   * gateway answer, or by the recovery job for a payment confirmed earlier (which is not
   * asked again: a second answer must never turn money we hold into a failed payment).
   */
  private async applyPaid(paymentId: string, result: { refId: string; raw: unknown }) {
    await this.db.transaction(async (tx) => {
      // Same lock order as checkout (discount code, then payment), so the two cannot deadlock.
      await tx.execute(sql`SELECT 1 FROM ${discountCodes} WHERE ${discountCodes.id} = (SELECT discount_code_id FROM ${payments} WHERE ${payments.id} = ${paymentId}) FOR UPDATE`);
      await tx.execute(sql`SELECT 1 FROM ${payments} WHERE ${payments.id} = ${paymentId} FOR UPDATE`);
      const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId));
      if (!p || p.status === 'paid') return;
      if (p.status !== 'pending' && p.discountCodeId) {
        // The use was released (expiry, or the user started again with the same code). When
        // the user's allowed uses are spent meanwhile, this old checkout must not give the
        // discount once more: the money goes to the wallet.
        if (await this.discountSpent(tx, p.discountCodeId, p.userId)) {
          await this.markVerified(tx, p.id, result.refId);
          await this.creditToWallet(p.id, 'discount_already_used', tx);
          return;
        }
        // Take the use again (may exceed max_uses by one, listed in the reconcile report).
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

  /**
   * Every 5 minutes. Asks the gateway about each open payment (the browser may never have come
   * back, or an earlier answer timed out), so a paid one is activated without the user.
   * Then unpaid payments older than the TTL are cancelled and their discount uses freed.
   * A payment the gateway gives no clear answer about stays open for up to a day.
   */
  async expirePending(now = new Date()): Promise<number> {
    const open = await this.db
      .select()
      .from(payments)
      .where(and(eq(payments.status, 'pending'), isNull(payments.verifiedAt), lte(payments.createdAt, new Date(now.getTime() - INQUIRE_AFTER_MS))))
      .orderBy(payments.createdAt)
      .limit(500);
    const cutoff = now.getTime() - this.env.PAYMENT_PENDING_TTL_MINUTES * 60_000;
    let expired = 0;
    let noReply = 0;
    for (const p of open) {
      const age = now.getTime() - p.createdAt.getTime();
      let unanswered = false;
      if (p.gatewayAuthority && p.gateway === this.gateway.name) {
        try {
          if (noReply >= GATEWAY_DOWN_AFTER) throw new Error('gateway is not answering');
          const answer = await this.settle(p.id, p.gatewayAuthority, null);
          noReply = 0;
          if (!answer || answer.ok) continue;
          unanswered = !answer.final;
        } catch (e) {
          this.log.warn(`inquiry failed for payment ${p.id}: ${(e as Error).message}`);
          unanswered = true;
          noReply++;
        }
      }
      if (p.createdAt.getTime() > cutoff || (unanswered && age < UNANSWERED_MAX_MS)) continue;
      if (!(await this.cancelPending(p.id))) continue;
      expired++;
      if (unanswered) {
        await this.notifications
          .alertStaff(['finance_admin', 'super_admin'], 'payment_unanswered', { key: `unanswered:${p.id}`, paymentId: p.id })
          .catch((err: unknown) => this.log.error(`staff alert failed: ${String(err)}`));
      }
    }
    return expired;
  }

  private cancelPending(paymentId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .update(payments)
        .set({ status: 'cancelled' })
        .where(and(eq(payments.id, paymentId), eq(payments.status, 'pending'), isNull(payments.verifiedAt)))
        .returning({ id: payments.id });
      if (rows.length > 0) await tx.delete(discountRedemptions).where(eq(discountRedemptions.paymentId, paymentId));
      return rows.length > 0;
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

    // The user's own unfinished checkouts with this code do not block a new try. If one of
    // them is paid after all, applyPaid() decides (see discountSpent).
    const abandoned = await tx
      .update(payments)
      .set({ status: 'cancelled' })
      .where(and(eq(payments.userId, userId), eq(payments.discountCodeId, id), eq(payments.status, 'pending'), isNull(payments.verifiedAt)))
      .returning({ id: payments.id });
    if (abandoned.length > 0) await tx.delete(discountRedemptions).where(inArray(discountRedemptions.paymentId, abandoned.map((a) => a.id)));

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

  /** The user already paid with this code as often as allowed. The caller holds the lock on the code. */
  private async discountSpent(tx: Tx, discountCodeId: string, userId: string): Promise<boolean> {
    const [d] = await tx.select({ max: discountCodes.maxUsesPerUser }).from(discountCodes).where(eq(discountCodes.id, discountCodeId));
    const [used] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(discountRedemptions)
      .innerJoin(payments, eq(payments.id, discountRedemptions.paymentId))
      .where(and(eq(discountRedemptions.discountCodeId, discountCodeId), eq(discountRedemptions.userId, userId), eq(payments.status, 'paid')));
    return used!.n >= d!.max;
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
    if (p.purpose !== 'wallet_topup') await lockUserAccess(tx, p.userId);
    if (p.purpose === 'subscription') {
      const [plan] = await tx.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, p.planId!));
      const now = new Date();
      const startsAt = await nextPeriodStart(tx, p.userId, now);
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
