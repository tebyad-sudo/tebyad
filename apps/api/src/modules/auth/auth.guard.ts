import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ApiError } from '../../common/errors.js';
import { SessionService } from './session.service.js';

export const SESSION_COOKIE = 'tebyad_session';

export interface AuthContext {
  userId: string;
  sessionId: string;
  /** When this session passed the admin TOTP check (TASK-019), else null. */
  mfaVerifiedAt?: Date | null;
  /** Filled by RolesGuard on admin routes. */
  roles?: string[];
}

declare module 'express' {
  interface Request {
    auth?: AuthContext;
  }
}

const IS_PUBLIC = 'tebyad:isPublic';
/** Marks a route as reachable without a session. Every other route requires login. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export function tokenFromRequest(req: Request): string | null {
  const cookie = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
  if (cookie) return cookie;
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7).trim() || null;
  return null;
}

/** Global guard: secure by default. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly sessions: SessionService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const token = tokenFromRequest(req);
    if (token) {
      const auth = await this.sessions.authenticate(token);
      if (auth) req.auth = auth;
    }
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic || req.auth) return true;
    throw new ApiError(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', 'لطفاً وارد حساب کاربری شوید');
  }
}

export const CurrentAuth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const auth = ctx.switchToHttp().getRequest<Request>().auth;
  if (!auth) throw new ApiError(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', 'لطفاً وارد حساب کاربری شوید');
  return auth;
});
