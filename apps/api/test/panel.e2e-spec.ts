import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { PaymentsService } from '../src/modules/payments/payments.service.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';
import { makeXlsx } from './xlsx-fixture.js';

/** Admin panel items from the reference spec §8 and ADM-01 (fake data only). */
describe('admin panel: Excel import, KPIs, staff alerts (e2e)', () => {
  let app: INestApplication;
  let db: Db;
  let content: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Db>(DB);
    content = (await loginAsAdmin(app, ['content_admin'])).token;
  });
  afterAll(async () => app.close());

  it('imports questions from Excel: checks every row first, dry run, then imports in exam order', async () => {
    const exam = await http().post('/api/admin/exams').set(bearer(content)).send({ title: `اکسل ${Date.now()}`, source: 'national' }).expect(201);
    const bad = makeXlsx([
      ['سوال', 'گزینه۱', 'گزینه۲', 'گزینه۳', 'پاسخ'],
      ['سؤال درست', 'الف', 'ب', 'ج', '۲'],
      ['', 'الف', 'ب', null, 1],
      ['سؤال سوم', 'الف', 'ب', null, 3],
    ]);
    const r1 = await http().post('/api/admin/questions/import-excel').set(bearer(content)).field('examId', exam.body.id).attach('file', bad, 'q.xlsx').expect(422);
    expect(r1.body.code).toBe('EXCEL_ROWS_INVALID');
    expect(r1.body.errors.map((e: { row: number }) => e.row)).toEqual([3, 4]);

    const good = makeXlsx([
      ['متن سوال', 'گزینه 1', 'گزینه 2', 'گزینه 3', 'گزینه 4', 'گزینه صحیح', 'پاسخ تشریحی', 'سال'],
      ['کدام <b>صحیح</b> است؟\nخط دوم <script>x</script>', 'یک', 'دو', 'سه', 'چهار', 3, 'چون سه', 1402],
      ['سؤال دوم', 'بله', 'خیر', null, null, '1', null, null],
    ]);
    const dry = await http().post('/api/admin/questions/import-excel').set(bearer(content)).field('examId', exam.body.id).field('dryRun', 'true').attach('file', good, 'q.xlsx').expect(201);
    expect(dry.body).toMatchObject({ imported: 0, valid: 2, dryRun: true });
    const ok = await http().post('/api/admin/questions/import-excel').set(bearer(content)).field('examId', exam.body.id).attach('file', good, 'q.xlsx').expect(201);
    expect(ok.body.imported).toBe(2);
    const rows = await db.execute<{ stem_html: string; position_in_exam: number; year: number | null; correct: number; n: number }>(sql`
      SELECT q.stem_html, q.position_in_exam, q.year,
        (SELECT position FROM question_options o WHERE o.question_id = q.id AND o.is_correct) AS correct,
        (SELECT count(*)::int FROM question_options o WHERE o.question_id = q.id) AS n
      FROM questions q WHERE q.exam_id = ${exam.body.id} ORDER BY q.position_in_exam`);
    expect(rows.rows.map((r) => [r.position_in_exam, r.correct, r.n, r.year])).toEqual([[1, 3, 4, 1402], [2, 1, 2, null]]);
    expect(rows.rows[0]!.stem_html).toContain('<b>صحیح</b>');
    expect(rows.rows[0]!.stem_html).toContain('<br');
    expect(rows.rows[0]!.stem_html).not.toContain('script');

    await http().post('/api/admin/questions/import-excel').set(bearer(content)).attach('file', Buffer.from('not excel'), 'q.xlsx').expect(400);
    const finance = (await loginAsAdmin(app, ['finance_admin'])).token;
    await http().post('/api/admin/questions/import-excel').set(bearer(finance)).attach('file', good, 'q.xlsx').expect(403);
  });

  it('imports flashcards from Excel into a new deck, then updates by id without duplicates', async () => {
    const file = makeXlsx([
      ['رو', 'پشت', 'فصل', 'شناسه'],
      ['دوز آدرنالین؟', '۱ میلی‌گرم', 'احیا', 'c1'],
      ['علت شایع؟', 'پاسخ', 'احیا', null],
    ]);
    await http().post('/api/admin/flashcards/import-excel').set(bearer(content)).attach('file', file, 'cards.xlsx').expect(400); // no title
    const a = await http().post('/api/admin/flashcards/import-excel').set(bearer(content)).field('title', 'دک اکسل (نمونه)').attach('file', file, 'cards.xlsx').expect(201);
    expect(a.body.imported).toBe(2);
    const deckId = a.body.deck.id as string;
    const again = makeXlsx([
      ['front', 'back', 'id'],
      ['دوز آدرنالین در ایست قلبی؟', '۱ میلی‌گرم هر ۳ تا ۵ دقیقه', 'c1'],
      ['کارت تازه', 'پشت تازه', 'c2'],
    ]);
    await http().post('/api/admin/flashcards/import-excel').set(bearer(content)).field('deckId', deckId).attach('file', again, 'cards.xlsx').expect(201);
    const cards = await db.execute<{ front_html: string; chapter: string | null }>(sql`SELECT front_html, chapter FROM flashcards WHERE deck_id = ${deckId} ORDER BY sort_order`);
    expect(cards.rows).toHaveLength(3);
    expect(cards.rows[0]).toMatchObject({ front_html: 'دوز آدرنالین در ایست قلبی؟', chapter: null });
    const deck = await db.execute<{ card_count: number }>(sql`SELECT card_count FROM flashcard_decks WHERE id = ${deckId}`);
    expect(deck.rows[0]!.card_count).toBe(3);

    const dup = makeXlsx([['رو', 'پشت', 'شناسه'], ['a', 'b', 'x'], ['c', 'd', 'x']]);
    const e = await http().post('/api/admin/flashcards/import-excel').set(bearer(content)).field('deckId', deckId).attach('file', dup, 'cards.xlsx').expect(422);
    expect(e.body.errors[0]).toMatchObject({ row: 3 });
  });

  it('KPI dashboard shows each role only its sections, with a CSV export', async () => {
    const fin = (await loginAsAdmin(app, ['finance_admin'])).token;
    const f = await http().get('/api/admin/kpis').set(bearer(fin)).expect(200);
    expect(Object.keys(f.body.sections).sort()).toEqual(['finance', 'marketing']);
    expect(f.body.sections.finance.find((k: { key: string }) => k.key === 'mrr')).toBeDefined();

    const c = await http().get('/api/admin/kpis').set(bearer(content)).expect(200);
    expect(Object.keys(c.body.sections)).toEqual(['product']);
    expect(c.body.sections.product.find((k: { key: string }) => k.key === 'dau').value).toBeGreaterThanOrEqual(1);

    const boss = (await loginAsAdmin(app, ['super_admin'])).token;
    const all = await http().get('/api/admin/kpis').query({ from: '2020-01-01', to: '2100-01-01' }).set(bearer(boss)).expect(200);
    expect(Object.keys(all.body.sections)).toHaveLength(6); // six areas of reference spec §8.2 (ops added in 0.8.0)
    const csv = await http().get('/api/admin/kpis/export.csv').set(bearer(fin)).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text.charCodeAt(0)).toBe(0xfeff);
    expect(csv.text).toContain('MRR');

    const user = (await login(app, fakeMobile())).body.token as string;
    await http().get('/api/admin/kpis').set(bearer(user)).expect(403);
  });

  it('new ticket alerts support agents by SMS at once; paid-but-not-activated payment alerts finance', async () => {
    const agent = await loginAsAdmin(app, ['support_agent']);
    const user = (await login(app, fakeMobile())).body.token as string;
    const t = await http().post('/api/support/tickets').set(bearer(user)).send({ subject: 'سؤال فوری', category: 'other', body: 'سلام' }).expect(201);
    const sms = await db.execute<{ c: number }>(sql`SELECT count(*)::int AS c FROM notifications WHERE user_id = ${agent.userId} AND template = 'support_new_ticket' AND channel = 'sms' AND payload->>'ticketId' = ${t.body.id}`);
    expect(sms.rows[0]!.c).toBe(1);

    const finance = await loginAsAdmin(app, ['finance_admin']);
    const plan = await http().post('/api/admin/plans').set(bearer(finance.token)).send({ code: `alert-${Date.now()}`, title: 'پلن هشدار', durationDays: 30, priceRial: '1000000' }).expect(201);
    const buyer = (await login(app, fakeMobile())).body.token as string;
    const co = await http().post('/api/payments/checkout').set(bearer(buyer)).set('Idempotency-Key', randomUUID()).send({ purpose: 'subscription', planId: plan.body.id }).expect(201);
    const svc = app.get(PaymentsService);
    const spy = vi.spyOn(svc as unknown as { markPaid: () => Promise<unknown> }, 'markPaid').mockRejectedValueOnce(new Error('simulated failure'));
    const url = new URL(co.body.redirectUrl as string);
    url.searchParams.set('status', 'OK');
    await http().get(`${url.pathname}${url.search}`).expect(303);
    spy.mockRestore();
    const alert = await db.execute<{ c: number }>(sql`SELECT count(*)::int AS c FROM notifications WHERE user_id = ${finance.userId} AND template = 'payment_activation_failed' AND payload->>'paymentId' = ${co.body.paymentId}`);
    expect(alert.rows[0]!.c).toBeGreaterThanOrEqual(1);
    const p = await db.execute<{ status: string }>(sql`SELECT status FROM payments WHERE id = ${co.body.paymentId}`);
    expect(p.rows[0]!.status).toBe('pending');
  });
});
