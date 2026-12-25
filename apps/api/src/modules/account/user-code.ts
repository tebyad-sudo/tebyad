import { Body, Controller, Get, HttpCode, HttpStatus, Injectable, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { clientIp } from '../../common/request-info.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { sessions, users } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { requestOtpSchema } from '../auth/auth.schemas.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { Roles } from '../auth/roles.js';

/**
 * «کد یکتا» (reference spec §5.1, AUTH-01 and PAY-01): a fixed code for every account,
 * shown in the profile. It is derived from the account id (the random tail of the
 * UUID), so it exists for every user from the first login, never changes, and needs
 * no column. Support uses it to find an account whose owner lost the old number and to
 * move the account (subscription, purchases, study history) to the new number.
 */
export const USER_CODE_RE = /^TB-?([0-9A-F]{4})-?([0-9A-F]{4})-?([0-9A-F]{4})$/i;

export function userCode(id: string): string {
  const tail = id.replace(/-/g, '').slice(-12).toUpperCase();
  return `TB-${tail.slice(0, 4)}-${tail.slice(4, 8)}-${tail.slice(8)}`;
}

/** The 12 hex digits of a code, lower case; null if it is not a code. */
export function parseUserCode(code: string): string | null {
  const m = USER_CODE_RE.exec(code.trim());
  return m ? `${m[1]}${m[2]}${m[3]}`.toLowerCase() : null;
}

@Injectable()
export class UserCodeService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async find(code: string, actorUserId: string, ip: string | null) {
    const tail = parseUserCode(code);
    if (!tail) throw new ApiError(HttpStatus.BAD_REQUEST, 'INVALID_USER_CODE', 'کد یکتا معتبر نیست');
    const rows = await this.db
      .select({ id: users.id, mobile: users.mobile, firstName: users.firstName, lastName: users.lastName, status: users.status, createdAt: users.createdAt })
      .from(users)
      .where(sql`replace(${users.id}::text, '-', '') LIKE ${'%' + tail}`)
      .limit(2);
    if (rows.length !== 1) throw new ApiError(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'حسابی با این کد پیدا نشد');
    await this.audit.log({ actorUserId, action: 'user.lookup_by_code', entityType: 'user', entityId: rows[0]!.id, ip });
    return { ...rows[0]!, code: userCode(rows[0]!.id) };
  }

  /**
   * Account recovery after the old SIM is gone: staff checked the code (and anything else
   * they ask for) and move the account to the new number. All sessions are signed out so
   * the old phone keeps nothing; the user signs in again with the new number.
   */
  async moveToMobile(userId: string, mobile: string, actorUserId: string, ip: string | null) {
    const [u] = await this.db.select({ mobile: users.mobile }).from(users).where(eq(users.id, userId));
    if (!u) throw new ApiError(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'کاربر پیدا نشد');
    if (u.mobile === mobile) throw new ApiError(HttpStatus.BAD_REQUEST, 'MOBILE_SAME', 'این شماره همین حالا شماره این حساب است');
    const [taken] = await this.db.select({ id: users.id }).from(users).where(and(eq(users.mobile, mobile), ne(users.id, userId))).limit(1);
    if (taken) throw new ApiError(HttpStatus.CONFLICT, 'MOBILE_TAKEN', 'این شماره به حساب دیگری متصل است');
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ mobile }).where(eq(users.id, userId));
      await tx.update(sessions).set({ revokedAt: new Date(), revokeReason: 'mobile_moved_by_staff' }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
      await this.audit.log({ actorUserId, action: 'user.mobile_change_by_staff', entityType: 'user', entityId: userId, before: { mobile: u.mobile }, after: { mobile }, ip }, tx);
    });
    return { mobile };
  }
}

@Controller()
export class UserCodeController {
  constructor(private readonly svc: UserCodeService) {}

  @Get('me/code')
  mine(@CurrentAuth() auth: AuthContext) {
    return { code: userCode(auth.userId) };
  }

  @Get('admin/users/by-code/:code')
  @Roles('support_agent')
  find(@CurrentAuth() auth: AuthContext, @Param('code') code: string, @Req() req: Request) {
    return this.svc.find(code, auth.userId, clientIp(req));
  }

  @Post('admin/users/:id/mobile')
  @Roles('support_agent')
  @HttpCode(HttpStatus.OK)
  move(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body({ schema: requestOtpSchema }) dto: z.infer<typeof requestOtpSchema>, @Req() req: Request) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(HttpStatus.BAD_REQUEST, 'INVALID_ID', 'شناسه نامعتبر است');
    return this.svc.moveToMobile(id, dto.mobile, auth.userId, clientIp(req));
  }
}
