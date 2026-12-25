import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { ConsoleSmsProvider } from '../src/modules/auth/sms.js';
import { CatalogService } from '../src/modules/catalog/catalog.service.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

/** 0.8.0: items of the reference spec re-check (exam categories, study desk, profile, search, KPIs, RBAC). Fake data only. */
describe('reference spec gaps 0.8 (e2e)', () => {
  let app: INestApplication;
  let db: Db;
  const http = () => request(app.getHttpServer());
  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Db>(DB);
  });
  afterAll(async () => app.close());

  it('exams carry a category, a period for national exams and a topic for authored ones', async () => {
    const admin = await loginAsAdmin(app, ['content_admin']);
    const lesson = await http().post('/api/admin/lessons').set(bearer(admin.token)).send({ title: `مبحث ${randomUUID().slice(0, 6)}` }).expect(201);
    const national = await http()
      .post('/api/admin/exams')
      .set(bearer(admin.token))
      .send({ title: 'دستیاری دوره ۵۰', source: 'national', category: 'residency', period: 50, year: 1403, isPublished: true })
      .expect(201);
    await http()
      .post('/api/admin/exams')
      .set(bearer(admin.token))
      .send({ title: 'آزمون تألیفی قلب', source: 'authored', category: 'residency', topicLessonId: lesson.body.id, isPublished: true })
      .expect(201);
    await http().post('/api/admin/exams').set(bearer(admin.token)).send({ title: 'بد', source: 'national', category: 'nope' }).expect(400);
    const list = (await http().get('/api/exams').set(bearer(admin.token)).expect(200)).body as { id: string; category: string; period: number | null; topic: string | null; title: string }[];
    const n = list.find((e) => e.id === national.body.id)!;
    expect(n).toMatchObject({ category: 'residency', period: 50 });
    expect(list.find((e) => e.title === 'آزمون تألیفی قلب')!.topic).toBe(lesson.body.title);
  });

  it('study desk, inbox and certificates are per user and need sign-in', async () => {
    await http().get('/api/me/desk').expect(401);
    const user = await login(app, fakeMobile());
    const token = user.body.token as string;
    const desk = (await http().get('/api/me/desk').set(bearer(token)).expect(200)).body;
    expect(desk).toMatchObject({ bookmarks: [], courses: [], flashcards: [], exams: [] });
    expect(Array.isArray((await http().get('/api/me/inbox').set(bearer(token)).expect(200)).body)).toBe(true);
    expect((await http().get('/api/me/certificates').set(bearer(token)).expect(200)).body).toEqual([]);
  });

  it('change mobile: OTP to the new number, taken and same numbers refused, audited', async () => {
    const oldMobile = fakeMobile();
    const user = await login(app, oldMobile);
    const token = user.body.token as string;
    await http().post('/api/me/mobile/request').set(bearer(token)).send({ mobile: oldMobile }).expect(400);
    const other = fakeMobile();
    await login(app, other);
    expect((await http().post('/api/me/mobile/request').set(bearer(token)).send({ mobile: other }).expect(409)).body.code).toBe('MOBILE_TAKEN');

    const fresh = fakeMobile();
    await http().post('/api/me/mobile/request').set(bearer(token)).send({ mobile: fresh }).expect(202);
    const code = ConsoleSmsProvider.outbox.get(fresh)!;
    expect(code).toHaveLength(5);
    await http().post('/api/me/mobile/confirm').set(bearer(token)).send({ mobile: fresh, code: code === '00000' ? '11111' : '00000' }).expect(400);
    await http().post('/api/me/mobile/confirm').set(bearer(token)).send({ mobile: fresh, code }).expect(200);
    expect((await http().get('/api/me').set(bearer(token)).expect(200)).body.mobile).toBe(fresh);
    const audit = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'user.mobile_change' AND actor_user_id = ${user.body.user.id}`);
    expect(audit.rows[0]!.n).toBe(1);
  });

  it('section search finds published library items by Persian text, title matches first', async () => {
    const tag = `زخم${randomUUID().slice(0, 4)}`;
    await db.execute(sql`INSERT INTO products (kind, slug, title, summary, is_published) VALUES
      ('course', ${`s1-${tag}`}, ${'مقدمه'}, ${`درباره ${tag}`}, true),
      ('course', ${`s2-${tag}`}, ${`دوره ${tag}`}, null, true),
      ('course', ${`s3-${tag}`}, ${`پیش‌نویس ${tag}`}, null, false)`);
    app.get(CatalogService).invalidate();
    const hits = (await http().get(`/api/section-search?section=library&q=${encodeURIComponent(tag)}`).expect(200)).body as { slug: string }[];
    expect(hits.map((h) => h.slug)).toEqual([`s2-${tag}`, `s1-${tag}`]);
    await http().get('/api/section-search?section=library&q=a').expect(400);
  });

  it('tech_admin may manage content; a refused admin route is logged as an RBAC violation', async () => {
    const tech = await loginAsAdmin(app, ['tech_admin']);
    await http().post('/api/admin/lessons').set(bearer(tech.token)).send({ title: `مبحث فنی ${randomUUID().slice(0, 6)}` }).expect(201);
    const support = await loginAsAdmin(app, ['support_agent']);
    await http().get('/api/admin/plans').set(bearer(support.token)).expect(403);
    const r = await db.execute<{ entity_id: string }>(sql`SELECT entity_id FROM audit_logs WHERE action = 'rbac.denied' AND actor_user_id = ${support.userId}`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.entity_id).toMatch(/^GET .*admin\/plans/);
  });

  it('KPI dashboard: LTV, LTV/CAC, course completion, ops section and breakdowns', async () => {
    const boss = await loginAsAdmin(app, ['super_admin']);
    const d = (await http().get('/api/admin/kpis?days=30').set(bearer(boss.token)).expect(200)).body;
    const keys = (s: string) => (d.sections[s] as { key: string }[]).map((k) => k.key);
    expect(keys('finance')).toEqual(expect.arrayContaining(['ltv', 'avg_subscription_price', 'subscriptions_sold']));
    expect(keys('marketing')).toContain('ltv_cac');
    expect(keys('product')).toContain('course_completion');
    expect(keys('support')).toContain('bug_referral_rate');
    expect(keys('ops')).toEqual(['publishing_velocity', 'post_publish_edit_rate', 'mobile_change_success', 'rbac_violations']);
    expect((d.breakdowns.product as { key: string }[]).map((b) => b.key)).toEqual(['dau_major', 'dau_university', 'answers_lesson', 'zero_terms']);
    const tech = await loginAsAdmin(app, ['tech_admin']);
    const t = (await http().get('/api/admin/kpis').set(bearer(tech.token)).expect(200)).body;
    expect(Object.keys(t.sections).sort()).toEqual(['ops', 'tech']);
  });
});
