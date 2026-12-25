import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { RolesGuard } from './roles.js';
import { OtpService } from './otp.service.js';
import { SessionService } from './session.service.js';
import { SmsSender, smsProvidersFactory } from './sms.js';

/** Global guards are registered in AppModule so their order is explicit. */
@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [OtpService, SessionService, SmsSender, smsProvidersFactory, AuthGuard, RolesGuard],
  exports: [SessionService, SmsSender, AuthGuard, RolesGuard, OtpService],
})
export class AuthModule {}
