import { Body, Controller, HttpCode, HttpStatus, Injectable, Module, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { and, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { ApiError } from '../../common/errors.js';
import { clientIp } from '../../common/request-info.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { users } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { requestOtpSchema, verifyOtpSchema } from '../auth/auth.schemas.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { AuthModule } from '../auth/auth.module.js';
import { OtpService } from '../auth/otp.service.js';
import { UserCodeController, UserCodeService } from './user-code.js';

/**
 * Change of mobile number (reference spec §5.1): a code goes to the NEW number and the
 * change happens only after it is verified. The account id and all history stay the
 * same. Both steps are audited (`user.mobile_change_request` / `user.mobile_change`),
 * which also feeds the admin KPI "mobile change success rate".
 */
@Injectable()
export class ChangeMobileService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly otp: OtpService,
    private readonly audit: AuditService,
  ) {}

  private async assertFree(userId: string, mobile: string) {
    const [taken] = await this.db.select({ id: users.id }).from(users).where(and(eq(users.mobile, mobile), ne(users.id, userId))).limit(1);
    if (taken) throw new ApiError(HttpStatus.CONFLICT, 'MOBILE_TAKEN', 'این شماره به حساب دیگری متصل است');
  }

  async request(userId: string, mobile: string, ip: string | null) {
    const [me] = await this.db.select({ mobile: users.mobile }).from(users).where(eq(users.id, userId));
    if (me?.mobile === mobile) throw new ApiError(HttpStatus.BAD_REQUEST, 'MOBILE_SAME', 'این شماره همین حالا شماره شماست');
    await this.assertFree(userId, mobile);
    const res = await this.otp.request(mobile, ip);
    await this.audit.log({ actorUserId: userId, action: 'user.mobile_change_request', entityType: 'user', entityId: userId, ip });
    return res;
  }

  async confirm(userId: string, mobile: string, code: string, ip: string | null) {
    await this.assertFree(userId, mobile);
    await this.otp.verify(mobile, code);
    const [before] = await this.db.select({ mobile: users.mobile }).from(users).where(eq(users.id, userId));
    try {
      await this.db.update(users).set({ mobile }).where(eq(users.id, userId));
    } catch {
      // unique index lost a race with a sign-up of the same number
      throw new ApiError(HttpStatus.CONFLICT, 'MOBILE_TAKEN', 'این شماره به حساب دیگری متصل است');
    }
    await this.audit.log({ actorUserId: userId, action: 'user.mobile_change', entityType: 'user', entityId: userId, before: { mobile: before?.mobile }, after: { mobile }, ip });
    return { mobile };
  }
}

@Controller('me/mobile')
export class ChangeMobileController {
  constructor(private readonly svc: ChangeMobileService) {}

  @Post('request')
  @HttpCode(HttpStatus.ACCEPTED)
  request(@CurrentAuth() auth: AuthContext, @Body({ schema: requestOtpSchema }) dto: z.infer<typeof requestOtpSchema>, @Req() req: Request) {
    return this.svc.request(auth.userId, dto.mobile, clientIp(req));
  }

  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  confirm(@CurrentAuth() auth: AuthContext, @Body({ schema: verifyOtpSchema }) dto: z.infer<typeof verifyOtpSchema>, @Req() req: Request) {
    return this.svc.confirm(auth.userId, dto.mobile, dto.code, clientIp(req));
  }
}

@Module({ imports: [AuthModule], controllers: [ChangeMobileController, UserCodeController], providers: [ChangeMobileService, UserCodeService] })
export class ChangeMobileModule {}
