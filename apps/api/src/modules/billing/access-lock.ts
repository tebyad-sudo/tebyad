import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { subscriptionPeriods } from '../../db/schema/index.js';
import type { Tx } from '../wallet/ledger.service.js';

/**
 * Serialises everything that computes a user's next access period or product access from
 * the current one (purchases, admin grants), so two at the same time stack instead of
 * overlapping. Held until the transaction ends. An advisory lock, not a row lock on
 * `users`: inserts with a user_id already hold a shared lock on that row, so upgrading
 * it in two transactions would deadlock.
 */
export async function lockUserAccess(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`access:${userId}`}, 0))`);
}

/** Where a new period begins: when the current access ends, or now. Call after lockUserAccess(). */
export async function nextPeriodStart(tx: Tx, userId: string, now: Date): Promise<Date> {
  const [last] = await tx
    .select({ endsAt: subscriptionPeriods.endsAt })
    .from(subscriptionPeriods)
    .where(and(eq(subscriptionPeriods.userId, userId), isNull(subscriptionPeriods.revokedAt), gt(subscriptionPeriods.endsAt, now)))
    .orderBy(desc(subscriptionPeriods.endsAt))
    .limit(1);
  return last?.endsAt ?? now;
}
