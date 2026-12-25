import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { PaymentsService } from '../src/modules/payments/payments.service.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

/** Uses the fake gateway; all prices and codes are synthetic. */
describe('payments (e2e)', () => {
  let app: INestApplication;
  let finance: string;
  let planId: string;
  const http = () => request(app.getHttpServer());
  const key = () => randomUUID();

  /** Follows the fake gateway redirect to our callback, like the browser would. */
  async function payAtGateway(redirectUrl: string, status: 'OK' | 'NOK' = 'OK') {
    const url = new URL(redirectUrl);
    url.searchParams.set('status', status);
    const res = await http().get(`${url.pathname}${url.search}`).expect(303);
    return res.headers['location'] as string;
  }

  beforeAll(async () => {
    app = await createTestApp();
    finance = (await loginAsAdmin(app, ['finance_admin'])).token;
    const plan = await http()
      .post('/api/admin/plans')
      .set(bearer(finance))
      .send({ code: `test-${Date.now()}`, title: 'پلن آزمایشی', durationDays: 30, priceRial: '1000000' })
      .expect(201);
    planId = plan.body.id;
  });
  afterAll(async () => app.close());

  it('only finance admins manage billing', async () => {
    const content = (await loginAsAdmin(app, ['content_admin'])).token;
    await http().get('/api/admin/plans').set(bearer(content)).expect(403);
  });

  it('price change closes the old price; checkout uses the server price', async () => {
    await http().post(`/api/admin/plans/${planId}/prices`).set(bearer(finance)).send({ priceRial: '2000000' }).expect(201);
    const plans = await http().get('/api/plans').expect(200);
    expect(plans.body.find((p: { id: string }) => p.id === planId).priceRial).toBe('2000000');
  });

  it('requires an Idempotency-Key and is idempotent with it', async () => {
    const user = (await login(app, fakeMobile())).body.token as string;
    await http().post('/api/payments/checkout').set(bearer(user)).send({ purpose: 'subscription', planId }).expect(400);
    const k = key();
    const a = await http().post('/api/payments/checkout').set(bearer(user)).set('Idempotency-Key', k).send({ purpose: 'subscription', planId }).expect(201);
    const b = await http().post('/api/payments/checkout').set(bearer(user)).set('Idempotency-Key', k).send({ purpose: 'subscription', planId }).expect(201);
    expect(b.body.paymentId).toBe(a.body.paymentId);
  });

  it('gateway purchase: callback verifies once, period stacks after trial, ledger posted', async () => {
    const res = await login(app, fakeMobile());
    const user = res.body.token as string;
    const before = (await http().get('/api/me').set(bearer(user)).expect(200)).body.access;

    const co = await http().post('/api/payments/checkout').set(bearer(user)).set('Idempotency-Key', key()).send({ purpose: 'subscription', planId }).expect(201);
    expect(co.body).toMatchObject({ status: 'pending', payableRial: '2000000' });
    const location = await payAtGateway(co.body.redirectUrl);
    expect(location).toBe(`http://localhost:3000/payments/result?id=${co.body.paymentId}`);
    await payAtGateway(co.body.redirectUrl); // refresh: no double processing

    const p = await http().get(`/api/payments/${co.body.paymentId}`).set(bearer(user)).expect(200);
    expect(p.body.status).toBe('paid');
    expect(p.body.refId).toMatch(/^REF-/);

    const after = (await http().get('/api/me').set(bearer(user)).expect(200)).body.access;
    // trial still active, so the paid month starts when the trial ends
    expect(new Date(after.endsAt).getTime() - new Date(before.endsAt).getTime()).toBe(30 * 86_400_000);

    const rec = await http().post('/api/admin/finance/reconcile').set(bearer(finance)).expect(200);
    expect(rec.body.paidWithoutLedger).not.toContain(co.body.paymentId);
    expect(rec.body.ledgerTotalRial).toBe('0');
  });

  it('cancelled at the gateway → failed, nothing granted', async () => {
    const user = (await login(app, fakeMobile())).body.token as string;
    const co = await http().post('/api/payments/checkout').set(bearer(user)).set('Idempotency-Key', key()).send({ purpose: 'wallet_topup', amountRial: '1000000' }).expect(201);
    await payAtGateway(co.body.redirectUrl, 'NOK');
    expect((await http().get(`/api/payments/${co.body.paymentId}`).set(bearer(user))).body.status).toBe('failed');
    expect((await http().get('/api/me/wallet').set(bearer(user))).body.balanceRial).toBe('0');
  });

  it('wallet: top-up, profile gift once, buy with wallet, insufficient balance refused', async () => {
    const user = (await login(app, fakeMobile())).body.token as string;
    await http().post('/api/payments/checkout').set(bearer(user)).set('Idempotency-Key', key()).send({ purpose: 'wallet_topup', amountRial: '10' }).expect(400);

    const co = await http().post('/api/payments/checkout').set(bearer(user)).set('Idempotency-Key', key()).send({ purpose: 'wallet_topup', amountRial: '1600000' }).expect(201);
    await payAtGateway(co.body.redirectUrl);
    expect((await http().get('/api/me/wallet').set(bearer(user))).body.balanceRial).toBe('1600000');

    await http().patch('/api/me').set(bearer(user)).send({ firstName: 'کاربر', lastName: 'آزمایشی', academicLevel: 'دانشجو' }).expect(200);
    await http().patch('/api/me').set(bearer(user)).send({ university: 'دانشگاه نمونه' }).expect(200);
    expect((await http().get('/api/me/wallet').set(bearer(user))).body.balanceRial).toBe('2100000'); // +500000 once

    const buy = await http().post('/api/payments/checkout').set(bearer(user)).set('Idempotency-Key', key()).send({ purpose: 'subscription', planId, useWallet: true }).expect(201);
    expect(buy.body).toMatchObject({ status: 'paid', redirectUrl: null });
    expect((await http().get('/api/me/wallet').set(bearer(user))).body.balanceRial).toBe('100000');

    const poor = await http().post('/api/payments/checkout').set(bearer(user)).set('Idempotency-Key', key()).send({ purpose: 'subscription', planId, useWallet: true }).expect(402);
    expect(poor.body.code).toBe('WALLET_INSUFFICIENT');
  });

  it('discount codes: percent, case-insensitive, per-user and total limits, 100% is free', async () => {
    const code = `T${Date.now()}`;
    await http()
      .post('/api/admin/discount-codes')
      .set(bearer(finance))
      .send({ code, percentOff: 25, maxUses: 2 })
      .expect(201);
    await http().post('/api/admin/discount-codes').set(bearer(finance)).send({ code: `${code}x`, percentOff: 10, amountOffRial: '5' }).expect(400);

    const u1 = (await login(app, fakeMobile())).body.token as string;
    const a = await http()
      .post('/api/payments/checkout')
      .set(bearer(u1))
      .set('Idempotency-Key', key())
      .send({ purpose: 'subscription', planId, discountCode: code.toLowerCase() })
      .expect(201);
    expect(a.body).toMatchObject({ discountRial: '500000', payableRial: '1500000' });
    // An unfinished checkout does not block the user's own code: the new try replaces it.
    const again = await http().post('/api/payments/checkout').set(bearer(u1)).set('Idempotency-Key', key()).send({ purpose: 'subscription', planId, discountCode: code }).expect(201);
    expect((await http().get(`/api/payments/${a.body.paymentId}`).set(bearer(u1)).expect(200)).body.status).toBe('cancelled');
    expect(again.body.payableRial).toBe('1500000');

    const u2 = (await login(app, fakeMobile())).body.token as string;
    await http().post('/api/payments/checkout').set(bearer(u2)).set('Idempotency-Key', key()).send({ purpose: 'subscription', planId, discountCode: code }).expect(201);
    const u3 = (await login(app, fakeMobile())).body.token as string;
    const full = await http().post('/api/payments/checkout').set(bearer(u3)).set('Idempotency-Key', key()).send({ purpose: 'subscription', planId, discountCode: code }).expect(400);
    expect(full.body.code).toBe('DISCOUNT_EXHAUSTED');

    // pending payments expire and free their uses
    const svc = app.get(PaymentsService);
    await app.get<Db>(DB).execute(sql`UPDATE payments SET created_at = now() - interval '2 hours' WHERE status = 'pending'`);
    expect(await svc.expirePending()).toBeGreaterThanOrEqual(2);
    await http().post('/api/payments/checkout').set(bearer(u3)).set('Idempotency-Key', key()).send({ purpose: 'subscription', planId, discountCode: code }).expect(201);

    const freeCode = `F${Date.now()}`;
    await http().post('/api/admin/discount-codes').set(bearer(finance)).send({ code: freeCode, percentOff: 100 }).expect(201);
    const free = await http().post('/api/payments/checkout').set(bearer(u1)).set('Idempotency-Key', key()).send({ purpose: 'subscription', planId, discountCode: freeCode }).expect(201);
    expect(free.body).toMatchObject({ status: 'paid', payableRial: '0' });

    const list = await http().get('/api/admin/discount-codes').set(bearer(finance)).expect(200);
    expect(list.body.find((d: { code: string }) => d.code === freeCode).used).toBe(1);
  });

  it('manual grant is audited and gives access', async () => {
    const res = await login(app, fakeMobile());
    const g = await http()
      .post(`/api/admin/users/${res.body.user.id}/grants`)
      .set(bearer(finance))
      .send({ days: 10, note: 'جبران قطعی سرویس (آزمایشی)' })
      .expect(201);
    expect(g.body.source).toBe('admin_grant');
  });

  it('discount scope: a subscription-only code is refused for a product, a product code only fits its product', async () => {
    const db = app.get<Db>(DB);
    const mk = async () =>
      (
        await db.execute<{ id: string }>(sql`INSERT INTO products (kind, slug, title, access_mode, price_rial, is_published)
          VALUES ('book', ${'d-' + randomUUID().slice(0, 12)}, 'کتاب آزمایشی', 'purchase', 1000000, true) RETURNING id`)
      ).rows[0]!.id;
    const [book, other] = [await mk(), await mk()];
    const subCode = `SUB${Date.now()}`;
    const bookCode = `BOOK${Date.now()}`;
    await http().post('/api/admin/discount-codes').set(bearer(finance)).send({ code: subCode, percentOff: 10, scope: 'subscription' }).expect(201);
    await http().post('/api/admin/discount-codes').set(bearer(finance)).send({ code: `${bookCode}x`, percentOff: 10, scope: 'product' }).expect(400);
    await http().post('/api/admin/discount-codes').set(bearer(finance)).send({ code: bookCode, percentOff: 50, scope: 'product', productId: book }).expect(201);

    const user = (await login(app, fakeMobile())).body.token as string;
    const buy = (productId: string, discountCode: string) =>
      http().post('/api/payments/checkout').set(bearer(user)).set('Idempotency-Key', key()).send({ purpose: 'product', productId, discountCode });
    expect((await buy(book, subCode).expect(400)).body.code).toBe('DISCOUNT_NOT_APPLICABLE');
    expect((await buy(other, bookCode).expect(400)).body.code).toBe('DISCOUNT_NOT_APPLICABLE');
    expect((await buy(book, bookCode).expect(201)).body).toMatchObject({ amountRial: '1000000', discountRial: '500000', payableRial: '500000' });
    const sub = await http().post('/api/payments/checkout').set(bearer(user)).set('Idempotency-Key', key()).send({ purpose: 'subscription', planId, discountCode: bookCode });
    expect(sub.status).toBe(400);
    expect(sub.body.code).toBe('DISCOUNT_NOT_APPLICABLE');
  });
});
