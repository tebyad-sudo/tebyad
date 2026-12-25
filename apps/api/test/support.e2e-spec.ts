import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { ConsoleSmsProvider } from '../src/modules/auth/sms.js';
import { CleanupService } from '../src/modules/maintenance/maintenance.module.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

describe('support & notifications (e2e)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => app.close());

  it('ticket conversation; staff reply notifies by SMS and in-app; other users cannot read it', async () => {
    const mobile = fakeMobile();
    const user = (await login(app, mobile)).body.token as string;
    const staff = (await loginAsAdmin(app, ['support_agent'])).token;

    const t = await http().post('/api/support/tickets').set(bearer(user)).send({ subject: 'مشکل پرداخت', category: 'payment', body: 'سلام <b>کمک</b>' }).expect(201);
    expect(t.body.status).toBe('waiting_staff');
    const other = (await login(app, fakeMobile())).body.token as string;
    await http().get(`/api/support/tickets/${t.body.id}`).set(bearer(other)).expect(404);
    await http().get('/api/admin/support/tickets').set(bearer(user)).expect(403);

    const queue = await http().get('/api/admin/support/tickets').query({ status: 'waiting_staff' }).set(bearer(staff)).expect(200);
    expect(queue.body.some((x: { id: string }) => x.id === t.body.id)).toBe(true);

    await http().post(`/api/admin/support/tickets/${t.body.id}/messages`).set(bearer(staff)).send({ body: 'بررسی شد.' }).expect(201);
    const mine = await http().get(`/api/support/tickets/${t.body.id}`).set(bearer(user)).expect(200);
    expect(mine.body.status).toBe('waiting_user');
    expect(mine.body.messages.map((m: { body: string; isStaff: boolean }) => [m.body, m.isStaff])).toEqual([
      ['سلام کمک', false],
      ['بررسی شد.', true],
    ]);

    const inbox = await http().get('/api/me/notifications').set(bearer(user)).expect(200);
    expect(inbox.body[0]).toMatchObject({ template: 'ticket_reply', title: 'پاسخ پشتیبانی' });
    await http().post(`/api/me/notifications/${inbox.body[0].id}/read`).set(bearer(user)).expect(200);

    // JOBS_MODE=off: deliver the queued SMS inline
    const db = app.get<Db>(DB);
    const queued = await db.execute<{ id: string }>(sql`SELECT id FROM notifications WHERE channel = 'sms' AND status = 'queued' AND template = 'ticket_reply' AND payload->>'ticketId' = ${t.body.id}`);
    await app.get(NotificationsService).deliver(queued.rows[0]!.id);
    expect(ConsoleSmsProvider.texts.get(mobile)).toContain('مشکل پرداخت');

    await http().post(`/api/support/tickets/${t.body.id}/close`).set(bearer(user)).expect(201);
    await http().post(`/api/support/tickets/${t.body.id}/messages`).set(bearer(user)).send({ body: 'دوباره' }).expect(409);
  });

  it('push subscription accepts https endpoints only', async () => {
    const user = (await login(app, fakeMobile())).body.token as string;
    const keys = { p256dh: 'BPk', auth: 'x' };
    await http().post('/api/me/push-subscriptions').set(bearer(user)).send({ endpoint: 'http://push.example/1', keys }).expect(400);
    await http().post('/api/me/push-subscriptions').set(bearer(user)).send({ endpoint: `https://push.example/${Date.now()}`, keys }).expect(200);
  });

  it('expiry reminder is sent once; cleanup removes old OTP records', async () => {
    const res = await login(app, fakeMobile());
    const db = app.get<Db>(DB);
    await db.execute(sql`UPDATE subscription_periods SET ends_at = now() + interval '60 hours' WHERE user_id = ${res.body.user.id}`);
    const svc = app.get(NotificationsService);
    expect(await svc.remindExpiring()).toBeGreaterThanOrEqual(1);
    await svc.remindExpiring();
    const n = await db.execute<{ c: number }>(sql`SELECT count(*)::int AS c FROM notifications WHERE user_id = ${res.body.user.id} AND template = 'subscription_expiring' AND channel = 'in_app'`);
    expect(n.rows[0]!.c).toBe(1);

    await db.execute(sql`UPDATE otp_requests SET created_at = now() - interval '3 days' WHERE mobile = ${res.body.user.mobile}`);
    const r = await app.get(CleanupService).run();
    expect(r.otpRequests).toBeGreaterThanOrEqual(1);
  });
});
