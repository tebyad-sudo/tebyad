/** Regression tests for the v0.7.0 code review. The payment gateway is a scripted stub. */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { SmsSender } from '../src/modules/auth/sms.js';
import { AdminCoursesService } from '../src/modules/courses/admin-courses.service.js';
import { CertificateRenderer } from '../src/modules/courses/certificate-renderer.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { type GatewayAnswer, PaymentGateway } from '../src/modules/payments/gateway.js';
import { PaymentsService } from '../src/modules/payments/payments.service.js';
import { StorageProvider } from '../src/modules/storage/storage.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin, requestCode } from './helpers.js';

type Script = GatewayAnswer | Error;
const NOT_PAID: Script = { ok: false, final: true, reason: 'not_paid', raw: null };
const UNCLEAR: Script = { ok: false, final: false, reason: 'temporary', raw: null };
const paid = (): Script => ({ ok: true, refId: `R${randomUUID().slice(0, 8)}`, raw: null });

class ScriptedGateway extends PaymentGateway {
  readonly name = 'scripted';
  readonly answers = new Map<string, Script>();
  request() {
    const authority = randomUUID();
    return Promise.resolve({ authority, redirectUrl: `https://pay.example/${authority}` });
  }
  async verify({ authority }: { authority: string }) {
    return this.inquire({ authority });
  }
  async inquire({ authority }: { authority: string }) {
    const a = this.answers.get(authority) ?? NOT_PAID;
    if (a instanceof Error) throw a;
    return a;
  }
}

