import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ENV, type Env } from '../../config/env.js';
import { ApiError } from '../../common/errors.js';
import { clientIp, deviceLabel } from '../../common/request-info.js';
import { UsersService } from '../users/users.service.js';
import {
  type ReplaceSessionDto,
  replaceSessionSchema,
  type RequestOtpDto,
  requestOtpSchema,
  type VerifyOtpDto,
  verifyOtpSchema,
} from './auth.schemas.js';
import { type AuthContext, CurrentAuth, Public, SESSION_COOKIE } from './auth.guard.js';
import { OtpService } from './otp.service.js';
import { type ClientInfo, SessionService } from './session.service.js';

@Controller()
export class AuthController {
  constructor(
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly users: UsersService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private client(req: Request): ClientInfo {
    const ua = req.headers['user-agent'];
    return { ip: clientIp(req), userAgent: ua, deviceLabel: deviceLabel(ua) };
  }

  private setCookie(res: Response, token: string, expiresAt: Date) {
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: this.env.COOKIE_SECURE,
      sameSite: 'lax',
      path: '/',
      expires: expiresAt,
    });
  }

  @Public()
  @Post('auth/otp/request')
  @HttpCode(HttpStatus.ACCEPTED)
  requestOtp(@Body({ schema: requestOtpSchema }) dto: RequestOtpDto, @Req() req: Request) {
    return this.otp.request(dto.mobile, clientIp(req));
  }

  /**
   * Returns `{ status: 'logged_in', user }` and sets the session cookie, or
   * `{ status: 'session_limit', ticket, sessions }` when the user already has the
   * maximum number of active sessions (DEC-011/012).
   * The token is also returned for the future Android TWA / API clients.
   */
  @Public()
  @Post('auth/otp/verify')
  // Per IP, on top of the per-code attempt cap: stops trying codes of many mobiles from one place.
  @Throttle({ default: { limit: () => Number(process.env.OTP_VERIFY_PER_IP_PER_MINUTE || 60), ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  async verifyOtp(
    @Body({ schema: verifyOtpSchema }) dto: VerifyOtpDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.otp.verify(dto.mobile, dto.code);
    const { user, isNew } = await this.users.findOrCreateByMobile(dto.mobile);
    if (user.status !== 'active') {
      throw new ApiError(HttpStatus.FORBIDDEN, 'ACCOUNT_DEACTIVATED', 'این حساب کاربری غیرفعال است. با پشتیبانی تماس بگیرید');
    }
    const outcome = await this.sessions.login(user.id, this.client(req));
    if (outcome.status === 'session_limit') return outcome;
    this.setCookie(res, outcome.token, outcome.expiresAt);
    return { status: 'logged_in', isNewUser: isNew, token: outcome.token, user: await this.users.getProfile(user.id) };
  }

  @Public()
  @Post('auth/sessions/replace')
  @HttpCode(HttpStatus.OK)
  async replace(
    @Body({ schema: replaceSessionSchema }) dto: ReplaceSessionDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.sessions.replaceWithTicket(dto.ticket, dto.revokeSessionId, this.client(req));
    this.setCookie(res, r.token, r.expiresAt);
    return { status: 'logged_in', isNewUser: false, token: r.token, user: await this.users.getProfile(r.userId) };
  }

  @Post('auth/logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@CurrentAuth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    await this.sessions.revoke(auth.userId, auth.sessionId, 'logout');
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  @Get('me/sessions')
  async mySessions(@CurrentAuth() auth: AuthContext) {
    const list = await this.sessions.listActive(auth.userId);
    return list.map((s) => ({ ...s, current: s.id === auth.sessionId }));
  }

  @Delete('me/sessions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revokeSession(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string) {
    const ok = await this.sessions.revoke(auth.userId, id, 'revoked_by_user');
    if (!ok) throw new ApiError(HttpStatus.NOT_FOUND, 'SESSION_NOT_FOUND', 'نشست پیدا نشد');
  }
}
