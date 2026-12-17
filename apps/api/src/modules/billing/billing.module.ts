import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { and, asc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import { InjectDb, type Db } from '../../db/database.module.js';
import { planPrices, subscriptionPlans } from '../../db/schema/index.js';
import { Public } from '../auth/auth.guard.js';

/**
 * Subscription plans (DEC-055). Purchase flow (gateway adapter, idempotent
 * callback, period creation) is a follow-up task; see docs/tasks.
 */
@Injectable()
export class PlansService {
  constructor(@InjectDb() private readonly db: Db) {}

  /** Active plans with their current price. Prices are returned as strings (bigint Rial). */
  async listActive() {
    const now = new Date();
    const rows = await this.db
      .select({
        id: subscriptionPlans.id,
        code: subscriptionPlans.code,
        title: subscriptionPlans.title,
        durationDays: subscriptionPlans.durationDays,
        priceRial: planPrices.priceRial,
      })
      .from(subscriptionPlans)
      .innerJoin(
        planPrices,
        and(
          eq(planPrices.planId, subscriptionPlans.id),
          lte(planPrices.validFrom, now),
          or(isNull(planPrices.validTo), gt(planPrices.validTo, now)),
        ),
      )
      .where(eq(subscriptionPlans.isActive, true))
      .orderBy(asc(subscriptionPlans.sortOrder), sql`${planPrices.validFrom} DESC`);

    // Keep only the most recent valid price per plan.
    const seen = new Set<string>();
    return rows
      .filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
      .map((r) => ({ ...r, priceRial: r.priceRial.toString() }));
  }
}

@Controller('plans')
export class PlansController {
  constructor(private readonly plans: PlansService) {}

  @Public()
  @Get()
  list() {
    return this.plans.listActive();
  }
}

@Module({
  controllers: [PlansController],
  providers: [PlansService],
  exports: [PlansService],
})
export class BillingModule {}
