import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sendNotification, WebPushError } from 'web-push';
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { InjectDb, type Db } from '../../db/database.module.js';
import { notifications, pushSubscriptions, userRoles, users } from '../../db/schema/index.js';
import { SmsSender } from '../auth/sms.js';
import { JobsService, QUEUES } from '../jobs/jobs.service.js';
import { SettingsService } from '../settings/settings.service.js';

type Channel = 'sms' | 'web_push' | 'in_app';

/**
 * Message templates. Text is built on the server only from known fields, so a
 * payload can never inject arbitrary SMS text. Keep SMS texts short (one part).
 */
export const TEMPLATES = {
  ticket_reply: (p: Record<string, unknown>) => ({ title: 'پاسخ پشتیبانی', text: `طبیاد: به تیکت «${String(p['subject']).slice(0, 40)}» پاسخ داده شد.`, url: `/support/${String(p['ticketId'])}` }),
  subscription_expiring: (p: Record<string, unknown>) => ({ title: 'پایان اشتراک', text: `طبیاد: اشتراک شما ${String(p['days'])} روز دیگر تمام می‌شود.`, url: '/plans' }),
  payment_paid: (_p: Record<string, unknown>) => ({ title: 'پرداخت موفق', text: 'طبیاد: پرداخت شما با موفقیت انجام شد.', url: '/account' }),
  renewal_offer: (p: Record<string, unknown>) => ({ title: 'تخفیف تمدید', text: `طبیاد: ${String(p['percent'])}٪ تخفیف تمدید اشتراک با کد ${String(p['code'])} تا ${String(p['days'])} روز.`, url: '/plans' }),
  winback_offer: (p: Record<string, unknown>) => ({ title: 'بازگشت به طبیاد', text: `طبیاد: دلمان برایتان تنگ شده! ${String(p['percent'])}٪ تخفیف اشتراک با کد ${String(p['code'])} تا ${String(p['days'])} روز.`, url: '/plans' }),
  payment_credited_wallet: (p: Record<string, unknown>) => ({ title: 'واریز به کیف پول', text: `طبیاد: مبلغ پرداخت شما (${String(p['toman'])} تومان) به کیف پولتان واریز شد و برای خرید بعدی قابل استفاده است.`, url: '/account' }),
  payment_credited_wallet_staff: (p: Record<string, unknown>) => ({ title: 'واریز خودکار به کیف پول', text: `طبیاد: پرداخت ${String(p['paymentId']).slice(0, 8)} (${String(p['toman'])} تومان) به کیف پول کاربر برگشت؛ دلیل: ${String(p['reason'])}.`, url: '/admin/payments' }),
  support_new_ticket: (p: Record<string, unknown>) => ({ title: 'تیکت جدید', text: `طبیاد: تیکت جدید «${String(p['subject']).slice(0, 40)}» ثبت شد.`, url: `/admin/support` }),
  payment_activation_failed: (p: Record<string, unknown>) => ({ title: 'خطای فعال‌سازی', text: `طبیاد: پرداخت ${String(p['paymentId']).slice(0, 8)} موفق بود ولی فعال‌سازی انجام نشد.`, url: `/admin/payments` }),
  payment_unanswered: (p: Record<string, unknown>) => ({ title: 'پرداخت بی‌پاسخ', text: `طبیاد: درگاه تا یک روز درباره پرداخت ${String(p['paymentId']).slice(0, 8)} پاسخ روشنی نداد؛ در پنل درگاه بررسی کنید.`, url: `/admin/payments` }),
} as const;
export type TemplateName = keyof typeof TEMPLATES;

/** Web push behind an interface (architecture row 13). */
export abstract class PushSender {
  abstract send(subscription: { endpoint: string; keys: unknown }, message: { title: string; text: string; url: string }): Promise<'ok' | 'gone'>;
}

/**
 * Standard Web Push with VAPID (RFC 8030/8292): Chrome/Android (FCM), Firefox,
 * Safari 16.4+ (installed PWA on iOS). Payload is encrypted end-to-end (aes128gcm).
 * Keys: `npx web-push generate-vapid-keys` → VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY.
 */
