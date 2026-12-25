import { HttpStatus, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { sanitizePlain } from '../../common/sanitize.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { discountCodes, discountRedemptions, payments, planPrices, subscriptionPeriods, subscriptionPlans, users } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { lockUserAccess, nextPeriodStart } from '../billing/access-lock.js';
import type { DiscountInput } from './payments.schemas.js';

type Actor = { userId: string; ip: string | null };
const str = (v: bigint | null) => (v === null ? null : v.toString());

/** Finance admin: plans, prices, discount codes, payments, manual grants. Every change is audited. */
@Injectable()
export class AdminBillingService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  private who(a: Actor) {
    return { actorUserId: a.userId, ip: a.ip };
  }

  async listPlans() {
    const rows = await this.db.execute<{ id: string; code: string; title: string; duration_days: number; is_active: boolean; sort_order: number; price_rial: string | null }>(sql`
      SELECT p.id, p.code, p.title, p.duration_days, p.is_active, p.sort_order,
             (SELECT pp.price_rial::text FROM plan_prices pp
               WHERE pp.plan_id = p.id AND pp.valid_from <= now() AND (pp.valid_to IS NULL OR pp.valid_to > now())
               ORDER BY pp.valid_from DESC LIMIT 1) AS price_rial
      FROM subscription_plans p ORDER BY p.sort_order, p.created_at`);
    return rows.rows.map((r) => ({
      id: r.id,
      code: r.code,
      title: r.title,
      durationDays: r.duration_days,
      isActive: r.is_active,
      sortOrder: r.sort_order,
      priceRial: r.price_rial,
    }));
  }

  async createPlan(input: { code: string; title: string; durationDays: number; priceRial: string; sortOrder: number; isActive: boolean }, actor: Actor) {
    return this.db.transaction(async (tx) => {
      const [plan] = await tx
        .insert(subscriptionPlans)
        .values({ code: input.code, title: sanitizePlain(input.title), durationDays: input.durationDays, sortOrder: input.sortOrder, isActive: input.isActive })
        .onConflictDoNothing()
        .returning();
      if (!plan) throw new ApiError(HttpStatus.CONFLICT, 'PLAN_CODE_EXISTS', 'پلنی با این کد وجود دارد');
      await tx.insert(planPrices).values({ planId: plan.id, priceRial: BigInt(input.priceRial), createdBy: actor.userId });
      await this.audit.log({ ...this.who(actor), action: 'plan.create', entityType: 'subscription_plan', entityId: plan.id, after: { ...plan, priceRial: input.priceRial } }, tx);
      return { ...plan, priceRial: input.priceRial };
    });
  }

  async updatePlan(id: string, input: { title: string; durationDays: number; sortOrder: number; isActive: boolean }, actor: Actor) {
    const [before] = await this.db.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, id));
    if (!before) throw new ApiError(HttpStatus.NOT_FOUND, 'PLAN_NOT_FOUND', 'پلن پیدا نشد');
    const [after] = await this.db
      .update(subscriptionPlans)
      .set({ ...input, title: sanitizePlain(input.title) })
      .where(eq(subscriptionPlans.id, id))
      .returning();
    await this.audit.log({ ...this.who(actor), action: 'plan.update', entityType: 'subscription_plan', entityId: id, before, after });
    return after!;
  }

  /** New price row; the previous open price is closed now (price history is never edited). */
  async setPrice(planId: string, priceRial: string, actor: Actor) {
    return this.db.transaction(async (tx) => {
      const [plan] = await tx.select({ id: subscriptionPlans.id }).from(subscriptionPlans).where(eq(subscriptionPlans.id, planId));
      if (!plan) throw new ApiError(HttpStatus.NOT_FOUND, 'PLAN_NOT_FOUND', 'پلن پیدا نشد');
      const now = new Date();
      const closed = await tx
        .update(planPrices)
        .set({ validTo: now })
        .where(and(eq(planPrices.planId, planId), isNull(planPrices.validTo)))
        .returning({ id: planPrices.id, priceRial: planPrices.priceRial });
      const [row] = await tx.insert(planPrices).values({ planId, priceRial: BigInt(priceRial), validFrom: now, createdBy: actor.userId }).returning();
      await this.audit.log(
        { ...this.who(actor), action: 'plan.price', entityType: 'subscription_plan', entityId: planId, before: closed, after: { priceRial } },
        tx,
      );
      return { id: row!.id, planId, priceRial, validFrom: row!.validFrom };
    });
  }

  async listDiscounts() {
    const rows = await this.db
      .select({
        code: discountCodes,
        used: sql<number>`(SELECT count(*)::int FROM ${discountRedemptions} r JOIN ${payments} p ON p.id = r.payment_id
                          WHERE r.discount_code_id = "discount_codes"."id" AND p.status = 'paid')`,
      })
      .from(discountCodes)
      .where(eq(discountCodes.origin, 'admin'))
      .orderBy(desc(discountCodes.createdAt));
    return rows.map((r) => ({ ...r.code, amountOffRial: str(r.code.amountOffRial), used: r.used }));
  }

  /** Renewal funnel results (PAY-02): personal codes issued and redeemed, last `days` days. Counts only. */
  async renewalFunnelStats(days: number) {
    const rows = await this.db.execute<{ origin: string; issued: number; redeemed: number }>(sql`
      SELECT d.origin, count(*)::int AS issued,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM ${discountRedemptions} r JOIN ${payments} p ON p.id = r.payment_id
                                       WHERE r.discount_code_id = d.id AND p.status = 'paid'))::int AS redeemed
      FROM ${discountCodes} d
      WHERE d.origin IN ('renewal', 'winback') AND d.created_at > now() - make_interval(days => ${days})
      GROUP BY d.origin`);
    const of = (o: string) => rows.rows.find((r) => r.origin === o) ?? { issued: 0, redeemed: 0 };
    return { days, renewal: { issued: of('renewal').issued, redeemed: of('renewal').redeemed }, winback: { issued: of('winback').issued, redeemed: of('winback').redeemed } };
  }

  private discountValues(input: DiscountInput) {
    return {
      code: input.code,
      percentOff: input.percentOff,
      amountOffRial: input.amountOffRial === null ? null : BigInt(input.amountOffRial),
      maxUses: input.maxUses,
      maxUsesPerUser: input.maxUsesPerUser,
      validFrom: input.validFrom ? new Date(input.validFrom) : null,
      validTo: input.validTo ? new Date(input.validTo) : null,
      isActive: input.isActive,
      scope: input.scope,
      productId: input.productId,
    };
  }

  async createDiscount(input: DiscountInput, actor: Actor) {
    const [row] = await this.db
      .insert(discountCodes)
      .values({ ...this.discountValues(input), createdBy: actor.userId })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new ApiError(HttpStatus.CONFLICT, 'DISCOUNT_CODE_EXISTS', 'این کد تخفیف قبلاً ساخته شده است');
    await this.audit.log({ ...this.who(actor), action: 'discount.create', entityType: 'discount_code', entityId: row.id, after: row });
    return { ...row, amountOffRial: str(row.amountOffRial) };
  }

  async updateDiscount(id: string, input: DiscountInput, actor: Actor) {
    const [before] = await this.db.select().from(discountCodes).where(eq(discountCodes.id, id));
    if (!before) throw new ApiError(HttpStatus.NOT_FOUND, 'DISCOUNT_NOT_FOUND', 'کد تخفیف پیدا نشد');
    const [after] = await this.db.update(discountCodes).set(this.discountValues(input)).where(eq(discountCodes.id, id)).returning();
    await this.audit.log({ ...this.who(actor), action: 'discount.update', entityType: 'discount_code', entityId: id, before, after });
    return { ...after!, amountOffRial: str(after!.amountOffRial) };
  }

  async listPayments(q: { status?: 'pending' | 'paid' | 'failed' | 'cancelled'; userId?: string; page: number; pageSize: number }) {
    const where = and(q.status ? eq(payments.status, q.status) : undefined, q.userId ? eq(payments.userId, q.userId) : undefined);
    const rows = await this.db
      .select({ p: payments, mobile: users.mobile })
      .from(payments)
      .innerJoin(users, eq(users.id, payments.userId))
      .where(where)
      .orderBy(desc(payments.createdAt))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize);
    return rows.map(({ p, mobile }) => ({
      id: p.id,
      userId: p.userId,
      mobile,
      purpose: p.purpose,
      status: p.status,
      gateway: p.gateway,
      amountRial: p.amountRial.toString(),
      discountRial: p.discountRial.toString(),
      refId: p.gatewayRefId,
      createdAt: p.createdAt,
      paidAt: p.paidAt,
    }));
  }

  /**
   * Manual access grant (support case, compensation). Added after the user's current access
   * ends, so an active subscriber really gains the days. Audited, with a required note.
   */
  async grant(userId: string, days: number, note: string, actor: Actor) {
    const [u] = await this.db.select({ id: users.id }).from(users).where(eq(users.id, userId));
    if (!u) throw new ApiError(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'کاربر پیدا نشد');
    return this.db.transaction(async (tx) => {
      await lockUserAccess(tx, userId);
      const startsAt = await nextPeriodStart(tx, userId, new Date());
      const [row] = await tx
        .insert(subscriptionPeriods)
        .values({ userId, source: 'admin_grant', startsAt, endsAt: new Date(startsAt.getTime() + days * 86_400_000), note: sanitizePlain(note) })
        .returning();
      await this.audit.log({ ...this.who(actor), action: 'access.grant', entityType: 'user', entityId: userId, after: row }, tx);
      return row!;
    });
  }
}
