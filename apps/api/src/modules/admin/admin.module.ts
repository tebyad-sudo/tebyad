import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Module, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { z } from 'zod';
import { clientIp } from '../../common/request-info.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { AuthModule } from '../auth/auth.module.js';
import { Roles } from '../auth/roles.js';
import { UsersModule } from '../users/users.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import {
  auditQuerySchema,
  mfaCodeSchema,
  setActiveSchema,
  setRolesSchema,
  totpOnlySchema,
  userIdParam,
  userSearchSchema,
} from './admin.schemas.js';
import { AdminUsersService } from './admin-users.service.js';
import { MfaService } from './mfa.service.js';

/** Admin second factor. Open to any admin (role checked in the service), not behind RolesGuard, so MFA can be completed. */
@Controller('admin/mfa')
export class AdminMfaController {
  constructor(private readonly mfa: MfaService) {}

  @Get()
  status(@CurrentAuth() a: AuthContext) {
    return this.mfa.status(a.userId, a.sessionId);
  }

  @Post('enroll')
  @HttpCode(HttpStatus.OK)
  enroll(@CurrentAuth() a: AuthContext) {
    return this.mfa.enroll(a.userId);
  }

  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  confirm(@CurrentAuth() a: AuthContext, @Body({ schema: totpOnlySchema }) dto: z.infer<typeof totpOnlySchema>, @Req() req: Request) {
    return this.mfa.confirm(a.userId, a.sessionId, dto.code, clientIp(req));
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  verify(@CurrentAuth() a: AuthContext, @Body({ schema: mfaCodeSchema }) dto: z.infer<typeof mfaCodeSchema>, @Req() req: Request) {
    return this.mfa.verify(a.userId, a.sessionId, dto.code, clientIp(req));
  }

  @Post('recovery-codes')
  @HttpCode(HttpStatus.OK)
  regenerate(@CurrentAuth() a: AuthContext, @Body({ schema: totpOnlySchema }) dto: z.infer<typeof totpOnlySchema>, @Req() req: Request) {
    return this.mfa.regenerateRecoveryCodes(a.userId, dto.code, clientIp(req));
  }
}

@Controller('admin/users')
export class AdminUsersController {
  constructor(
    private readonly svc: AdminUsersService,
    private readonly mfa: MfaService,
  ) {}

  @Get()
  @Roles('support_agent', 'finance_admin')
  search(@Query({ schema: userSearchSchema }) q: z.infer<typeof userSearchSchema>) {
    return this.svc.search(q);
  }

  @Get(':id')
  @Roles('support_agent', 'finance_admin')
  detail(@Param('id', { schema: userIdParam }) id: string) {
    return this.svc.detail(id);
  }

  @Put(':id/roles')
  @Roles('super_admin')
  setRoles(@CurrentAuth() a: AuthContext, @Param('id', { schema: userIdParam }) id: string, @Body({ schema: setRolesSchema }) dto: z.infer<typeof setRolesSchema>, @Req() req: Request) {
    return this.svc.setRoles(a.userId, id, dto.roles, clientIp(req));
  }

  @Post(':id/status')
  @HttpCode(HttpStatus.OK)
  @Roles('super_admin')
  setActive(@CurrentAuth() a: AuthContext, @Param('id', { schema: userIdParam }) id: string, @Body({ schema: setActiveSchema }) dto: z.infer<typeof setActiveSchema>, @Req() req: Request) {
    return this.svc.setActive(a.userId, id, dto.active, dto.reason, clientIp(req));
  }

  @Post(':id/sessions/revoke')
  @HttpCode(HttpStatus.OK)
  @Roles('support_agent')
  revokeSessions(@CurrentAuth() a: AuthContext, @Param('id', { schema: userIdParam }) id: string, @Req() req: Request) {
    return this.svc.revokeSessions(a.userId, id, clientIp(req));
  }

  @Delete(':id/mfa')
  @Roles('super_admin')
  resetMfa(@CurrentAuth() a: AuthContext, @Param('id', { schema: userIdParam }) id: string, @Req() req: Request) {
    return this.mfa.reset(a.userId, id, clientIp(req));
  }
}

@Controller('admin/audit-logs')
@Roles('super_admin')
export class AdminAuditController {
  constructor(private readonly svc: AdminUsersService) {}

  @Get()
  list(@Query({ schema: auditQuerySchema }) q: z.infer<typeof auditQuerySchema>) {
    return this.svc.auditLog(q);
  }
}

@Module({
  imports: [AuthModule, UsersModule, WalletModule],
  controllers: [AdminMfaController, AdminUsersController, AdminAuditController],
  providers: [MfaService, AdminUsersService],
})
export class AdminModule {}
