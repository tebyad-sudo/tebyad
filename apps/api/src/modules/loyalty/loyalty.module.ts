import { Controller, Get, Injectable, Module, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { LOYALTY_TIERS, type LoyaltyTier } from '@tebyad/shared';
import { clientIp } from '../../common/request-info.js';
import { buildXlsx, XLSX_MIME } from '../../common/xlsx.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { AuditService } from '../audit/audit.service.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';

/**
 * Customer loyalty tiers (reference spec §8.1, owner decision DEC-079). Panel only,
 * never shown to the user. Visible to the marketing manager (ads_admin) and
 * super_admin, who may export mobiles for SMS campaigns; every export is audited.
 *
 *   super_loyal  ≥ 365 paid subscription days AND active in each of the last 12 months
 *   loyal        ≥ 2 paid products, OR ≥ 180 paid subscription days and ≥ 1 paid product
 *   normal       ≥ 1 paid product OR ≥ 28 paid subscription days
 *   disloyal     never paid (trial and admin grants do not count)
 *
 * "Paid" = purchase, wallet purchase or a legacy purchase, not revoked.
 */
const PAID = sql.raw(`('purchase', 'wallet_purchase', 'legacy_import')`);

export const TIER_LABEL: Record<LoyaltyTier, string> = {
  super_loyal: 'فوق وفادار',
  loyal: 'وفادار',
  normal: 'عادی',
  disloyal: 'بی‌وفا',
};

const listSchema = z.object({
  tier: z.enum(LOYALTY_TIERS).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
const exportSchema = z.object({ tier: z.enum(LOYALTY_TIERS).optional() });

export interface LoyaltyRow {
  userId: string;
  mobile: string;
  name: string;
  tier: LoyaltyTier;
  paidSubscriptionDays: number;
  paidProducts: number;
  activeMonths12: number;
  joinedAt: string;
}

/** Hard cap on one export, so a mistaken click cannot dump the whole table at once. */
export const LOYALTY_EXPORT_MAX = 50_000;

@Injectable()
export class LoyaltyService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  /** One row per active user with its tier; filtered and paged by the caller. */
  private tiered(tier: LoyaltyTier | undefined, limit: number, offset: number, userId?: string) {
    return sql`
      WITH sub AS (
        SELECT user_id, SUM(EXTRACT(EPOCH FROM (LEAST(ends_at, now()) - starts_at)) / 86400)::int AS days
        FROM subscription_periods WHERE source IN ${PAID} AND revoked_at IS NULL AND starts_at < now()
        GROUP BY user_id
      ), prod AS (
        SELECT user_id, COUNT(DISTINCT product_id)::int AS n
        FROM product_entitlements WHERE source IN ${PAID} GROUP BY user_id
      ), act AS (
        SELECT user_id, COUNT(*)::int AS n FROM user_active_months
        WHERE month > (date_trunc('month', now() AT TIME ZONE 'Asia/Tehran') - interval '12 months')::date
        GROUP BY user_id
      ), t AS (
        SELECT u.id, u.mobile, trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')) AS name, u.created_at,
          coalesce(sub.days, 0) AS sub_days, coalesce(prod.n, 0) AS products, coalesce(act.n, 0) AS active_months,
          CASE
            WHEN coalesce(sub.days, 0) >= 365 AND coalesce(act.n, 0) >= 12 THEN 'super_loyal'
            WHEN coalesce(prod.n, 0) >= 2 OR (coalesce(sub.days, 0) >= 180 AND coalesce(prod.n, 0) >= 1) THEN 'loyal'
            WHEN coalesce(prod.n, 0) >= 1 OR coalesce(sub.days, 0) >= 28 THEN 'normal'
            ELSE 'disloyal'
          END AS tier
        FROM users u
        LEFT JOIN sub ON sub.user_id = u.id
        LEFT JOIN prod ON prod.user_id = u.id
        LEFT JOIN act ON act.user_id = u.id
        WHERE u.status = 'active' ${userId ? sql`AND u.id = ${userId}` : sql``}
      )
      SELECT * FROM t ${tier ? sql`WHERE tier = ${tier}` : sql``}
      ORDER BY sub_days DESC, products DESC, created_at
      LIMIT ${limit} OFFSET ${offset}`;
  }

  private toRow(r: Record<string, unknown>): LoyaltyRow {
    return {
      userId: String(r.id),
      mobile: String(r.mobile),
      name: typeof r.name === 'string' ? r.name : '',
      tier: r.tier as LoyaltyTier,
      paidSubscriptionDays: Number(r.sub_days),
      paidProducts: Number(r.products),
      activeMonths12: Number(r.active_months),
      joinedAt: new Date(r.created_at as string).toISOString(),
    };
  }

  /** One user's tier (admin user page, tests); null when the user is not active. */
  async forUser(userId: string): Promise<LoyaltyRow | null> {
    const res = await this.db.execute(this.tiered(undefined, 1, 0, userId));
    const r = res.rows[0] as Record<string, unknown> | undefined;
    return r ? this.toRow(r) : null;
  }

  async summary(): Promise<Record<LoyaltyTier, number>> {
    const res = await this.db.execute(sql`SELECT tier, COUNT(*)::int AS n FROM (${this.tiered(undefined, 10_000_000, 0)}) x GROUP BY tier`);
    const out = Object.fromEntries(LOYALTY_TIERS.map((t) => [t, 0])) as Record<LoyaltyTier, number>;
    for (const r of res.rows as { tier: LoyaltyTier; n: number }[]) out[r.tier] = Number(r.n);
    return out;
  }

  async list(q: z.infer<typeof listSchema>) {
    const res = await this.db.execute(this.tiered(q.tier, q.pageSize, (q.page - 1) * q.pageSize));
    return { page: q.page, pageSize: q.pageSize, items: (res.rows as Record<string, unknown>[]).map((r) => this.toRow(r)) };
  }

  /** Spreadsheet of the tier (or everyone) with mobiles, for an SMS campaign. Audited. */
  async exportXlsx(actorUserId: string, tier: LoyaltyTier | undefined, ip: string | null): Promise<{ file: Buffer; count: number }> {
    const res = await this.db.execute(this.tiered(tier, LOYALTY_EXPORT_MAX, 0));
    const rows = (res.rows as Record<string, unknown>[]).map((r) => this.toRow(r));
    await this.audit.log({ actorUserId, action: 'loyalty.export', entityType: 'loyalty', entityId: null, after: { tier: tier ?? 'all', count: rows.length }, ip });
    const file = buildXlsx(
      [
        ['موبایل', 'نام', 'سطح', 'روزهای اشتراک پولی', 'تعداد محصول خریداری‌شده', 'ماه‌های فعال در ۱۲ ماه اخیر', 'تاریخ عضویت'],
        ...rows.map((r) => [r.mobile, r.name, TIER_LABEL[r.tier], r.paidSubscriptionDays, r.paidProducts, r.activeMonths12, r.joinedAt.slice(0, 10)]),
      ],
      { sheetName: 'Loyalty' },
    );
    return { file, count: rows.length };
  }
}

@Controller('admin/loyalty')
@Roles('ads_admin')
export class LoyaltyController {
  constructor(private readonly svc: LoyaltyService) {}

  @Get('summary')
  summary() {
    return this.svc.summary();
  }

  @Get('users')
  list(@Query({ schema: listSchema }) q: z.infer<typeof listSchema>) {
    return this.svc.list(q);
  }

  @Get('export.xlsx')
  async export(@CurrentAuth() auth: AuthContext, @Query({ schema: exportSchema }) q: z.infer<typeof exportSchema>, @Req() req: Request, @Res() res: Response) {
    const { file } = await this.svc.exportXlsx(auth.userId, q.tier, clientIp(req));
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="tebyad-loyalty-${q.tier ?? 'all'}.xlsx"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file);
  }
}

@Module({ controllers: [LoyaltyController], providers: [LoyaltyService], exports: [LoyaltyService] })
export class LoyaltyModule {}
