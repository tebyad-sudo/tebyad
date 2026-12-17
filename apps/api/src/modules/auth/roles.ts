import { type CanActivate, type ExecutionContext, HttpStatus, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, eq, inArray } from 'drizzle-orm';
import type { Request } from 'express';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { adminRole, userRoles } from '../../db/schema/index.js';

export type AdminRole = (typeof adminRole.enumValues)[number];

const ROLES_KEY = 'tebyad:roles';

/**
 * Restricts a route to users holding at least one of the given admin roles.
 * `super_admin` always passes. Role matrix: docs/engineering/security.md.
 */
export const Roles = (...roles: AdminRole[]) => SetMetadata(ROLES_KEY, roles);

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectDb() private readonly db: Db,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<AdminRole[] | undefined>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!required || required.length === 0) return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!req.auth) throw new ApiError(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', 'لطفاً وارد حساب کاربری شوید');
    const rows = await this.db
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(and(eq(userRoles.userId, req.auth.userId), inArray(userRoles.role, ['super_admin', ...required])));
    if (rows.length === 0) throw new ApiError(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'به این بخش دسترسی ندارید');
    req.auth.roles = rows.map((r) => r.role);
    return true;
  }
}

export async function rolesOf(db: Db, userId: string): Promise<AdminRole[]> {
  const rows = await db.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, userId));
  return rows.map((r) => r.role);
}
