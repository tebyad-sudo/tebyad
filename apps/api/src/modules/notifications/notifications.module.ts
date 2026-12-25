import { Body, Controller, Delete, Get, Global, HttpCode, HttpStatus, Inject, Module, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthModule } from '../auth/auth.module.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { ENV, type Env } from '../../config/env.js';
import { Public } from '../auth/auth.guard.js';
import { RenewalFunnelService } from './renewal-funnel.service.js';
import { NoopPushSender, NotificationsService, PushSender, VapidPushSender } from './notifications.service.js';

const pushSchema = z.object({
  endpoint: z.url().refine((u) => u.startsWith('https://'), 'https only').refine((u) => u.length <= 1000),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
});

/** The browser needs the VAPID public key to subscribe (`applicationServerKey`). */
@Controller('notifications')
export class PushConfigController {
  constructor(@Inject(ENV) private readonly env: Env) {}

  @Public()
  @Get('push-config')
  config() {
    return { enabled: !!this.env.VAPID_PUBLIC_KEY, publicKey: this.env.VAPID_PUBLIC_KEY ?? null };
  }
}

@Controller('me')
export class NotificationsController {
  constructor(private readonly svc: NotificationsService) {}

  @Get('notifications')
  inbox(@CurrentAuth() auth: AuthContext) {
    return this.svc.inbox(auth.userId);
  }

  @Post('notifications/:id/read')
  @HttpCode(HttpStatus.OK)
  read(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string) {
    return this.svc.markRead(auth.userId, id);
  }

  @Post('push-subscriptions')
  @HttpCode(HttpStatus.OK)
  subscribe(@CurrentAuth() auth: AuthContext, @Body({ schema: pushSchema }) dto: z.infer<typeof pushSchema>) {
    return this.svc.subscribePush(auth.userId, dto);
  }

  @Delete('push-subscriptions')
  unsubscribe(@CurrentAuth() auth: AuthContext, @Body({ schema: pushSchema.pick({ endpoint: true }) }) dto: { endpoint: string }) {
    return this.svc.unsubscribePush(auth.userId, dto.endpoint);
  }
}

@Global()
@Module({
  imports: [AuthModule],
  controllers: [NotificationsController, PushConfigController],
  providers: [
    NotificationsService,
    RenewalFunnelService,
    {
      provide: PushSender,
      inject: [ENV],
      useFactory: (env: Env): PushSender =>
        env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
          ? new VapidPushSender({ subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY })
          : new NoopPushSender(),
    },
  ],
  exports: [NotificationsService, RenewalFunnelService],
})
export class NotificationsModule {}
