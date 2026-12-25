import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { RenewalFunnelService } from '../src/modules/notifications/renewal-funnel.service.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { UsersService } from '../src/modules/users/users.service.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

/** Renewal funnel (PAY-02): reminder, personal renewal / win-back codes, 3-hour grace. */
describe('renewal funnel (e2e)', () => {
  let app: INestApplication;
  let db: Db;
  let planId: string;
  let finance: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Db>(DB);
    finance = (await loginAsAdmin(app, ['finance_admin'])).token;
    const plan = await http()
      .post('/api/admin/plans')
      .set(bearer(finance))
      .send({ code: `renew-${Date.now()}`, title: 'پلن تمدید', durationDays: 30, priceRial: '1000000' })
      .expect(201);
    planId = plan.body.id;
  });
  afterAll(async () => app.close());

  /** A user whose only period is a paid one ending at `endsAt` (SQL interval from now). */
  async function paidUser(endsIn: string) {
    const res = await login(app, fakeMobile());
    const userId = res.body.user.id as string;
    await db.execute(sql`DELETE FROM subscription_periods WHERE user_id = ${userId}`);
    await db.execute(sql`INSERT INTO subscription_periods (user_id, source, starts_at, ends_at)
      VALUES (${userId}, 'purchase', now() - interval '30 days', now() + ${endsIn}::interval)`);
    return { userId, token: res.body.token as string };
  }

  const codesOf = (userId: string, origin: string) =>
    db.execute<{ code: string; percent_off: number; scope: string; max_uses: number }>(
      sql`SELECT code, percent_off, scope, max_uses FROM discount_codes WHERE user_id = ${userId} AND origin = ${origin}`,
    );

  it('reminds within 5 days, once', async () => {
    const u = await paidUser('4 days 12 hours');
    const svc = app.get(NotificationsService);
    await svc.remindExpiring();
    await svc.remindExpiring();
    const n = await db.execute<{ c: number; days: string }>(
      sql`SELECT count(*)::int AS c, max(payload->>'days') AS days FROM notifications WHERE user_id = ${u.userId} AND template = 'subscription_expiring' AND channel = 'in_app'`,
    );
    expect(n.rows[0]).toEqual({ c: 1, days: '5' });
  });

  it('issues one personal 20% renewal code 3 days before the end; only that user can use it', async () => {
    const early = await paidUser('5 days');
    const u = await paidUser('2 days 20 hours');
    const funnel = app.get(RenewalFunnelService);
    await funnel.run();
    await funnel.run();
    expect((await codesOf(early.userId, 'renewal')).rows).toHaveLength(0);
    const codes = (await codesOf(u.userId, 'renewal')).rows;
    expect(codes).toHaveLength(1);
    expect(codes[0]).toMatchObject({ percent_off: 20, scope: 'subscription', max_uses: 1 });
    expect(codes[0]!.code).toMatch(/^RN[A-Z2-9]{8}$/);
    const sms = await db.execute<{ c: number }>(sql`SELECT count(*)::int AS c FROM notifications WHERE user_id = ${u.userId} AND template = 'renewal_offer' AND channel = 'sms'`);
    expect(sms.rows[0]!.c).toBe(1);

    const stranger = (await login(app, fakeMobile())).body.token as string;
    const bad = await http().post('/api/payments/checkout').set(bearer(stranger)).set('Idempotency-Key', randomUUID()).send({ purpose: 'subscription', planId, discountCode: codes[0]!.code }).expect(400);
    expect(bad.body.code).toBe('DISCOUNT_INVALID');
    const ok = await http().post('/api/payments/checkout').set(bearer(u.token)).set('Idempotency-Key', randomUUID()).send({ purpose: 'subscription', planId, discountCode: codes[0]!.code }).expect(201);
    expect(ok.body).toMatchObject({ discountRial: '200000', payableRial: '800000' });

    // Personal codes stay out of the admin list; the funnel report counts them.
    const list = await http().get('/api/admin/discount-codes').set(bearer(finance)).expect(200);
    expect(list.body.some((d: { code: string }) => d.code === codes[0]!.code)).toBe(false);
    const stats = await http().get('/api/admin/renewal-funnel').set(bearer(finance)).expect(200);
    expect(stats.body.renewal.issued).toBeGreaterThanOrEqual(1);
  });

  it('issues a 50% win-back code 3 days after the end; percent comes from settings', async () => {
    const u = await paidUser('-3 days -2 hours');
    const back = await paidUser('-1 day');
    const funnel = app.get(RenewalFunnelService);
    await funnel.run();
    expect((await codesOf(back.userId, 'winback')).rows).toHaveLength(0);
    expect((await codesOf(u.userId, 'winback')).rows[0]).toMatchObject({ percent_off: 50 });
    await funnel.run();
    expect((await codesOf(u.userId, 'winback')).rows).toHaveLength(1);
  });

  it('keeps access for 3 hours after the end only if the user was in the app at the end', async () => {
    const users = app.get(UsersService);
    const inApp = await paidUser('-1 hour');
    await db.execute(sql`UPDATE sessions SET last_seen_at = now() - interval '70 minutes' WHERE user_id = ${inApp.userId}`);
    const access = await users.currentAccess(inApp.userId);
    expect(access).toMatchObject({ active: true, grace: true });
    expect(access.endsAt!.getTime() - Date.now()).toBeGreaterThan(1.9 * 3_600_000);

    const away = await paidUser('-1 hour');
    await db.execute(sql`UPDATE sessions SET last_seen_at = now() - interval '5 hours' WHERE user_id = ${away.userId}`);
    expect(await users.currentAccess(away.userId)).toMatchObject({ active: false });

    const late = await paidUser('-4 hours');
    await db.execute(sql`UPDATE sessions SET last_seen_at = now() - interval '4 hours' WHERE user_id = ${late.userId}`);
    expect(await users.currentAccess(late.userId)).toMatchObject({ active: false });
  });
});
