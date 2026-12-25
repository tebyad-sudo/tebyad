import { type CanActivate, type ExecutionContext, HttpStatus, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { Request } from 'express';
import { ENV, type Env } from '../../config/env.js';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { adminMfa, adminRole, auditLogs, userRoles } from '../../db/schema/index.js';
import { clientIp } from '../../common/request-info.js';

export type AdminRole = (typeof adminRole.enumValues)[number];
export const ADMIN_ROLES = adminRole.enumValues;

const ROLES_KEY = 'tebyad:roles';

/**
 * Roles that also satisfy another role (reference spec §8.1): the technical admin has
 * full access to content management and Excel import, like the content admin.
 */
const IMPLIED_BY: Partial<Record<AdminRole, AdminRole[]>> = { content_admin: ['tech_admin'] };

export function expandRoles(required: AdminRole[]): AdminRole[] {
  return [...new Set(required.flatMap((r) => [r, ...(IMPLIED_BY[r] ?? [])]))];
}

/**
 * Restricts a route to users holding at least one of the given admin roles.
 * `super_admin` always passes. Role matrix: docs/engineering/security.md.
 */
export const Roles = (...roles: AdminRole[]) => SetMetadata(ROLES_KEY, roles);

/**
 * Role check plus the admin second factor (TASK-019): when a matched role is in
 * ADMIN_MFA_ROLES the session must have passed TOTP within ADMIN_MFA_TTL_HOURS.
 * Error codes tell the admin panel which screen to show:
 *  - MFA_ENROLLMENT_REQUIRED: set up an authenticator app first
 *  - MFA_REQUIRED: enter the current 6-digit code
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectDb() private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<AdminRole[] | undefined>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!required || required.length === 0) return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!req.auth) throw new ApiError(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', 'لطفاً وارد حساب کاربری شوید');
    const rows = await this.db
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(and(eq(userRoles.userId, req.auth.userId), inArray(userRoles.role, ['super_admin', ...expandRoles(required)])));
    if (rows.length === 0) {
      // RBAC violation KPI (reference spec §8.2 area 6). Only signed-in users reach here; the
      // route pattern is stored, not the concrete URL, so no ids or query strings are kept.
      const route = `${req.method} ${(req.route as { path?: string } | undefined)?.path ?? req.path}`;
      await this.db
        .insert(auditLogs)
        .values({ actorUserId: req.auth.userId, action: 'rbac.denied', entityType: 'route', entityId: route.slice(0, 200), ip: clientIp(req) })
        .catch(() => undefined);
      throw new ApiError(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'به این بخش دسترسی ندارید');
    }
    req.auth.roles = rows.map((r) => r.role);

    if (rows.some((r) => this.env.ADMIN_MFA_ROLES.has(r.role))) {
      const verified = req.auth.mfaVerifiedAt;
      const fresh = verified && Date.now() - verified.getTime() < this.env.ADMIN_MFA_TTL_HOURS * 3600_000;
      if (!fresh) {
        const [enrolled] = await this.db
          .select({ userId: adminMfa.userId })
          .from(adminMfa)
          .where(and(eq(adminMfa.userId, req.auth.userId), isNotNull(adminMfa.confirmedAt)))
          .limit(1);
        if (!enrolled) {
          throw new ApiError(HttpStatus.FORBIDDEN, 'MFA_ENROLLMENT_REQUIRED', 'برای ورود به پنل مدیریت، ورود دومرحله‌ای را فعال کنید');
        }
        throw new ApiError(HttpStatus.FORBIDDEN, 'MFA_REQUIRED', 'کد شش‌رقمی برنامه احراز هویت را وارد کنید');
      }
    }
    return true;
  }
}

export async function rolesOf(db: Db, userId: string): Promise<AdminRole[]> {
  const rows = await db.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, userId));
  return rows.map((r) => r.role);
}
