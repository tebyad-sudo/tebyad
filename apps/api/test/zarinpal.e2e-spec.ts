/**
 * Zarinpal adapter against a fake Zarinpal server started here (never the real one).
 * Request/verify shapes follow REST v4 (docs/engineering/payments.md §Zarinpal).
 */
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

const MERCHANT = '00000000-0000-0000-0000-000000000000';
const calls: { path: string; body: Record<string, unknown> }[] = [];
/** What the fake answers to the next verify call. */
let verifyReply: { status: number; body: unknown; delayMs?: number } = { status: 200, body: {} };

function startFakeZarinpal(): Promise<Server> {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}') as Record<string, unknown>;
      calls.push({ path: req.url ?? '', body });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/pg/v4/payment/request.json') {
        if (body.merchant_id !== MERCHANT) {
          res.statusCode = 400;
          res.end(JSON.stringify({ data: [], errors: { code: -9, message: 'bad merchant' } }));
          return;
        }
        res.end(JSON.stringify({ data: { code: 100, message: 'Success', authority: `A00000000000000000000000000${Math.floor(Math.random() * 1e9)}`, fee_type: 'Merchant', fee: 100 }, errors: [] }));
        return;
      }
      if (req.url === '/pg/v4/payment/verify.json') {
        const reply = verifyReply;
        setTimeout(() => {
          res.statusCode = reply.status;
          res.end(JSON.stringify(reply.body));
        }, reply.delayMs ?? 0);
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

describe('Zarinpal gateway (e2e, fake server)', () => {
  let app: INestApplication;
  let server: Server;
  let db: Db;
  let planId: string;
  const http = () => request(app.getHttpServer());
  const saved = { ...process.env };

  beforeAll(async () => {
    server = await startFakeZarinpal();
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    Object.assign(process.env, {
      PAYMENT_GATEWAY: 'zarinpal',
      ZARINPAL_MERCHANT_ID: MERCHANT,
      ZARINPAL_API_BASE: base,
      ZARINPAL_PAY_BASE: 'https://pay.example',
      PAYMENT_GATEWAY_TIMEOUT_MS: '1000',
    });
    app = await createTestApp();
    db = app.get<Db>(DB);
    const finance = (await loginAsAdmin(app, ['finance_admin'])).token;
    const plan = await http()
      .post('/api/admin/plans')
      .set(bearer(finance))
      .send({ code: `zp-${Date.now()}`, title: 'پلن آزمایشی زرین‌پال', durationDays: 30, priceRial: '1250000' })
      .expect(201);
    planId = plan.body.id;
  });
  afterAll(async () => {
    await app.close();
    server.close();
    process.env = saved;
  });

  async function checkout() {
    const user = (await login(app, fakeMobile())).body;
    const co = await http().post('/api/payments/checkout').set(bearer(user.token)).set('Idempotency-Key', randomUUID()).send({ purpose: 'subscription', planId }).expect(201);
    const authority = decodeURIComponent(new URL(co.body.redirectUrl).pathname.split('/').pop()!);
    return { user, co, authority };
  }
  const callback = (authority: string, status: string) => http().get(`/api/payments/callback?Authority=${authority}&Status=${status}`).expect(303);
  const statusOf = async (id: string) => (await db.execute<{ status: string; ref: string | null }>(sql`SELECT status::text, gateway_ref_id AS ref FROM payments WHERE id = ${id}`)).rows[0]!;

  it('request sends Rial with IRR and redirects to StartPay', async () => {
    const { co, authority } = await checkout();
    expect(co.body.redirectUrl).toBe(`https://pay.example/pg/StartPay/${authority}`);
    const req = calls.findLast((c) => c.path === '/pg/v4/payment/request.json')!;
    expect(req.body).toMatchObject({ merchant_id: MERCHANT, amount: 1250000, currency: 'IRR' });
    expect((req.body.metadata as { order_id: string }).order_id).toBe(co.body.paymentId ?? co.body.id);
  });

  it('OK + verify 100 → paid; a repeat callback (verify 101) does not grant twice', async () => {
    const { user, co, authority } = await checkout();
    verifyReply = { status: 200, body: { data: { code: 100, message: 'Verified', ref_id: 201, card_pan: '502229******5995', fee: 100 }, errors: [] } };
    await callback(authority, 'OK');
    const id = co.body.paymentId ?? co.body.id;
    expect(await statusOf(id)).toEqual({ status: 'paid', ref: '201' });
    const verify = calls.findLast((c) => c.path === '/pg/v4/payment/verify.json')!;
    expect(verify.body).toEqual({ merchant_id: MERCHANT, amount: 1250000, authority });

    verifyReply = { status: 200, body: { data: { code: 101, message: 'Verified', ref_id: 201 }, errors: [] } };
    await callback(authority, 'OK');
    const periods = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM subscription_periods WHERE user_id = ${user.user.id} AND source = 'purchase'`);
    expect(periods.rows[0]!.n).toBe(1);
  });

  it('NOK → failed without asking the server', async () => {
    const { co, authority } = await checkout();
    const before = calls.filter((c) => c.path.includes('verify')).length;
    await callback(authority, 'NOK');
    expect(calls.filter((c) => c.path.includes('verify')).length).toBe(before);
    expect((await statusOf(co.body.paymentId ?? co.body.id)).status).toBe('failed');
  });

  it('verify error code → failed; timeout → stays pending', async () => {
    const a = await checkout();
    verifyReply = { status: 400, body: { data: [], errors: { code: -51, message: 'Session is not valid' } } };
    await callback(a.authority, 'OK');
    expect((await statusOf(a.co.body.paymentId ?? a.co.body.id)).status).toBe('failed');

    const b = await checkout();
    verifyReply = { status: 200, body: { data: { code: 100, ref_id: 9 } }, delayMs: 2500 };
    await callback(b.authority, 'OK');
    expect((await statusOf(b.co.body.paymentId ?? b.co.body.id)).status).toBe('pending');
  });
});
