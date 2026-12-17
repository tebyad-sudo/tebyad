import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, isNull, lte } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env.js';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { legacyUsers, subscriptionPeriods, users } from '../../db/schema/index.js';
import type { UpdateProfileDto } from './users.schemas.js';

export type UserRow = typeof users.$inferSelect;

@Injectable()
export class UsersService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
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
    return {
      id: u.id,
      mobile: u.mobile,
      firstName: u.firstName,
      lastName: u.lastName,
      academicLevel: u.academicLevel,
      university: u.university,
      profileCompleted: u.profileCompletedAt !== null,
      access,
    };
  }

  /** The active period that ends last, if any. */
  async currentAccess(userId: string) {
    const now = new Date();
    const [p] = await this.db
      .select({ source: subscriptionPeriods.source, endsAt: subscriptionPeriods.endsAt })
      .from(subscriptionPeriods)
      .where(
        and(
          eq(subscriptionPeriods.userId, userId),
          isNull(subscriptionPeriods.revokedAt),
          lte(subscriptionPeriods.startsAt, now),
          gt(subscriptionPeriods.endsAt, now),
        ),
      )
      .orderBy(desc(subscriptionPeriods.endsAt))
      .limit(1);
    return p ? { active: true as const, source: p.source, endsAt: p.endsAt } : { active: false as const, source: null, endsAt: null };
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
    // TODO(TASK): profile-completion wallet gift (DEC-052) once the owner sets the amount.
    return this.getProfile(userId);
  }
}
