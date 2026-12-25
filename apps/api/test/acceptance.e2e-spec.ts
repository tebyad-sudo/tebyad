import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { userCode } from '../src/modules/account/user-code.js';
import { NO_ANSWER } from '../src/modules/assistant/assistant.service.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

/**
 * Acceptance matrix of the reference spec (§11). Each `it` names its criterion. Criteria
 * proven in depth elsewhere point there (see docs/engineering/test-matrix.md); this file
 * holds the checks that had no test of their own. Fake data only.
 */
describe('acceptance matrix §11 (e2e)', () => {
  let app: INestApplication;
  let db: Db;
  const http = () => request(app.getHttpServer());
  beforeAll(async () => {
    // The model is never called when no source matches (CLIN-03); it only has to be configured.
    const prev = process.env.LLM_BASE_URL;
    process.env.LLM_BASE_URL = 'http://127.0.0.1:9';
    app = await createTestApp();
    if (prev === undefined) delete process.env.LLM_BASE_URL;
    else process.env.LLM_BASE_URL = prev;
    db = app.get<Db>(DB);
  });
  afterAll(async () => app.close());

  it('AUTH-01: first login needs only mobile + OTP, gives a 3-day trial and a fixed unique code', async () => {
    const mobile = fakeMobile();
    const r = await login(app, mobile);
    const token = r.body.token as string;
    const me = (await http().get('/api/me').set(bearer(token)).expect(200)).body;
    expect(me.firstName ?? null).toBeNull();
    expect(me.access.active).toBe(true);
    const days = (new Date(me.access.endsAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(2.9);
    expect(days).toBeLessThanOrEqual(3.01);
    const c1 = (await http().get('/api/me/code').set(bearer(token)).expect(200)).body.code as string;
    expect(c1).toMatch(/^TB-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(c1).toBe(userCode(r.body.user.id));
    // the profile can change, the code cannot
    await http().patch('/api/me').set(bearer(token)).send({ firstName: 'نام', lastName: 'نمونه', academicLevel: 'دانشجو' }).expect(200);
    expect((await http().get('/api/me/code').set(bearer(token)).expect(200)).body.code).toBe(c1);
  });

  it('PAY-01: after losing the old number, support finds the account by its code and moves it; the subscription comes along', async () => {
    const oldMobile = fakeMobile();
    const r = await login(app, oldMobile);
    const oldToken = r.body.token as string;
    const userId = r.body.user.id as string;
    const before = (await http().get('/api/me').set(bearer(oldToken))).body.access.endsAt as string;
    const code = userCode(userId);

    const support = await loginAsAdmin(app, ['support_agent']);
    await http().get(`/api/admin/users/by-code/${code}`).set(bearer(r.body.token)).expect(403);
    await http().get('/api/admin/users/by-code/not-a-code').set(bearer(support.token)).expect(400);
    await http().get('/api/admin/users/by-code/TB-0000-0000-0000').set(bearer(support.token)).expect(404);
    // lower case and without dashes work too
    const found = (await http().get(`/api/admin/users/by-code/${code.toLowerCase().replace(/-/g, '')}`).set(bearer(support.token)).expect(200)).body;
    expect(found).toMatchObject({ id: userId, mobile: oldMobile, code });

    const taken = fakeMobile();
    await login(app, taken);
    expect((await http().post(`/api/admin/users/${userId}/mobile`).set(bearer(support.token)).send({ mobile: taken }).expect(409)).body.code).toBe('MOBILE_TAKEN');
    const fresh = fakeMobile();
    await http().post(`/api/admin/users/${userId}/mobile`).set(bearer(support.token)).send({ mobile: fresh }).expect(200);

    await http().get('/api/me').set(bearer(oldToken)).expect(401); // the old phone is signed out
    const again = await login(app, fresh);
    expect(again.body.user.id).toBe(userId);
    expect((await http().get('/api/me').set(bearer(again.body.token))).body.access.endsAt).toBe(before);
    const audit = await db.execute<{ action: string }>(sql`SELECT action FROM audit_logs WHERE entity_id = ${userId} AND action LIKE 'user.%' ORDER BY id`);
    expect(audit.rows.map((a) => a.action)).toEqual(['user.lookup_by_code', 'user.mobile_change_by_staff']) // failed lookups name no account;
  });

  it('CLIN-03: with nothing in Tebyad sources the assistant answers exactly «اطلاعات کافی در منابع طبیاد یافت نشد»', async () => {
    expect(NO_ANSWER).toBe('اطلاعات کافی در منابع طبیاد یافت نشد');
    const r = await login(app, fakeMobile());
    const token = r.body.token as string;
    await http().patch('/api/me').set(bearer(token)).send({ firstName: 'نام', lastName: 'نمونه', academicLevel: 'دانشجو' }).expect(200);
    const res = await http().post('/api/assistant/ask').set(bearer(token)).send({ question: 'زخفضقثصیبلا موضوعی که هیچ مقاله‌ای ندارد' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ answer: NO_ANSWER, grounded: false, sources: [] });
  });

  it('ADM-01: technical and content admins never see financial figures', async () => {
    for (const role of ['tech_admin', 'content_admin']) {
      const a = await loginAsAdmin(app, [role]);
      const d = (await http().get('/api/admin/kpis').set(bearer(a.token)).expect(200)).body;
      expect(Object.keys(d.sections)).not.toContain('finance');
      expect(Object.keys(d.sections)).not.toContain('marketing');
      await http().get('/api/admin/payments').set(bearer(a.token)).expect(403);
      await http().get('/api/admin/finance/manual-entries').set(bearer(a.token)).expect(403);
    }
  });
});