describe('review fixes (e2e)', () => {
  let app: INestApplication;
  let db: Db;
  let svc: PaymentsService;
  let finance: string;
  let content: string;
  let planId: string;
  const gateway = new ScriptedGateway();
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp((b) => b.overrideProvider(PaymentGateway).useValue(gateway));
    db = app.get<Db>(DB);
    svc = app.get(PaymentsService);
    finance = (await loginAsAdmin(app, ['finance_admin'])).token;
    content = (await loginAsAdmin(app, ['content_admin'])).token;
    const plan = await http().post('/api/admin/plans').set(bearer(finance)).send({ code: `rev-${Date.now()}`, title: 'پلن', durationDays: 30, priceRial: '1000000' }).expect(201);
    planId = plan.body.id;
  });
  afterAll(async () => app.close());

  const user = async () => {
    const r = await login(app, fakeMobile());
    return { id: r.body.user.id as string, token: r.body.token as string };
  };
  const checkout = async (token: string, extra: object = {}) => {
    const r = await http().post('/api/payments/checkout').set(bearer(token)).set('Idempotency-Key', randomUUID()).send({ purpose: 'subscription', planId, ...extra }).expect(201);
    return { id: r.body.paymentId as string, authority: (r.body.redirectUrl as string).split('/').pop()! };
  };
  const callback = (authority: string) => http().get(`/api/payments/callback?authority=${authority}`).expect(303);
  const status = async (id: string) => (await db.execute<{ status: string }>(sql`SELECT status::text FROM payments WHERE id = ${id}`)).rows[0]!.status;
  const age = (id: string, minutes: number) => db.execute(sql`UPDATE payments SET created_at = now() - make_interval(mins => ${minutes}) WHERE id = ${id}`);
  const purchases = async (userId: string) =>
    (await db.execute<{ starts_at: Date; ends_at: Date }>(sql`SELECT starts_at, ends_at FROM subscription_periods WHERE user_id = ${userId} AND source = 'purchase' ORDER BY starts_at`)).rows;
  const wallet = async (token: string) => (await http().get('/api/me/wallet').set(bearer(token))).body.balanceRial as string;

  describe('payments', () => {
    it('browser never came back: the job finds the paid payment and activates it', async () => {
      const u = await user();
      const p = await checkout(u.token);
      gateway.answers.set(p.authority, paid());
      await age(p.id, 10);
      await svc.expirePending();
      expect(await status(p.id)).toBe('paid');
      expect(await purchases(u.id)).toHaveLength(1);
    });

    it('a timeout or temporary error keeps the payment open past the TTL, and a later answer activates it', async () => {
      const u = await user();
      for (const first of [new Error('timeout'), UNCLEAR]) {
        const p = await checkout(u.token);
        gateway.answers.set(p.authority, first);
        await callback(p.authority);
        expect(await status(p.id)).toBe('pending');
        await age(p.id, 120);
        await svc.expirePending();
        expect(await status(p.id)).toBe('pending');
        gateway.answers.set(p.authority, paid());
        await svc.expirePending();
        expect(await status(p.id)).toBe('paid');
      }
      expect(await purchases(u.id)).toHaveLength(2);
    });

    it('no answer for a day: cancelled and finance is told; not paid yet is not failed before the TTL', async () => {
      const boss = await loginAsAdmin(app, ['super_admin']);
      const u = await user();
      const p = await checkout(u.token);
      gateway.answers.set(p.authority, UNCLEAR);
      await age(p.id, 25 * 60);
      await svc.expirePending();
      expect(await status(p.id)).toBe('cancelled');
      const alerts = await db.execute(sql`SELECT 1 FROM notifications WHERE user_id = ${boss.userId} AND template = 'payment_unanswered' AND payload->>'paymentId' = ${p.id}`);
      expect(alerts.rows.length).toBeGreaterThan(0);

      const open = await checkout(u.token);
      await age(open.id, 10);
      await svc.expirePending();
      expect(await status(open.id)).toBe('pending');
      await age(open.id, 40);
      await svc.expirePending();
      expect(await status(open.id)).toBe('cancelled');
    });

    it('two payments confirmed at the same moment stack, no month is lost', async () => {
      for (let round = 0; round < 5; round++) {
        const u = await user();
        const [a, b] = [await checkout(u.token), await checkout(u.token)];
        gateway.answers.set(a.authority, paid());
        gateway.answers.set(b.authority, paid());
        await Promise.all([callback(a.authority), callback(b.authority)]);
        const rows = await purchases(u.id);
        expect(rows).toHaveLength(2);
        expect(new Date(rows[1]!.starts_at).getTime()).toBe(new Date(rows[0]!.ends_at).getTime());
      }
    });

    it('a one-use code pays off once: the replaced checkout, paid later, goes to the wallet', async () => {
      const code = `ONE${Date.now()}`;
      await http().post('/api/admin/discount-codes').set(bearer(finance)).send({ code, percentOff: 50 }).expect(201);
      const u = await user();
      const first = await checkout(u.token, { discountCode: code });
      const second = await checkout(u.token, { discountCode: code });
      expect(await status(first.id)).toBe('cancelled');
      gateway.answers.set(first.authority, paid());
      gateway.answers.set(second.authority, paid());
      await callback(second.authority);
      await callback(first.authority);
      expect(await purchases(u.id)).toHaveLength(1);
      expect(await status(first.id)).toBe('paid');
      expect(await wallet(u.token)).toBe('500000');
      const again = await http().post('/api/payments/checkout').set(bearer(u.token)).set('Idempotency-Key', randomUUID()).send({ purpose: 'subscription', planId, discountCode: code }).expect(400);
      expect(again.body.code).toBe('DISCOUNT_ALREADY_USED');
    });

    it('the same request twice at once gives one payment, no server error', async () => {
      const u = await user();
      const key = randomUUID();
      const send = () => http().post('/api/payments/checkout').set(bearer(u.token)).set('Idempotency-Key', key).send({ purpose: 'subscription', planId });
      const res = await Promise.all([send(), send(), send()]);
      expect(res.map((r) => r.status)).toEqual([201, 201, 201]);
      expect(new Set(res.map((r) => r.body.paymentId)).size).toBe(1);
    });

    it('a zero plan price is refused', async () => {
      await http().post(`/api/admin/plans/${planId}/prices`).set(bearer(finance)).send({ priceRial: '0' }).expect(400);
      await http().post('/api/admin/plans').set(bearer(finance)).send({ code: `z-${Date.now()}`, title: 'صفر', durationDays: 30, priceRial: '0' }).expect(400);
    });

    it('granted days are added after the current access', async () => {
      const u = await user();
      const before = (await http().get('/api/me').set(bearer(u.token))).body.access.endsAt as string;
      await http().post(`/api/admin/users/${u.id}/grants`).set(bearer(finance)).send({ days: 10, note: 'جبران قطعی' }).expect(201);
      const after = (await http().get('/api/me').set(bearer(u.token))).body.access.endsAt as string;
      expect(new Date(after).getTime() - new Date(before).getTime()).toBe(10 * 86_400_000);
    });
  });

  it('OTP: parallel wrong guesses cannot pass the attempt cap', async () => {
    const mobile = fakeMobile();
    const code = await requestCode(app, mobile);
    await app.listen(0, '127.0.0.1');
    const url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/auth/otp/verify`;
    const guess = (c: string) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mobile, code: c }) }).then(async (r) => ((await r.json()) as { code: string }).code);
    const wrong = Array.from({ length: 60 }, (_, i) => String(10_000 + i)).filter((c) => c !== code);
    const answers = await Promise.all(wrong.map(guess));
    expect(answers.filter((a) => a === 'OTP_INVALID')).toHaveLength(5);
    expect(answers.filter((a) => a === 'OTP_TOO_MANY_ATTEMPTS')).toHaveLength(wrong.length - 5);
    expect(await guess(code)).toBe('OTP_TOO_MANY_ATTEMPTS');
  });

  it('an SMS that failed is sent on the retry, once', async () => {
    const u = await user();
    const notifications = app.get(NotificationsService);
    const [row] = await notifications.notify(u.id, 'payment_paid', {}, ['sms']);
    const send = vi.spyOn(app.get(SmsSender), 'sendText').mockRejectedValueOnce(new Error('provider down'));
    await expect(notifications.deliver(row!.id)).rejects.toThrow('provider down');
    await notifications.deliver(row!.id);
    await notifications.deliver(row!.id);
    expect(send).toHaveBeenCalledTimes(2);
    send.mockRestore();
    const [n] = (await db.execute<{ status: string; error: string | null }>(sql`SELECT status::text, error FROM notifications WHERE id = ${row!.id}`)).rows;
    expect(n).toEqual({ status: 'sent', error: null });
  });

  it('a manual grant never shortens or replaces a purchase', async () => {
    const u = await user();
    const p = await http().post('/api/admin/catalog/products').set(bearer(content)).send({ kind: 'book', slug: `g-${randomUUID().slice(0, 8)}`, title: 'کتاب', accessMode: 'purchase', priceRial: '100000', isPublished: true }).expect(201);
    const grant = (days: number | null) => http().post(`/api/admin/catalog/products/${p.body.id}/grants`).set(bearer(content)).send({ userId: u.id, days }).expect(200);
    const own = async () => (await db.execute<{ source: string; ends_at: Date | null }>(sql`SELECT source::text, ends_at FROM product_entitlements WHERE user_id = ${u.id} AND product_id = ${p.body.id}`)).rows[0]!;
    await db.execute(sql`INSERT INTO product_entitlements (user_id, product_id, source) VALUES (${u.id}, ${p.body.id}, 'purchase')`);
    await grant(7);
    expect(await own()).toEqual({ source: 'purchase', ends_at: null });
    await db.execute(sql`UPDATE product_entitlements SET ends_at = now() + interval '3 days' WHERE user_id = ${u.id}`);
    await grant(7);
    const extended = await own();
    expect(extended.source).toBe('purchase');
    expect(new Date(extended.ends_at!).getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
  });

  it('grace only for a user who was in the app when access ended', async () => {
    const expired = async (seenBeforeEndMinutes: number) => {
      const u = await user();
      await db.execute(sql`UPDATE subscription_periods SET starts_at = now() - interval '10 days', ends_at = now() - interval '1 hour' WHERE user_id = ${u.id}`);
      await db.execute(sql`UPDATE sessions SET last_seen_at = now() - interval '1 hour' - make_interval(mins => ${seenBeforeEndMinutes}) WHERE user_id = ${u.id}`);
      const access = async () => (await http().get('/api/me').set(bearer(u.token)).expect(200)).body.access;
      return [await access(), await access()];
    };
    expect((await expired(5 * 24 * 60)).map((a) => a.active)).toEqual([false, false]);
    expect((await expired(10)).map((a) => a.grace)).toEqual([true, true]);
  });

  it('viewing an article does not mark it as changed for the offline library', async () => {
    const u = await user();
    const cat = await http().post('/api/admin/clinical/categories').set(bearer(content)).send({ title: 'دسته', slug: `c-${Date.now()}` }).expect(201);
    const a = await http().post('/api/admin/clinical/articles').set(bearer(content)).send({ categoryId: cat.body.id, title: 'pH < 7.35 & لاکتات', sections: [{ heading: 'الف', html: '<p>متن</p>' }] }).expect(201);
    await http().post(`/api/admin/clinical/articles/${a.body.id}/status`).set(bearer(content)).send({ status: 'published' }).expect(200);
    const row = async () => (await db.execute<{ u: string; v: number }>(sql`SELECT updated_at::text AS u, view_count::int AS v FROM clinical_articles WHERE id = ${a.body.id}`)).rows[0]!;
    const before = await row();
    const seen = await http().get(`/api/clinical/articles/${a.body.id}`).set(bearer(u.token)).expect(200);
    expect(seen.body.title).toBe('pH < 7.35 & لاکتات');
    expect(await row()).toEqual({ u: before.u, v: before.v + 1 });
  });

  it('flashcards: a review made during the subscription counts after it ended; other accounts’ reviews are refused', async () => {
    const u = await user();
    const deck = (await db.execute<{ id: string }>(sql`INSERT INTO products (kind, slug, title, access_mode, is_published) VALUES ('flashcard_deck', ${`d-${randomUUID().slice(0, 8)}`}, 'دسته', 'subscription', true) RETURNING id`)).rows[0]!.id;
    await db.execute(sql`INSERT INTO flashcard_decks (id) VALUES (${deck})`);
    const card = (await db.execute<{ id: string }>(sql`INSERT INTO flashcards (deck_id, anki_guid, front_html, back_html, sort_order) VALUES (${deck}, 'g1', 'ر', 'پ', 0) RETURNING id`)).rows[0]!.id;
    await db.execute(sql`UPDATE subscription_periods SET starts_at = now() - interval '10 days', ends_at = now() - interval '2 days' WHERE user_id = ${u.id}`);
    const review = (daysAgo: number) => ({ clientReviewId: randomUUID(), cardId: card, grade: 4, reviewedAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString() });
    const res = await http().post('/api/flashcards/reviews').set(bearer(u.token)).send({ userId: u.id, reviews: [review(3), review(1)] }).expect(200);
    expect(res.body).toMatchObject({ accepted: 1, rejected: 1 });
    const other = await http().post('/api/flashcards/reviews').set(bearer(u.token)).send({ userId: randomUUID(), reviews: [review(3)] }).expect(409);
    expect(other.body.code).toBe('REVIEWS_OF_OTHER_ACCOUNT');
  });

  it('course: quick progress reports do not add up; certificate needs a name and its PDF can be made again', async () => {
    const u = await user();
    const course = (await db.execute<{ id: string }>(sql`INSERT INTO products (kind, slug, title, access_mode, is_published) VALUES ('course', ${`c-${randomUUID().slice(0, 8)}`}, 'دوره', 'free', true) RETURNING id`)).rows[0]!.id;
    await db.execute(sql`INSERT INTO courses (id) VALUES (${course})`);
    const chapter = (await db.execute<{ id: string }>(sql`INSERT INTO course_chapters (course_id, title) VALUES (${course}, 'فصل') RETURNING id`)).rows[0]!.id;
    const video = (await db.execute<{ id: string }>(sql`INSERT INTO course_videos (chapter_id, title, status, duration_seconds) VALUES (${chapter}, 'ویدیو', 'ready', 100) RETURNING id`)).rows[0]!.id;
    let last: { watchedSeconds: number; completed: boolean } | undefined;
    for (let i = 0; i < 25; i++) last = (await http().post(`/api/videos/${video}/progress`).set(bearer(u.token)).send({ positionSeconds: 100, secondsWatched: 15 })).body;
    expect(last!.completed).toBe(false);
    expect(last!.watchedSeconds).toBeLessThan(25);

    await db.execute(sql`UPDATE video_progress SET completed_at = now() WHERE user_id = ${u.id}`);
    const quiz = await http()
      .post(`/api/admin/courses/${course}/quizzes`)
      .set(bearer(content))
      .send({ title: 'آزمونک', chapterId: chapter, questions: [{ stemHtml: '<p>؟</p>', options: ['pH < 7.35', 'a & b'], correctIndex: 0, points: 1 }] })
      .expect(201);
    const shown = await http().get(`/api/quizzes/${quiz.body.id}`).set(bearer(u.token)).expect(200);
    expect(shown.body.questions[0].options).toEqual(['pH < 7.35', 'a & b']);
    await http().post(`/api/quizzes/${quiz.body.id}/attempts`).set(bearer(u.token)).send({ answers: [0] }).expect(201);
    const issue = () => http().post(`/api/courses/${course}/certificate`).set(bearer(u.token));
    expect((await issue().expect(422)).body.code).toBe('PROFILE_NAME_REQUIRED');
    await http().patch('/api/me').set(bearer(u.token)).send({ firstName: 'نمونه', lastName: 'آزمایشی' }).expect(200);
    const render = vi.spyOn(app.get(CertificateRenderer), 'render').mockRejectedValueOnce(new Error('gotenberg down'));
    const first = (await issue().expect(201)).body;
    expect(first.hasPdf).toBe(false);
    render.mockImplementationOnce(async (id: string) => {
      await db.execute(sql`UPDATE certificates SET pdf_path = 'certificates/x.pdf' WHERE id = ${id}`);
    });
    const second = (await issue().expect(201)).body;
    expect(second).toMatchObject({ id: first.id, hasPdf: true });
    render.mockRestore();
  });

  it('a refused video upload leaves no temporary file', async () => {
    const path = join(tmpdir(), `up-${randomUUID()}.mp4`);
    await writeFile(path, 'x');
    const upload = app.get(AdminCoursesService).addVideo({ chapterId: randomUUID(), title: 'ویدیو', sortOrder: 0 }, { path, originalname: 'a.mp4' }, { userId: randomUUID() } as never);
    await expect(upload).rejects.toMatchObject({ response: { code: 'CHAPTER_NOT_FOUND' } });
    expect(existsSync(path)).toBe(false);
  });

  it('files: a read error answers 500 and the server keeps running; old audio and PDF paths are closed', async () => {
    const u = await user();
    const storage = app.get(StorageProvider);
    const open = vi.spyOn(storage, 'open').mockImplementationOnce(() => {
      const stream = new PassThrough();
      setTimeout(() => stream.destroy(new Error('EIO')), 10);
      return Promise.resolve({ stream, size: 100 });
    });
    const res = await http().get('/api/media/legacy/uploads/a.png').set(bearer(u.token)).expect(500);
    expect(res.body.code).toBe('MEDIA_READ_FAILED');
    open.mockRestore();
    await storage.put('legacy/uploads/book.pdf', Buffer.from('x'));
    await http().get('/api/media/legacy/uploads/book.pdf').set(bearer(u.token)).expect(404);
    await http().get('/api/me').set(bearer(u.token)).expect(200);
  });
});
