import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env.js';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { legacyUsers, subscriptionPeriods, userRoles, users } from '../../db/schema/index.js';
import { LedgerService } from '../wallet/ledger.service.js';
import type { UpdateProfileDto } from './users.schemas.js';

export type UserRow = typeof users.$inferSelect;

@Injectable()
export class UsersService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly ledger: LedgerService,
  ) {}

  /**
   * First successful OTP for a mobile creates the account:
   * - a full-access trial period of TRIAL_DAYS (DEC-010)
   * - a link to the previous system's record with the same mobile (DEC-060).
   *   Applying the legacy purchases is a separate, owner-approved step
   *   (docs/engineering/legacy-import.md).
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
      if (this.env.TRIAL_DAYS > 0) {
        const now = new Date();
        await tx.insert(subscriptionPeriods).values({
          userId: created.id,
          source: 'trial',
          startsAt: now,
          endsAt: new Date(now.getTime() + this.env.TRIAL_DAYS * 24 * 60 * 60 * 1000),
        });
      }
      await tx
        .update(legacyUsers)
        .set({ matchedUserId: created.id, matchedAt: new Date() })
        .where(and(eq(legacyUsers.mobile, mobile), isNull(legacyUsers.matchedUserId)));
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
      access,
      /** Admin roles, so the web app can show the admin panel sections. Every admin API still checks roles itself. */
      roles: roles.map((r) => r.role),
    };
  }

  /**
   * Access now, with the end of the continuous run of periods (a paid period
   * bought during the trial starts when the trial ends, so access is unbroken).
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
    if (!current) return { active: false as const, source: null, endsAt: null };
    let endsAt = current.endsAt;
    for (const p of periods) if (p.startsAt <= endsAt && p.endsAt > endsAt) endsAt = p.endsAt;
    return { active: true as const, source: current.source, endsAt };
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
    if (complete && !before.profileCompletedAt && this.env.PROFILE_GIFT_RIAL > 0n) {
      const amount = this.env.PROFILE_GIFT_RIAL;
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
}