export class VapidPushSender extends PushSender {
  constructor(private readonly vapid: { subject: string; publicKey: string; privateKey: string }) {
    super();
  }

  async send(subscription: { endpoint: string; keys: unknown }, message: { title: string; text: string; url: string }) {
    try {
      await sendNotification(
        { endpoint: subscription.endpoint, keys: subscription.keys as { p256dh: string; auth: string } },
        JSON.stringify({ title: message.title, body: message.text, url: message.url }),
        { vapidDetails: this.vapid, TTL: 24 * 3600, urgency: 'normal', timeout: 10_000 },
      );
      return 'ok' as const;
    } catch (err) {
      // 404/410: the browser dropped the subscription; deactivate it. Other errors are retried by pg-boss.
      if (err instanceof WebPushError && (err.statusCode === 404 || err.statusCode === 410)) return 'gone' as const;
      throw err;
    }
  }
}

export class NoopPushSender extends PushSender {
  private readonly log = new Logger('NoopPush');
  async send(subscription: { endpoint: string }) {
    this.log.debug(`push skipped (not configured) for ${new URL(subscription.endpoint).host}`);
    return 'ok' as const;
  }
}

/** SMS is the primary channel, web push secondary, plus an in-app inbox (architecture row 13). */
@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly log = new Logger(NotificationsService.name);

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly jobs: JobsService,
    private readonly sms: SmsSender,
    private readonly push: PushSender,
    private readonly settings: SettingsService,
  ) {}

  onModuleInit() {
    this.jobs.handle(QUEUES.notificationSend, async (data) => {
      await this.deliver(String(data['notificationId']));
    });
    this.jobs.handle(QUEUES.subscriptionReminder, async () => {
      await this.remindExpiring();
    }, '0 6 * * *');
  }

  /** Records the notification per channel; SMS and push are delivered by the worker. */
  async notify(userId: string, template: TemplateName, payload: Record<string, unknown>, channels: Channel[] = ['in_app', 'sms']) {
    const rows = await this.db
      .insert(notifications)
      .values(channels.map((channel) => ({ userId, channel, template, payload, status: channel === 'in_app' ? ('sent' as const) : ('queued' as const), sentAt: channel === 'in_app' ? new Date() : null })))
      .returning({ id: notifications.id, channel: notifications.channel });
    for (const r of rows) if (r.channel !== 'in_app') await this.jobs.send(QUEUES.notificationSend, { notificationId: r.id }, { singletonKey: r.id });
    return rows;
  }

  /**
   * Alerts staff with any of `roles` (active accounts, at most 20). `key` makes it
   * idempotent: the same alert is not sent twice within a day.
   */
  async alertStaff(roles: (typeof userRoles.$inferSelect)['role'][], template: TemplateName, payload: Record<string, unknown> & { key: string }, channels: Channel[] = ['in_app', 'sms']) {
    const already = await this.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.template, template), sql`${notifications.payload}->>'key' = ${payload.key}`, gt(notifications.createdAt, new Date(Date.now() - 86_400_000))))
      .limit(1);
    if (already.length > 0) return 0;
    const staff = await this.db
      .selectDistinct({ id: users.id })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(inArray(userRoles.role, roles), eq(users.status, 'active')))
      .limit(20);
    for (const s of staff) await this.notify(s.id, template, payload, channels);
    if (staff.length === 0) this.log.warn(`no staff with roles ${roles.join(',')} for ${template}`);
    return staff.length;
  }

  /** Worker job; pg-boss calls it again after a failure, so a `failed` row is tried again too. */
  async deliver(notificationId: string): Promise<void> {
    const [n] = await this.db
      .select({ n: notifications, mobile: users.mobile })
      .from(notifications)
      .innerJoin(users, eq(users.id, notifications.userId))
      .where(eq(notifications.id, notificationId));
    if (!n || (n.n.status !== 'queued' && n.n.status !== 'failed')) return;
    const msg = TEMPLATES[n.n.template as TemplateName]((n.n.payload ?? {}) as Record<string, unknown>);
    try {
      if (n.n.channel === 'sms') {
        await this.sms.sendText(n.mobile, msg.text);
      } else if (n.n.channel === 'web_push') {
        const subs = await this.db.select().from(pushSubscriptions).where(and(eq(pushSubscriptions.userId, n.n.userId), eq(pushSubscriptions.isActive, true)));
        let delivered = 0;
        let lastError: unknown;
        for (const s of subs) {
          try {
            if ((await this.push.send(s, msg)) === 'gone') await this.db.update(pushSubscriptions).set({ isActive: false }).where(eq(pushSubscriptions.id, s.id));
            else delivered++;
          } catch (e) {
            lastError = e;
          }
        }
        // Retry only when no device got it, so the others do not see it twice.
        if (lastError && delivered === 0) throw lastError;
      }
      await this.db.update(notifications).set({ status: 'sent', sentAt: new Date(), error: null }).where(eq(notifications.id, notificationId));
    } catch (e) {
      await this.db.update(notifications).set({ status: 'failed', error: String((e as Error).message).slice(0, 500) }).where(eq(notifications.id, notificationId));
      throw e;
    }
  }

  inbox(userId: string) {
    return this.db
      .select({ id: notifications.id, template: notifications.template, payload: notifications.payload, createdAt: notifications.createdAt, readAt: notifications.readAt })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), eq(notifications.channel, 'in_app')))
      .orderBy(desc(notifications.createdAt))
      .limit(100)
      .then((rows) => rows.map((r) => ({ ...r, ...TEMPLATES[r.template as TemplateName]((r.payload ?? {}) as Record<string, unknown>) })));
  }

  async markRead(userId: string, id: string) {
    await this.db
      .update(notifications)
      .set({ readAt: new Date(), status: 'read' })
      .where(and(eq(notifications.id, id), eq(notifications.userId, userId), isNull(notifications.readAt)));
    return { ok: true };
  }

  async subscribePush(userId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }) {
    await this.db
      .insert(pushSubscriptions)
      .values({ userId, endpoint: sub.endpoint, keys: sub.keys })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, keys: sub.keys, isActive: true } });
    return { ok: true };
  }

  async unsubscribePush(userId: string, endpoint: string) {
    await this.db.update(pushSubscriptions).set({ isActive: false }).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
    return { ok: true };
  }

  /**
   * Daily (PAY-02): users whose access ends within `renewalReminderDays` and who
   * have no later period get one reminder (not repeated in that window). Trials included.
   */
  async remindExpiring(): Promise<number> {
    const days = (await this.settings.get()).renewalReminderDays;
    if (days <= 0) return 0;
    const due = await this.db.execute<{ user_id: string; ends_at: Date }>(sql`
      SELECT p.user_id, max(p.ends_at) AS ends_at FROM subscription_periods p
      WHERE p.revoked_at IS NULL AND p.ends_at > now() AND p.ends_at <= now() + make_interval(days => ${days})
        AND NOT EXISTS (SELECT 1 FROM subscription_periods q WHERE q.user_id = p.user_id AND q.revoked_at IS NULL AND q.ends_at > p.ends_at)
      GROUP BY p.user_id`);
    const ids = due.rows.map((r) => r.user_id);
    if (ids.length === 0) return 0;
    const recent = await this.db
      .select({ userId: notifications.userId })
      .from(notifications)
      .where(and(inArray(notifications.userId, ids), eq(notifications.template, 'subscription_expiring'), gt(notifications.createdAt, new Date(Date.now() - (days + 1) * 86_400_000))));
    const skip = new Set(recent.map((r) => r.userId));
    let sent = 0;
    for (const r of due.rows) {
      if (skip.has(r.user_id)) continue;
      const left = Math.max(1, Math.ceil((new Date(r.ends_at).getTime() - Date.now()) / 86_400_000));
      await this.notify(r.user_id, 'subscription_expiring', { days: left }, ['in_app', 'sms', 'web_push']);
      sent++;
    }
    this.log.log(`expiry reminders queued: ${sent}`);
    return sent;
  }
}
