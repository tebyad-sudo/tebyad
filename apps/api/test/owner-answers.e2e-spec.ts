import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { readSheet } from 'read-excel-file/node';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { CatalogService } from '../src/modules/catalog/catalog.service.js';
import { LoyaltyService } from '../src/modules/loyalty/loyalty.module.js';
import { PaymentsService, RECOVERY_WINDOW_MS } from '../src/modules/payments/payments.service.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

/** Owner's answers of 2026-12-25 (DEC-079..085). Fake data only. */
describe('owner answers 12-25: payment recovery, loyalty tiers, xlsx exports, relative pass mark (e2e)', () => {
  let app: INestApplication;
  let db: Db;
  let finance: { token: string; userId: string };
  let boss: { token: string; userId: string };
  let planId: string;
  const http = () => request(app.getHttpServer());

  async function pay(redirectUrl: string) {
    const url = new URL(redirectUrl);
    url.searchParams.set('status', 'OK');
    await http().get(`${url.pathname}${url.search}`).expect(303);
  }
  const status = async (id: string) => (await db.execute<{ status: string; verified_at: Date | null }>(sql`SELECT status, verified_at FROM payments WHERE id = ${id}`)).rows[0]!;
  const notes = async (userId: string, template: string, paymentId: string) =>
    (await db.execute<{ channel: string }>(sql`SELECT channel FROM notifications WHERE user_id = ${userId} AND template = ${template} AND payload->>'paymentId' = ${paymentId} ORDER BY channel`)).rows.map((r) => r.channel);

  async function product(price: number) {
    const slug = `v07-${randomUUID().slice(0, 8)}`;
    const r = await db.execute<{ id: string }>(sql`
      INSERT INTO products (kind, slug, title, access_mode, price_rial, is_published)
      VALUES ('course', ${slug}, ${'دوره ' + slug}, 'purchase', ${price}, true) RETURNING id`);
    app.get(CatalogService).invalidate();
    return r.rows[0]!.id;
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Db>(DB);
    finance = await loginAsAdmin(app, ['finance_admin']);
    boss = await loginAsAdmin(app, ['super_admin']);
    const plan = await http().post('/api/admin/plans').set(bearer(finance.token)).send({ code: `v07-${Date.now()}`, title: 'پلن ماهانه', durationDays: 30, priceRial: '2500000' }).expect(201);
    planId = plan.body.id;
  });
  afterAll(async () => app.close());

  it('paid but not activated: the recovery job activates it without asking the gateway again', async () => {
    const buyer = await login(app, fakeMobile());
    const token = buyer.body.token as string;
    const before = (await http().get('/api/me').set(bearer(token))).body.access.endsAt as string;
    const co = await http().post('/api/payments/checkout').set(bearer(token)).set('Idempotency-Key', randomUUID()).send({ purpose: 'subscription', planId }).expect(201);
    const svc = app.get(PaymentsService);
    const spy = vi.spyOn(svc as unknown as { markPaid: () => Promise<unknown> }, 'markPaid').mockRejectedValueOnce(new Error('simulated failure'));
    await pay(co.body.redirectUrl);
    spy.mockRestore();
    const s1 = await status(co.body.paymentId);
    expect(s1.status).toBe('pending');
    expect(s1.verified_at).not.toBeNull();
    expect(await notes(boss.userId, 'payment_activation_failed', co.body.paymentId)).toContain('in_app');

    const verify = vi.spyOn((svc as unknown as { gateway: { verify: () => unknown } }).gateway, 'verify');
    expect((await svc.recoverVerified()).activated).toBeGreaterThanOrEqual(1);
    expect(verify).not.toHaveBeenCalled();
    verify.mockRestore();
    expect((await status(co.body.paymentId)).status).toBe('paid');
    const after = (await http().get('/api/me').set(bearer(token))).body.access.endsAt as string;
    expect(new Date(after).getTime() - new Date(before).getTime()).toBe(30 * 86_400_000);
  });

  it('still failing after the window: money goes to the wallet, SMS to the user and to finance and super admin', async () => {
    const buyer = await login(app, fakeMobile());
    const token = buyer.body.token as string;
    const co = await http().post('/api/payments/checkout').set(bearer(token)).set('Idempotency-Key', randomUUID()).send({ purpose: 'subscription', planId }).expect(201);
    const svc = app.get(PaymentsService);
    const spy = vi.spyOn(svc as unknown as { markPaid: () => Promise<unknown> }, 'markPaid').mockRejectedValue(new Error('still broken'));
    await pay(co.body.redirectUrl);
    expect(await svc.recoverVerified()).toMatchObject({ credited: 0 }); // inside the window: only retried
    expect((await status(co.body.paymentId)).status).toBe('pending');
    const later = new Date(Date.now() + RECOVERY_WINDOW_MS + 60_000);
    expect((await svc.recoverVerified(later)).credited).toBeGreaterThanOrEqual(1);
    spy.mockRestore();
    expect((await status(co.body.paymentId)).status).toBe('paid');
    expect((await http().get('/api/me/wallet').set(bearer(token))).body.balanceRial).toBe('2500000');
    expect(await notes(buyer.body.user.id, 'payment_credited_wallet', co.body.paymentId)).toEqual(expect.arrayContaining(['in_app', 'sms']));
    expect(await notes(finance.userId, 'payment_credited_wallet_staff', co.body.paymentId)).toContain('sms');
    expect(await notes(boss.userId, 'payment_credited_wallet_staff', co.body.paymentId)).toContain('sms');
    // a second run does nothing more
    await svc.recoverVerified(later);
    expect((await http().get('/api/me/wallet').set(bearer(token))).body.balanceRial).toBe('2500000');
  });

  it('a product paid twice (two open checkouts): the second payment goes to the wallet', async () => {
    const productId = await product(1_200_000);
    const buyer = await login(app, fakeMobile());
    const token = buyer.body.token as string;
    const a = await http().post('/api/payments/checkout').set(bearer(token)).set('Idempotency-Key', randomUUID()).send({ purpose: 'product', productId }).expect(201);
    const b = await http().post('/api/payments/checkout').set(bearer(token)).set('Idempotency-Key', randomUUID()).send({ purpose: 'product', productId }).expect(201);
    await pay(a.body.redirectUrl);
    await pay(b.body.redirectUrl);
    expect((await status(b.body.paymentId)).status).toBe('paid');
    expect((await http().get('/api/me/wallet').set(bearer(token))).body.balanceRial).toBe('1200000');
    expect(await notes(buyer.body.user.id, 'payment_credited_wallet', b.body.paymentId)).toContain('sms');
    const ent = await db.execute<{ c: number }>(sql`SELECT count(*)::int AS c FROM product_entitlements WHERE user_id = ${buyer.body.user.id} AND product_id = ${productId}`);
    expect(ent.rows[0]!.c).toBe(1);
  });

  it('loyalty tiers follow the reference rules; only marketing manager and super admin see and export them', async () => {
    const loyalty = app.get(LoyaltyService);
    const mk = async () => (await login(app, fakeMobile())).body.user.id as string;
    const [disloyal, normal, loyal, loyalBySub, superLoyal, almostSuper] = await Promise.all([mk(), mk(), mk(), mk(), mk(), mk()]);
    const p1 = await product(1_000_000);
    const p2 = await product(1_000_000);
    const own = (u: string, p: string) => db.execute(sql`INSERT INTO product_entitlements (user_id, product_id, source) VALUES (${u}, ${p}, 'purchase')`);
    const paidDays = (u: string, days: number) =>
      db.execute(sql`INSERT INTO subscription_periods (user_id, source, starts_at, ends_at) VALUES (${u}, 'purchase', now() - make_interval(days => ${days}), now() + interval '1 day')`);
    const activeMonths = (u: string, n: number) =>
      db.execute(sql`INSERT INTO user_active_months (user_id, month)
        SELECT ${u}, (date_trunc('month', now() AT TIME ZONE 'Asia/Tehran') - make_interval(months => g))::date FROM generate_series(0, ${n - 1}) g ON CONFLICT DO NOTHING`);
    await own(normal, p1);
    await own(loyal, p1);
    await own(loyal, p2);
    await paidDays(loyalBySub, 200);
    await own(loyalBySub, p1);
    await paidDays(superLoyal, 400);
    await activeMonths(superLoyal, 12);
    await paidDays(almostSuper, 400);
    await activeMonths(almostSuper, 11); // missed a month → not super loyal
    const tier = async (u: string) => (await loyalty.forUser(u))!.tier;
    expect(await Promise.all([disloyal, normal, loyal, loyalBySub, superLoyal, almostSuper].map(tier))).toEqual(['disloyal', 'normal', 'loyal', 'loyal', 'super_loyal', 'normal']);

    const ads = await loginAsAdmin(app, ['ads_admin']);
    const sum = await http().get('/api/admin/loyalty/summary').set(bearer(ads.token)).expect(200);
    expect(sum.body.super_loyal).toBeGreaterThanOrEqual(1);
    const list = await http().get('/api/admin/loyalty/users').query({ tier: 'super_loyal', pageSize: 200 }).set(bearer(boss.token)).expect(200);
    expect(list.body.items.map((r: { userId: string }) => r.userId)).toContain(superLoyal);

    const file = await http().get('/api/admin/loyalty/export.xlsx').query({ tier: 'super_loyal' }).set(bearer(ads.token)).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(file.headers['content-type']).toContain('spreadsheetml');
    const rows = await readSheet(file.body as Buffer);
    expect(rows[0]![0]).toBe('موبایل');
    expect(rows.slice(1).every((r) => r[2] === 'فوق وفادار')).toBe(true);
    const audit = await db.execute<{ c: number }>(sql`SELECT count(*)::int AS c FROM audit_logs WHERE actor_user_id = ${ads.userId} AND action = 'loyalty.export'`);
    expect(audit.rows[0]!.c).toBe(1);

    for (const role of ['finance_admin', 'content_admin', 'support_agent']) {
      const t = (await loginAsAdmin(app, [role])).token;
      await http().get('/api/admin/loyalty/export.xlsx').set(bearer(t)).expect(403);
    }
  });

  it('KPI dashboard exports a real Excel file', async () => {
    const file = await http().get('/api/admin/kpis/export.xlsx').set(bearer(finance.token)).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    const rows = await readSheet(file.body as Buffer);
    expect(rows[2]).toEqual(['حوزه', 'شاخص', 'مقدار', 'واحد']);
    expect(rows.some((r) => String(r[1]).includes('MRR'))).toBe(true);
  });

  it('pass mark is a percent of the total: exam setting first, else the panel default (25%)', async () => {
    const content = (await loginAsAdmin(app, ['content_admin'])).token;
    const user = (await login(app, fakeMobile())).body.token as string;
    const makeExam = async (passPercent?: number) => {
      const exam = await http().post('/api/admin/exams').set(bearer(content)).send({ title: `درصد ${Date.now()}`, source: 'authored', pointsPerQuestion: 3, isPublished: true, passPercent }).expect(201);
      for (let i = 1; i <= 4; i++) {
        await http().post('/api/admin/questions').set(bearer(content)).send({
          source: 'authored', examId: exam.body.id, positionInExam: i, stemHtml: `<p>س ${i}</p>`, isPublished: true,
          options: [{ bodyHtml: 'الف', isCorrect: true }, { bodyHtml: 'ب', isCorrect: false }],
        }).expect(201);
      }
      const start = await http().post('/api/exam-attempts').set(bearer(user)).send({ kind: 'exam', examId: exam.body.id }).expect(201);
      return (await db.execute<{ pass_score: number | null }>(sql`SELECT pass_score FROM exam_attempts WHERE id = ${start.body.id}`)).rows[0]!.pass_score;
    };
    expect(await makeExam(50)).toBe(6); // 4 × 3 × 50%
    expect(await makeExam()).toBe(3); // panel default 25%
  });

  it('ticket rating (CSAT) once after a staff reply; ad spend entered by hand gives CAC and ROAS', async () => {
    const user = (await login(app, fakeMobile())).body.token as string;
    const agent = (await loginAsAdmin(app, ['support_agent'])).token;
    const t = await http().post('/api/support/tickets').set(bearer(user)).send({ subject: 'سؤال امتیاز', category: 'other', body: 'سلام' }).expect(201);
    const early = await http().post(`/api/support/tickets/${t.body.id}/rating`).set(bearer(user)).send({ rating: 5 }).expect(409);
    expect(early.body.code).toBe('TICKET_NOT_ANSWERED');
    await http().post(`/api/admin/support/tickets/${t.body.id}/messages`).set(bearer(agent)).send({ body: 'پاسخ پشتیبان' }).expect(201);
    await http().post(`/api/support/tickets/${t.body.id}/rating`).set(bearer(user)).send({ rating: 6 }).expect(400);
    await http().post(`/api/support/tickets/${t.body.id}/rating`).set(bearer(user)).send({ rating: 4 }).expect(201);
    expect((await http().post(`/api/support/tickets/${t.body.id}/rating`).set(bearer(user)).send({ rating: 1 }).expect(409)).body.code).toBe('TICKET_ALREADY_RATED');
    const sup = await http().get('/api/admin/kpis').set(bearer(agent)).expect(200);
    expect(sup.body.sections.support.find((k: { key: string }) => k.key === 'csat_avg').value).toBeGreaterThan(0);

    const ads = (await loginAsAdmin(app, ['ads_admin'])).token;
    const today = new Date().toISOString().slice(0, 10);
    const e = await http().post('/api/admin/finance/manual-entries').set(bearer(ads)).send({ kind: 'ad_spend', amountRial: '50000000', occurredOn: today, campaign: 'نمونه' }).expect(201);
    await http().post('/api/admin/finance/manual-entries').set(bearer(ads)).send({ kind: 'ad_spend', amountRial: '-5', occurredOn: today }).expect(400);
    const user2 = (await loginAsAdmin(app, ['content_admin'])).token;
    await http().post('/api/admin/finance/manual-entries').set(bearer(user2)).send({ kind: 'ad_spend', amountRial: '1', occurredOn: today }).expect(403);
    const m = await http().get('/api/admin/kpis').set(bearer(finance.token)).expect(200);
    const kpi = (k: string) => m.body.sections.marketing.find((x: { key: string }) => x.key === k).value;
    expect(kpi('ad_spend')).toBeGreaterThanOrEqual(50_000_000);
    expect(kpi('roas')).not.toBeNull();
    expect(m.body.sections.finance.find((x: { key: string }) => x.key === 'manual_expense').value).toBeGreaterThanOrEqual(50_000_000);
    await http().delete(`/api/admin/finance/manual-entries/${e.body.id}`).set(bearer(finance.token)).expect(204);
    const audit = await db.execute<{ c: number }>(sql`SELECT count(*)::int AS c FROM audit_logs WHERE entity_id = ${e.body.id}`);
    expect(audit.rows[0]!.c).toBe(2);
  });
});
