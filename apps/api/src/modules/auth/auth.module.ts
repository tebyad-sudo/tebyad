import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { OtpService } from './otp.service.js';
import { SessionService } from './session.service.js';
import { SmsSender, smsProvidersFactory } from './sms.js';

@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [OtpService, SessionService, SmsSender, smsProvidersFactory, { provide: APP_GUARD, useClass: AuthGuard }],
  exports: [SessionService],
})
export class AuthModule {}
