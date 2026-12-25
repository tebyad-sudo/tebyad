import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { SettingsService } from '../src/modules/settings/settings.service.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

describe('admin settings (e2e)', () => {
  let app: INestApplication;
  let db: Db;
  let boss: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Db>(DB);
    boss = (await loginAsAdmin(app, ['super_admin'])).token;
  });
  afterAll(async () => {
    await db.execute(sql`DELETE FROM app_settings`);
    app.get(SettingsService).invalidate();
    await app.close();
  });

  const trialCount = async (userId: string) =>
    (await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM subscription_periods WHERE user_id = ${userId} AND source = 'trial'`)).rows[0]!.n;

  it('defaults come from env; only super admins can read or change them', async () => {
    const res = await http().get('/api/admin/settings').set(bearer(boss)).expect(200);
    expect(res.body).toMatchObject({ trialDays: 3, legacyUsersGetTrial: false, profileGiftRial: '500000', walletTopupMaxRial: null });
    const support = (await loginAsAdmin(app, ['support_agent'])).token;
    await http().get('/api/admin/settings').set(bearer(support)).expect(403);
    await http().put('/api/admin/settings').set(bearer(boss)).send({ trialDays: -1 }).expect(400);
    await http().put('/api/admin/settings').set(bearer(boss)).send({ unknownKey: 1 }).expect(400);
  });

  it('people from the previous system get no trial; others get trialDays', async () => {
    const legacyMobile = fakeMobile();
    const [batch] = (await db.execute<{ id: string }>(sql`INSERT INTO legacy_import_batches (file_name, file_sha256) VALUES ('fake', 'fake') RETURNING id`)).rows;
    await db.execute(sql`INSERT INTO legacy_users (batch_id, legacy_id, mobile, raw) VALUES (${batch!.id}, ${randomUUID()}, ${legacyMobile}, '{}'::jsonb)`);
    const legacy = (await login(app, legacyMobile)).body;
    expect(await trialCount(legacy.user.id)).toBe(0);

    await http().put('/api/admin/settings').set(bearer(boss)).send({ trialDays: 7 }).expect(200);
    const fresh = (await login(app, fakeMobile())).body;
    const ends = await db.execute<{ days: number }>(
      sql`SELECT round(extract(epoch FROM ends_at - starts_at) / 86400)::int AS days FROM subscription_periods WHERE user_id = ${fresh.user.id} AND source = 'trial'`,
    );
    expect(ends.rows[0]!.days).toBe(7);
    const audit = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'settings.update'`);
    expect(audit.rows[0]!.n).toBeGreaterThan(0);
  });

  it('wallet top-up has no upper limit by default; the minimum still applies', async () => {
    const user = (await login(app, fakeMobile())).body.token as string;
    const key = () => randomUUID();
    await http().post('/api/payments/checkout').set(bearer(user)).set('Idempotency-Key', key()).send({ purpose: 'wallet_topup', amountRial: '900000000000' }).expect(201);
    const low = await http().post('/api/payments/checkout').set(bearer(user)).set('Idempotency-Key', key()).send({ purpose: 'wallet_topup', amountRial: '10' }).expect(400);
    expect(low.body.code).toBe('TOPUP_AMOUNT_OUT_OF_RANGE');
    await http().put('/api/admin/settings').set(bearer(boss)).send({ walletTopupMaxRial: '2000000' }).expect(200);
    await http().post('/api/payments/checkout').set(bearer(user)).set('Idempotency-Key', key()).send({ purpose: 'wallet_topup', amountRial: '3000000' }).expect(400);
    await http().put('/api/admin/settings').set(bearer(boss)).send({ walletTopupMaxRial: null }).expect(200);
  });
});
