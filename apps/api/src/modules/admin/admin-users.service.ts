import { HttpStatus, Injectable } from '@nestjs/common';
import { toEnglishDigits } from '@tebyad/shared';
import { and, count, desc, eq, ilike, inArray, isNotNull, isNull, like, or, sql, ne } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { adminMfa, legacyPurchases, legacyUsers, payments, sessions, supportTickets, userRoles, users } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { AdminRole } from '../auth/roles.js';
import { SessionService } from '../auth/session.service.js';
import { UsersService } from '../users/users.service.js';
import { LedgerService } from '../wallet/ledger.service.js';

/**
 * User lookup and account actions for the admin panel (TASK-001).
 * Every change is written to audit_logs with the actor and IP.
 */
@Injectable()
export class AdminUsersService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly usersSvc: UsersService,
    private readonly sessionsSvc: SessionService,
    private readonly ledger: LedgerService,
  ) {}

  /** Mobile (prefix, Persian digits allowed) or name. Admins only: `role` filters to staff. */
  async search(q: { q?: string; role?: AdminRole; limit: number; offset: number }) {
    const term = q.q ? toEnglishDigits(q.q.trim()) : '';
    const conds = [];
    if (term) {
      conds.push(
        /^\d+$/.test(term)
          ? like(users.mobile, `${term.replace(/^9/, '09')}%`)
          : or(ilike(users.firstName, `%${term}%`), ilike(users.lastName, `%${term}%`)),
      );
    }
    if (q.role) conds.push(sql`EXISTS (SELECT 1 FROM ${userRoles} r WHERE r.user_id = ${users.id} AND r.role = ${q.role}::admin_role)`);
    const where = conds.length ? and(...conds) : undefined;
    const rows = await this.db
      .select({
        id: users.id,
        mobile: users.mobile,
        firstName: users.firstName,
        lastName: users.lastName,
        status: users.status,
        createdAt: users.createdAt,
        roles: sql<string[]>`COALESCE((SELECT array_agg(r.role::text ORDER BY r.role) FROM ${userRoles} r WHERE r.user_id = ${users.id}), '{}')`,
      })
      .from(users)
      .where(where)
      .orderBy(desc(users.createdAt))
      .limit(q.limit)
      .offset(q.offset);
    return { items: rows };
  }

  async detail(userId: string) {
    const profile = await this.usersSvc.getProfile(userId);
    const [u] = await this.db.select({ status: users.status, createdAt: users.createdAt, deactivatedAt: users.deactivatedAt }).from(users).where(eq(users.id, userId));
    const active = await this.sessionsSvc.listActive(userId);
    const [mfa] = await this.db.select({ confirmedAt: adminMfa.confirmedAt }).from(adminMfa).where(and(eq(adminMfa.userId, userId), isNotNull(adminMfa.confirmedAt)));
    const recentPayments = await this.db
      .select({ id: payments.id, purpose: payments.purpose, amountRial: payments.amountRial, status: payments.status, createdAt: payments.createdAt, paidAt: payments.paidAt })
      .from(payments)
      .where(eq(payments.userId, userId))
      .orderBy(desc(payments.createdAt))
      .limit(10);
    const [{ openTickets }] = (await this.db
      .select({ openTickets: count() })
      .from(supportTickets)
      .where(and(eq(supportTickets.userId, userId), sql`${supportTickets.status} <> 'closed'`))) as [{ openTickets: number }];
    const legacy = await this.legacyHistory(userId);
    return {
      ...profile,
      legacy,
      status: u!.status,
      createdAt: u!.createdAt,
      deactivatedAt: u!.deactivatedAt,
      walletBalanceRial: (await this.ledger.balanceRial(userId)).toString(),
      sessions: active,
      mfaEnrolled: !!mfa,
      recentPayments: recentPayments.map((p) => ({ ...p, amountRial: p.amountRial.toString() })),
      openTickets,
    };
  }

  /**
   * What this account had in the previous system (DEC-060), for support: the
   * imported record and every purchase or payment, and what each became here.
   */
  private async legacyHistory(userId: string) {
    const recs = await this.db
      .select({ id: legacyUsers.id, legacyId: legacyUsers.legacyId, matchedAt: legacyUsers.matchedAt, raw: legacyUsers.raw })
      .from(legacyUsers)
      .where(eq(legacyUsers.matchedUserId, userId));
    if (recs.length === 0) return null;
    const items = await this.db
      .select({
        itemType: legacyPurchases.itemType,
        itemRef: legacyPurchases.itemRef,
        amountRial: legacyPurchases.amountRial,
        purchasedAt: legacyPurchases.purchasedAt,
        expiresAt: legacyPurchases.expiresAt,
        targetEntity: legacyPurchases.targetEntity,
        appliedAt: legacyPurchases.appliedAt,
        raw: legacyPurchases.raw,
      })
      .from(legacyPurchases)
      .where(
        inArray(
          legacyPurchases.legacyUserId,
          recs.map((r) => r.id),
        ),
      )
      .orderBy(desc(legacyPurchases.purchasedAt))
      .limit(500);
    const pick = (raw: unknown, keys: string[]) => {
      const o = (raw ?? {}) as Record<string, unknown>;
      return Object.fromEntries(keys.filter((k) => o[k] !== undefined && o[k] !== null).map((k) => [k, o[k]]));
    };
    return {
      records: recs.map((r) => ({
        legacyId: r.legacyId,
        matchedAt: r.matchedAt,
        ...pick(r.raw, ['Major', 'University', 'Grade', 'StartDate', 'EndDate', 'Date', 'Point', 'Device']),
      })),
      purchases: items.map((p) => ({
        ...p,
        amountRial: p.amountRial?.toString() ?? null,
        raw: pick(p.raw, ['status', 'statusNumber', 'refId']),
      })),
    };
  }

  /**
   * Replaces the user's admin roles. Guards against locking everyone out:
   * you cannot drop your own super_admin, and one super_admin must remain.
   */
  async setRoles(actorId: string, userId: string, roles: AdminRole[], ip: string | null) {
    const next = [...new Set(roles)].sort();
    return this.db.transaction(async (tx) => {
      // One role change at a time across the system, so the "last super_admin" check is race-free.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('admin_roles'))`);
      const [target] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId));
      if (!target) throw new ApiError(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'کاربر پیدا نشد');
      const before = (await tx.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, userId))).map((r) => r.role).sort();
      const losingSuper = before.includes('super_admin') && !next.includes('super_admin');
      if (losingSuper && actorId === userId) {
        throw new ApiError(HttpStatus.BAD_REQUEST, 'CANNOT_DEMOTE_SELF', 'نمی‌توانید نقش مدیر کل را از خودتان بگیرید');
      }
      if (losingSuper) {
        // Deactivated accounts cannot log in, so they do not count.
        const [{ n }] = (await tx
          .select({ n: count() })
          .from(userRoles)
          .innerJoin(users, eq(users.id, userRoles.userId))
          .where(and(eq(userRoles.role, 'super_admin'), eq(users.status, 'active'), ne(users.id, userId)))) as [{ n: number }];
        if (n === 0) throw new ApiError(HttpStatus.BAD_REQUEST, 'LAST_SUPER_ADMIN', 'دست‌کم یک مدیر کل باید باقی بماند');
      }
      await tx.delete(userRoles).where(eq(userRoles.userId, userId));
      if (next.length) await tx.insert(userRoles).values(next.map((role) => ({ userId, role, grantedBy: actorId })));
      // Role changes take effect on the next request; drop the MFA mark so a newly promoted admin must pass MFA.
      await tx.update(sessions).set({ mfaVerifiedAt: null }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
      await this.audit.log({ actorUserId: actorId, action: 'user.roles_set', entityType: 'user', entityId: userId, before, after: next, ip }, tx);
      return { roles: next };
    });
  }

  /** DEC-013: no hard delete. Deactivation also ends every session. */
  async setActive(actorId: string, userId: string, active: boolean, reason: string, ip: string | null) {
    if (actorId === userId) throw new ApiError(HttpStatus.BAD_REQUEST, 'CANNOT_CHANGE_SELF', 'نمی‌توانید وضعیت حساب خودتان را تغییر دهید');
    const [u] = await this.db.select({ status: users.status }).from(users).where(eq(users.id, userId));
    if (!u) throw new ApiError(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'کاربر پیدا نشد');
    const status = active ? ('active' as const) : ('deactivated' as const);
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ status, deactivatedAt: active ? null : new Date() }).where(eq(users.id, userId));
      await this.audit.log({ actorUserId: actorId, action: active ? 'user.activate' : 'user.deactivate', entityType: 'user', entityId: userId, before: { status: u.status }, after: { status, reason }, ip }, tx);
    });
    const revoked = active ? 0 : await this.sessionsSvc.revokeAll(userId, 'deactivated_by_admin');
    return { status, revokedSessions: revoked };
  }

  async revokeSessions(actorId: string, userId: string, ip: string | null) {
    const revoked = await this.sessionsSvc.revokeAll(userId, 'revoked_by_admin');
    await this.audit.log({ actorUserId: actorId, action: 'user.sessions_revoked', entityType: 'user', entityId: userId, after: { revoked }, ip });
    return { revokedSessions: revoked };
  }

  /** Recent admin activity for the security page (super_admin). */
  async auditLog(q: { entityType?: string; entityId?: string; actorUserId?: string; limit: number; beforeId?: number }) {
    const conds = [];
    if (q.entityType) conds.push(sql`entity_type = ${q.entityType}`);
    if (q.entityId) conds.push(sql`entity_id = ${q.entityId}`);
    if (q.actorUserId) conds.push(sql`actor_user_id = ${q.actorUserId}`);
    if (q.beforeId) conds.push(sql`id < ${q.beforeId}`);
    const where = conds.length ? sql`WHERE ${sql.join(conds, sql` AND `)}` : sql``;
    const res = await this.db.execute<{ id: number; actor_user_id: string | null; action: string; entity_type: string; entity_id: string | null; before: unknown; after: unknown; ip: string | null; created_at: string }>(
      sql`SELECT id, actor_user_id, action, entity_type, entity_id, before, after, host(ip) AS ip, created_at FROM audit_logs ${where} ORDER BY id DESC LIMIT ${q.limit}`,
    );
    return { items: res.rows };
  }
}
