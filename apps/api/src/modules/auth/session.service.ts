import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env.js';
import { hmac, randomToken } from '../../common/crypto.js';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { loginTickets, sessions, users } from '../../db/schema/index.js';

export interface ClientInfo {
  ip: string | null;
  userAgent: string | undefined;
  deviceLabel: string;
}

export interface ActiveSessionView {
  id: string;
  deviceLabel: string | null;
  createdAt: Date;
  lastSeenAt: Date;
}

export type LoginOutcome =
  | { status: 'logged_in'; token: string; sessionId: string; expiresAt: Date }
  | { status: 'session_limit'; ticket: string; sessions: ActiveSessionView[] };

const TICKET_TTL_MS = 5 * 60 * 1000;
/** Avoid a DB write on every request: last_seen_at is refreshed at most this often. */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;
/** Seen this long before the end of a period counts as "in the app when it ended" (DEC-076). */
export const GRACE_SEEN_BEFORE_END_MS = 30 * 60 * 1000;

/**
 * Server-side sessions with a hard cap of concurrent sessions per user
 * (DEC-011: 2, no device-type distinction). When the cap is reached the user
 * chooses which session to close (DEC-012) using a short-lived ticket.
 */
@Injectable()
export class SessionService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private activeWhere(userId: string) {
    return and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date()));
  }

  async listActive(userId: string): Promise<ActiveSessionView[]> {
    return this.db
      .select({ id: sessions.id, deviceLabel: sessions.deviceLabel, createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt })
      .from(sessions)
      .where(this.activeWhere(userId))
      .orderBy(asc(sessions.createdAt));
  }

  /** Called after a successful OTP verification. */
  async login(userId: string, client: ClientInfo): Promise<LoginOutcome> {
    return this.db.transaction(async (tx) => {
      // Serialize logins of the same user so two parallel logins cannot exceed the cap.
      await tx.execute(sql`SELECT 1 FROM ${users} WHERE ${users.id} = ${userId} FOR UPDATE`);
      const active = await tx
        .select({ id: sessions.id, deviceLabel: sessions.deviceLabel, createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt })
        .from(sessions)
        .where(this.activeWhere(userId))
        .orderBy(asc(sessions.createdAt));

      if (active.length >= this.env.MAX_CONCURRENT_SESSIONS) {
        const ticket = randomToken();
        await tx.insert(loginTickets).values({
          userId,
          ticketHash: hmac(this.env.AUTH_PEPPER, ticket),
          expiresAt: new Date(Date.now() + TICKET_TTL_MS),
        });
        return { status: 'session_limit', ticket, sessions: active };
      }
      return { status: 'logged_in', ...(await this.createSession(tx, userId, client)) };
    });
  }

  /** DEC-012: closes the session the user picked and logs in with the ticket. */
  async replaceWithTicket(ticket: string, revokeSessionId: string, client: ClientInfo) {
    return this.db.transaction(async (tx) => {
      const [t] = await tx
        .update(loginTickets)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(loginTickets.ticketHash, hmac(this.env.AUTH_PEPPER, ticket)),
            isNull(loginTickets.usedAt),
            gt(loginTickets.expiresAt, new Date()),
          ),
        )
        .returning({ userId: loginTickets.userId });
      if (!t) throw new ApiError(HttpStatus.UNAUTHORIZED, 'LOGIN_TICKET_INVALID', 'زمان انتخاب تمام شده است. دوباره وارد شوید');

      await tx.execute(sql`SELECT 1 FROM ${users} WHERE ${users.id} = ${t.userId} FOR UPDATE`);
      const revoked = await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokeReason: 'replaced_by_new_login' })
        .where(and(eq(sessions.id, revokeSessionId), this.activeWhere(t.userId)))
        .returning({ id: sessions.id });
      if (revoked.length === 0) throw new ApiError(HttpStatus.BAD_REQUEST, 'SESSION_NOT_FOUND', 'نشست انتخاب‌شده پیدا نشد');

      const [{ count }] = (await tx.select({ count: sql<number>`count(*)::int` }).from(sessions).where(this.activeWhere(t.userId))) as [
        { count: number },
      ];
      if (count >= this.env.MAX_CONCURRENT_SESSIONS) {
        throw new ApiError(HttpStatus.CONFLICT, 'SESSION_LIMIT', 'تعداد نشست‌های فعال بیش از حد مجاز است');
      }
      return { userId: t.userId, ...(await this.createSession(tx, t.userId, client)) };
    });
  }

  private async createSession(tx: Parameters<Parameters<Db['transaction']>[0]>[0], userId: string, client: ClientInfo) {
    const token = randomToken();
    const expiresAt = new Date(Date.now() + this.env.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
    const [row] = await tx
      .insert(sessions)
      .values({
        userId,
        tokenHash: hmac(this.env.AUTH_PEPPER, token),
        userAgent: client.userAgent?.slice(0, 500),
        deviceLabel: client.deviceLabel,
        ip: client.ip,
        expiresAt,
      })
      .returning({ id: sessions.id });
    await tx.execute(sql`INSERT INTO user_active_months (user_id, month)
      VALUES (${userId}, date_trunc('month', now() AT TIME ZONE 'Asia/Tehran')::date) ON CONFLICT DO NOTHING`);
    return { token, sessionId: row!.id, expiresAt };
  }

  /** Resolves a raw token to an active session, or null. */
  async authenticate(token: string): Promise<{ sessionId: string; userId: string; mfaVerifiedAt: Date | null } | null> {
    const [s] = await this.db
      .select({ id: sessions.id, userId: sessions.userId, lastSeenAt: sessions.lastSeenAt, status: users.status, mfaVerifiedAt: sessions.mfaVerifiedAt })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(eq(sessions.tokenHash, hmac(this.env.AUTH_PEPPER, token)), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())),
      )
      .limit(1);
    if (!s || s.status !== 'active') return null;
    if (Date.now() - s.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
      // Before last_seen_at is overwritten: was the user in the app when a period ended (DEC-076)?
      await this.db.execute(sql`UPDATE subscription_periods SET in_use_at_end = true
        WHERE user_id = ${s.userId} AND NOT in_use_at_end AND ends_at <= now()
          AND ends_at >= ${s.lastSeenAt} AND ends_at <= ${new Date(s.lastSeenAt.getTime() + GRACE_SEEN_BEFORE_END_MS)}`);
      await this.db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, s.id));
      // Monthly activity for the loyalty tiers (one tiny upsert per touch, at most every 5 minutes).
      await this.db.execute(sql`INSERT INTO user_active_months (user_id, month)
        VALUES (${s.userId}, date_trunc('month', now() AT TIME ZONE 'Asia/Tehran')::date) ON CONFLICT DO NOTHING`);
    }
    return { sessionId: s.id, userId: s.userId, mfaVerifiedAt: s.mfaVerifiedAt };
  }

  /** Revokes every active session of a user (deactivation, admin action). Returns how many. */
  async revokeAll(userId: string, reason: string): Promise<number> {
    const rows = await this.db
      .update(sessions)
      .set({ revokedAt: new Date(), revokeReason: reason })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    return rows.length;
  }

  async revoke(userId: string, sessionId: string, reason: string): Promise<boolean> {
    const rows = await this.db
      .update(sessions)
      .set({ revokedAt: new Date(), revokeReason: reason })
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    return rows.length > 0;
  }
}
