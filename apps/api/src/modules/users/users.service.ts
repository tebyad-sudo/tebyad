import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { legacyUsers, subscriptionPeriods, userRoles, users } from '../../db/schema/index.js';
import { LegacyApplier } from '../../legacy/applier.js';
import { SettingsService } from '../settings/settings.service.js';
import { LedgerService } from '../wallet/ledger.service.js';
import type { UpdateProfileDto } from './users.schemas.js';

export type UserRow = typeof users.$inferSelect;

@Injectable()
export class UsersService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly ledger: LedgerService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * First successful OTP for a mobile creates the account:
   * - a full-access trial period of `trialDays` from the admin settings (DEC-010);
   *   none for people from the previous system (DEC-069)
   * - the previous system's record with the same mobile is linked and what it
   *   bought (remaining membership, decks, video courses) is applied (DEC-060,
   *   docs/engineering/legacy-import.md).
   */
  async findOrCreateByMobile(mobile: string): Promise<{ user: UserRow; isNew: boolean }> {
    const [existing] = await this.db.select().from(users).where(eq(users.mobile, mobile)).limit(1);
    if (existing) return { user: existing, isNew: false };

    return this.db.transaction(async (tx) => {
      const [created] = await tx.insert(users).values({ mobile }).onConflictDoNothing({ target: users.mobile }).returning();
      if (!created) {
        // Lost a race with a parallel first login of the same mobile.
        const [row] = await tx.select().from(users).where(eq(users.mobile, mobile)).limit(1);
        return { user: row!, isNew: false };
      }
      const settings = await this.settings.get();
      const [legacy] = await tx.select({ id: legacyUsers.id }).from(legacyUsers).where(eq(legacyUsers.mobile, mobile)).limit(1);
      // DEC-069: people from the previous system get the app tour, not a trial (unless the owner turns it on).
      const trialDays = legacy && !settings.legacyUsersGetTrial ? 0 : settings.trialDays;
      if (trialDays > 0) {
        const now = new Date();
        await tx.insert(subscriptionPeriods).values({
          userId: created.id,
          source: 'trial',
          startsAt: now,
          endsAt: new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000),
        });
      }
      // Carry over what this mobile bought in the previous system (DEC-060).
      await new LegacyApplier().apply(tx, created.id, mobile);
      return { user: created, isNew: true };
    });
  }

  async getProfile(userId: string) {
    const [u] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!u) throw new ApiError(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'کاربر پیدا نشد');
    const access = await this.currentAccess(userId);
    const roles = await this.db.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, userId));
    return {
      id: u.id,
      mobile: u.mobile,
      firstName: u.firstName,
      lastName: u.lastName,
      academicLevel: u.academicLevel,
      university: u.university,
      profileCompleted: u.profileCompletedAt !== null,
      /** false = show the first-run app tour (DEC-069). */
      onboardingCompleted: u.onboardedAt !== null,
      access,
      /** Admin roles, so the web app can show the admin panel sections. Every admin API still checks roles itself. */
      roles: roles.map((r) => r.role),
    };
  }

  /**
   * Access now, with the end of the continuous run of periods (a paid period
   * bought during the trial starts when the trial ends, so access is unbroken).
   *
   * PAY-02: when the last period ended less than
   * `expiryGraceHours` ago while the user was in the app (a session seen in the
   * 30 minutes before the end), access stays open until end + grace, flagged
   * `grace: true` so the app can tell the user. It follows from the period
   * (in_use_at_end, set by SessionService) and cannot be granted twice.
   */
  async currentAccess(userId: string) {
    const now = new Date();
    const periods = await this.db
      .select({ source: subscriptionPeriods.source, startsAt: subscriptionPeriods.startsAt, endsAt: subscriptionPeriods.endsAt })
      .from(subscriptionPeriods)
      .where(and(eq(subscriptionPeriods.userId, userId), isNull(subscriptionPeriods.revokedAt), gt(subscriptionPeriods.endsAt, now)))
      .orderBy(asc(subscriptionPeriods.startsAt))
      .limit(200);
    const current = periods.filter((p) => p.startsAt <= now).sort((a, b) => b.endsAt.getTime() - a.endsAt.getTime())[0];
    if (!current) return this.graceAccess(userId, now);
    let endsAt = current.endsAt;
    for (const p of periods) if (p.startsAt <= endsAt && p.endsAt > endsAt) endsAt = p.endsAt;
    return { active: true as const, source: current.source, endsAt, grace: false };
  }

  private async graceAccess(userId: string, now: Date) {
    const none = { active: false as const, source: null, endsAt: null, grace: false };
    const hours = (await this.settings.get()).expiryGraceHours;
    if (hours <= 0) return none;
    const graceMs = hours * 3_600_000;
    const rows = await this.db.execute<{ source: (typeof subscriptionPeriods.$inferSelect)['source']; ends_at: Date }>(sql`
      SELECT p.source, p.ends_at FROM subscription_periods p
      WHERE p.user_id = ${userId} AND p.revoked_at IS NULL
        AND p.ends_at <= ${now} AND p.ends_at > ${new Date(now.getTime() - graceMs)}
        AND (p.in_use_at_end OR EXISTS (
          -- not overwritten yet: the last touch was just before the end
          SELECT 1 FROM sessions s WHERE s.user_id = p.user_id AND s.last_seen_at BETWEEN p.ends_at - interval '30 minutes' AND p.ends_at))
      ORDER BY p.ends_at DESC LIMIT 1`);
    const last = rows.rows[0];
    if (!last) return none;
    return { active: true as const, source: last.source, endsAt: new Date(new Date(last.ends_at).getTime() + graceMs), grace: true };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const [before] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!before) throw new ApiError(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'کاربر پیدا نشد');
    const merged = { ...before, ...dto };
    const complete = Boolean(merged.firstName && merged.lastName && merged.academicLevel);
    await this.db
      .update(users)
      .set({ ...dto, profileCompletedAt: complete ? (before.profileCompletedAt ?? new Date()) : null })
      .where(eq(users.id, userId));
    // Profile-completion gift (DEC-052). Once per user: the ledger key makes it idempotent,
    // so clearing and re-completing the profile never pays twice. Amount is open (Q): 0 = off.
    const gift = (await this.settings.get()).profileGiftRial;
    if (complete && !before.profileCompletedAt && gift > 0n) {
      const amount = gift;
      await this.db.transaction(async (tx) => {
        const expense = await this.ledger.systemAccountId('promotion_expense', tx);
        const wallet = await this.ledger.userWalletAccountId(userId, tx);
        await this.ledger.post(
          {
            kind: 'profile_gift',
            idempotencyKey: `profile_gift:${userId}`,
            description: 'هدیه تکمیل پروفایل',
            lines: [
              { accountId: expense, amountRial: amount },
              { accountId: wallet, amountRial: -amount },
            ],
          },
          tx,
        );
      });
    }
    return this.getProfile(userId);
  }

  /** The user finished or skipped the app tour. Idempotent: keeps the first time. */
  async completeOnboarding(userId: string) {
    await this.db.update(users).set({ onboardedAt: sql`coalesce(${users.onboardedAt}, now())` }).where(eq(users.id, userId));
    return { onboardingCompleted: true };
  }
}
