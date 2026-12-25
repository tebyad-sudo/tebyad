import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db, PG_POOL } from '../src/db/database.module.js';
import { totpCode } from '../src/modules/admin/totp.js';
import { PgThrottlerStorage } from '../src/modules/ratelimit/pg-throttler-storage.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

// This suite tests the second factor itself, so it is on here (off in the other suites).
process.env.ADMIN_MFA_ROLES = 'super_admin,finance_admin';

describe('admin security (e2e)', () => {
  let app: INestApplication;
  let db: Db;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Db>(DB);
  });
  afterAll(async () => {
    await app.close();
  });

  it('finance admin must enroll TOTP, then verify per session; codes cannot be replayed; lockout after 5 failures', async () => {
    const admin = await loginAsAdmin(app, ['finance_admin']);
    const blocked = await http().get('/api/admin/plans').set(bearer(admin.token)).expect(403);
    expect(blocked.body.code).toBe('MFA_ENROLLMENT_REQUIRED');

    const enroll = await http().post('/api/admin/mfa/enroll').set(bearer(admin.token)).expect(200);
    expect(enroll.body.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
    expect(enroll.body.qrSvg).toContain('<svg');
    const secret = enroll.body.secret as string;
    const [stored] = (await db.execute<{ secret_enc: string }>(sql`SELECT secret_enc FROM admin_mfa WHERE user_id = ${admin.userId}`)).rows;
    expect(stored!.secret_enc).not.toContain(secret);

    await http().post('/api/admin/mfa/confirm').set(bearer(admin.token)).send({ code: '000000' === totpCode(secret) ? '111111' : '000000' }).expect(400);
    const code = totpCode(secret);
    const confirmed = await http().post('/api/admin/mfa/confirm').set(bearer(admin.token)).send({ code }).expect(200);
    expect(confirmed.body.recoveryCodes).toHaveLength(10);
    await http().get('/api/admin/plans').set(bearer(admin.token)).expect(200);
    await http().post('/api/admin/mfa/enroll').set(bearer(admin.token)).expect(409);

    // Another session of the same admin must verify again.
    const mobile = (await db.execute<{ mobile: string }>(sql`SELECT mobile FROM users WHERE id = ${admin.userId}`)).rows[0]!.mobile;
    const second = (await login(app, mobile)).body.token as string;
    const need = await http().get('/api/admin/plans').set(bearer(second)).expect(403);
    expect(need.body.code).toBe('MFA_REQUIRED');
    // The code already used to confirm cannot be replayed.
    await http().post('/api/admin/mfa/verify').set(bearer(second)).send({ code }).expect(400);
    // Next 30-second step is accepted (clock drift window).
    await http().post('/api/admin/mfa/verify').set(bearer(second)).send({ code: totpCode(secret, Date.now() + 30_000) }).expect(200);
    await http().get('/api/admin/plans').set(bearer(second)).expect(200);

    // Brute force: 5 wrong codes lock verification, even for a correct code.
    await db.execute(sql`UPDATE sessions SET revoked_at = now() WHERE user_id = ${admin.userId}`);
    const third = (await login(app, mobile)).body.token as string;
    for (let i = 0; i < 5; i++) await http().post('/api/admin/mfa/verify').set(bearer(third)).send({ code: '12345x' }).expect(400);
    const locked = await http().post('/api/admin/mfa/verify').set(bearer(third)).send({ code: confirmed.body.recoveryCodes[0] }).expect(429);
    expect(locked.body.code).toBe('MFA_LOCKED');

    // After the lock ends, a recovery code works once.
    await db.execute(sql`UPDATE admin_mfa SET locked_until = now() - interval '1 second' WHERE user_id = ${admin.userId}`);
    const rec = await http().post('/api/admin/mfa/verify').set(bearer(third)).send({ code: confirmed.body.recoveryCodes[0] }).expect(200);
    expect(rec.body.usedRecoveryCode).toBe(true);
    await db.execute(sql`UPDATE sessions SET mfa_verified_at = NULL WHERE user_id = ${admin.userId}`);
    await http().post('/api/admin/mfa/verify').set(bearer(third)).send({ code: confirmed.body.recoveryCodes[0] }).expect(400);
    const status = await http().get('/api/admin/mfa').set(bearer(third)).expect(200);
    expect(status.body).toMatchObject({ required: true, enrolled: true, sessionVerified: false, recoveryCodesLeft: 9 });
  });

  it('roles not in ADMIN_MFA_ROLES skip the second factor; non-admins cannot use MFA endpoints', async () => {
    const content = await loginAsAdmin(app, ['content_admin']);
    await http().get('/api/admin/courses').set(bearer(content.token)).expect(200);
    const user = (await login(app, fakeMobile())).body.token as string;
    await http().post('/api/admin/mfa/enroll').set(bearer(user)).expect(403);
  });

  it('super admin manages roles and account status; everything is audited', async () => {
    const boss = await loginAsAdmin(app, ['super_admin']);
    await db.execute(sql`UPDATE sessions SET mfa_verified_at = now() WHERE user_id = ${boss.userId}`);
    const target = await login(app, fakeMobile());
    const targetId = target.body.user.id as string;

    const found = await http().get('/api/admin/users').query({ q: target.body.user.mobile.slice(0, 9) }).set(bearer(boss.token)).expect(200);
    expect(found.body.items.some((u: { id: string }) => u.id === targetId)).toBe(true);

    const set = await http().put(`/api/admin/users/${targetId}/roles`).set(bearer(boss.token)).send({ roles: ['support_agent', 'content_admin', 'support_agent'] }).expect(200);
    expect(set.body.roles).toEqual(['content_admin', 'support_agent']);
    const detail = await http().get(`/api/admin/users/${targetId}`).set(bearer(boss.token)).expect(200);
    expect(detail.body).toMatchObject({ roles: expect.arrayContaining(['support_agent']), status: 'active', mfaEnrolled: false });
    expect(detail.body.sessions).toHaveLength(1);

    const self = await http().put(`/api/admin/users/${boss.userId}/roles`).set(bearer(boss.token)).send({ roles: [] }).expect(400);
    expect(self.body.code).toBe('CANNOT_DEMOTE_SELF');

    // Non-super admins cannot change roles.
    await http().put(`/api/admin/users/${boss.userId}/roles`).set(bearer(target.body.token)).send({ roles: ['super_admin'] }).expect(403);

    await http().post(`/api/admin/users/${targetId}/status`).set(bearer(boss.token)).send({ active: false, reason: 'آزمون غیرفعال‌سازی' }).expect(200);
    await http().get('/api/me').set(bearer(target.body.token)).expect(401);
    await http().post(`/api/admin/users/${targetId}/status`).set(bearer(boss.token)).send({ active: true, reason: 'بازگشت' }).expect(200);

    const audit = await http().get('/api/admin/audit-logs').query({ entityType: 'user', entityId: targetId }).set(bearer(boss.token)).expect(200);
    expect(audit.body.items.map((r: { action: string }) => r.action)).toEqual(['user.activate', 'user.deactivate', 'user.roles_set']);
  });

  it('shared Postgres rate-limit store: fixed window, block, then reset', async () => {
    const store = new PgThrottlerStorage(app.get<Pool>(PG_POOL));
    const key = `test-${Math.random()}`;
    const hits = [];
    for (let i = 0; i < 4; i++) hits.push(await store.increment(key, 60_000, 3, 0, 'default'));
    expect(hits.map((h) => h.totalHits)).toEqual([1, 2, 3, 4]);
    expect(hits.map((h) => h.isBlocked)).toEqual([false, false, false, true]);
    expect(hits[3]!.timeToBlockExpire).toBeGreaterThan(50);

    const short = `test-${Math.random()}`;
    await store.increment(short, 100, 1, 100, 'default');
    expect((await store.increment(short, 100, 1, 100, 'default')).isBlocked).toBe(true);
    await new Promise((r) => setTimeout(r, 250));
    const after = await store.increment(short, 100, 1, 100, 'default');
    expect(after).toMatchObject({ totalHits: 1, isBlocked: false });
  });
});
