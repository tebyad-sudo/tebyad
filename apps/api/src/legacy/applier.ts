/**
 * Applies what a person bought in the previous system to their new account
 * (DEC-060). Runs inside the first-login transaction, and once at import time
 * for accounts that already exist. Idempotent: every legacy purchase is
 * applied at most once (`applied_at`), and grants use ON CONFLICT DO NOTHING.
 */
import { and, eq, inArray, isNull, isNotNull, or } from 'drizzle-orm';
import type { Db } from '../db/database.module.js';
import * as s from '../db/schema/index.js';

/** A database handle or an open transaction. */
export type Executor = Pick<Db, 'select' | 'insert' | 'update'>;

function str(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t && t !== '-' && t !== 'undefined' ? t.slice(0, 200) : null;
}

export class LegacyApplier {
  /** Returns how many legacy purchases were turned into access now. */
  async apply(tx: Executor, userId: string, mobile: string, now = new Date()): Promise<number> {
    const legacy = await tx
      .select()
      .from(s.legacyUsers)
      .where(and(eq(s.legacyUsers.mobile, mobile), or(isNull(s.legacyUsers.matchedUserId), eq(s.legacyUsers.matchedUserId, userId))));
    if (legacy.length === 0) return 0;

    await tx
      .update(s.legacyUsers)
      .set({ matchedUserId: userId, matchedAt: now })
      .where(and(eq(s.legacyUsers.mobile, mobile), isNull(s.legacyUsers.matchedUserId)));

    // Fill only the profile fields the person has not filled themselves.
    const [user] = await tx.select().from(s.users).where(eq(s.users.id, userId)).limit(1);
    if (user) {
      const src = legacy[0]!;
      const raw = (src.raw ?? {}) as Record<string, unknown>;
      const patch: Partial<typeof s.users.$inferInsert> = {};
      if (!user.firstName && src.firstName) patch.firstName = src.firstName;
      if (!user.lastName && src.lastName) patch.lastName = src.lastName;
      if (!user.university && str(raw.University)) patch.university = str(raw.University);
      if (!user.major && str(raw.Major)) patch.major = str(raw.Major);
      if (Object.keys(patch).length) await tx.update(s.users).set(patch).where(eq(s.users.id, userId));
    }

    const pending = await tx
      .select()
      .from(s.legacyPurchases)
      .where(
        and(
          inArray(
            s.legacyPurchases.legacyUserId,
            legacy.map((l) => l.id),
          ),
          isNull(s.legacyPurchases.appliedAt),
          isNotNull(s.legacyPurchases.targetEntity),
        ),
      );

    let applied = 0;
    for (const p of pending) {
      let done = false;
      switch (p.targetEntity) {
        case 'subscription_period':
          if (p.expiresAt && p.expiresAt > now) {
            const startsAt = p.purchasedAt && p.purchasedAt < p.expiresAt ? p.purchasedAt : now;
            await tx.insert(s.subscriptionPeriods).values({
              userId,
              source: 'legacy_import',
              startsAt,
              endsAt: p.expiresAt,
              note: 'اشتراک باقی‌مانده از سامانه قبلی',
            });
            done = true;
          }
          break;
        case 'flashcard_deck':
          if (p.targetId) {
            await tx.insert(s.flashcardDeckGrants).values({ userId, deckId: p.targetId, source: 'legacy_import' }).onConflictDoNothing();
            done = true;
          }
          break;
        case 'course':
          if (p.targetId) {
            await tx.insert(s.courseEnrollments).values({ userId, courseId: p.targetId, source: 'legacy_import' }).onConflictDoNothing();
            done = true;
          }
          break;
        default:
          break;
      }
      // Expired memberships and unknown targets stay as history only.
      await tx.update(s.legacyPurchases).set({ appliedAt: now }).where(eq(s.legacyPurchases.id, p.id));
      if (done) applied++;
    }
    return applied;
  }
}
