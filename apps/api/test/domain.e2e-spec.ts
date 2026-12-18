import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { seed } from '../src/db/seed.js';
import { LedgerService } from '../src/modules/wallet/ledger.service.js';
import { createTestApp, fakeMobile, login } from './helpers.js';

describe('Profile, clinical search, plans and wallet ledger', () => {
  let app: INestApplication;
  let token: string;
  let userId: string;

  beforeAll(async () => {
    await seed(process.env.DATABASE_URL!);
    app = await createTestApp();
    const res = await login(app, fakeMobile());
    token = res.body.token;
    userId = res.body.user.id;
  });
  afterAll(async () => {
    await app.close();
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  it('marks the profile complete when required fields are filled', async () => {
    const partial = await request(app.getHttpServer()).patch('/api/me').set(auth()).send({ firstName: 'کاربر' }).expect(200);
    expect(partial.body.profileCompleted).toBe(false);
    const full = await request(app.getHttpServer())
      .patch('/api/me')
      .set(auth())
      .send({ lastName: 'آزمایشی', academicLevel: 'دانشجو' })
      .expect(200);
    expect(full.body.profileCompleted).toBe(true);
    await request(app.getHttpServer()).patch('/api/me').set(auth()).send({}).expect(400);
  });

  it('returns the category tree publicly', async () => {
    const res = await request(app.getHttpServer()).get('/api/clinical/categories').expect(200);
    const cardio = res.body.find((c: { slug: string }) => c.slug === 'cardiology');
    expect(cardio.children[0].slug).toBe('hypertension');
  });

  it('finds articles with Arabic letters, ZWNJ and body text', async () => {
    // "فشار" typed with Arabic-free text but searching a word that only exists in the body
    const body = await request(app.getHttpServer()).get('/api/clinical/search').query({ q: 'دارويي' }).set(auth()).expect(200);
    expect(body.body.items.map((i: { title: string }) => i.title)).toContain('رویکرد به فشار خون بالا (نمونه)');

    // Prefix of the last word works ("پنومو" -> "پنومونی")
    const prefix = await request(app.getHttpServer()).get('/api/clinical/search').query({ q: 'پنومو' }).set(auth()).expect(200);
    expect(prefix.body.items[0].title).toContain('پنومونی');
  });

  it('limits search to a category subtree', async () => {
    const tree = await request(app.getHttpServer()).get('/api/clinical/categories');
    const infectious = tree.body.find((c: { slug: string }) => c.slug === 'infectious');
    const res = await request(app.getHttpServer())
      .get('/api/clinical/search')
      .query({ q: 'نمونه', categoryId: infectious.id })
      .set(auth())
      .expect(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    for (const item of res.body.items) expect(item.categoryId).toBe(infectious.id);
  });

  it('serves an article to a user with an active (trial) period', async () => {
    const search = await request(app.getHttpServer()).get('/api/clinical/search').query({ q: 'پنومونی' }).set(auth());
    const res = await request(app.getHttpServer()).get(`/api/clinical/articles/${search.body.items[0].id}`).set(auth()).expect(200);
    expect(Array.isArray(res.body.sections)).toBe(true);
  });

  it('lists active plans with their price as a string', async () => {
    const res = await request(app.getHttpServer()).get('/api/plans').expect(200);
    // other suites may add plans to the shared test database
    expect(res.body.map((p: { code: string }) => p.code)).toEqual(expect.arrayContaining(['monthly', 'quarterly', 'yearly']));
    expect(typeof res.body[0].priceRial).toBe('string');
  });

  describe('wallet ledger', () => {
    let ledger: LedgerService;
    let db: Db;
    beforeAll(() => {
      ledger = app.get(LedgerService);
      db = app.get(DB);
    });

    it('top-up and spend keep a correct balance; posting is idempotent', async () => {
      // This user completed the profile above: PROFILE_GIFT_RIAL (500000 in e2e config) was credited once.
      expect(await ledger.balanceRial(userId)).toBe(500_000n);
      const wallet = await ledger.userWalletAccountId(userId);
      const gateway = await ledger.systemAccountId('gateway_clearing');
      const lines = [
        { accountId: gateway, amountRial: 500_000n },
        { accountId: wallet, amountRial: -500_000n },
      ];
      const first = await ledger.post({ kind: 'wallet_topup', idempotencyKey: `topup-${userId}`, lines });
      const again = await ledger.post({ kind: 'wallet_topup', idempotencyKey: `topup-${userId}`, lines });
      expect(again).toEqual({ transactionId: first.transactionId, duplicate: true });
      expect(await ledger.balanceRial(userId)).toBe(1_000_000n);

      await ledger.spend({
        userId,
        amountRial: 200_000n,
        revenueAccount: 'subscription_revenue',
        kind: 'subscription_purchase',
        idempotencyKey: `spend-${userId}`,
      });
      expect(await ledger.balanceRial(userId)).toBe(800_000n);

      await expect(
        ledger.spend({
          userId,
          amountRial: 999_999_999n,
          revenueAccount: 'subscription_revenue',
          kind: 'subscription_purchase',
          idempotencyKey: `spend2-${userId}`,
        }),
      ).rejects.toMatchObject({ response: { code: 'WALLET_INSUFFICIENT' } });

      const res = await request(app.getHttpServer()).get('/api/me/wallet').set(auth()).expect(200);
      expect(res.body.balanceRial).toBe('800000');
    });

    it('database rejects unbalanced transactions and edits', async () => {
      const wallet = await ledger.userWalletAccountId(userId);
      await expect(
        db.transaction(async (tx) => {
          const r = await tx.execute<{ id: string }>(
            sql`INSERT INTO ledger_transactions (kind, idempotency_key) VALUES ('adjustment', ${'bad-' + userId}) RETURNING id`,
          );
          await tx.execute(sql`INSERT INTO ledger_entries (transaction_id, account_id, amount_rial) VALUES (${r.rows[0]!.id}, ${wallet}, -1000)`);
        }),
      ).rejects.toThrow();
      await expect(db.execute(sql`UPDATE ledger_entries SET amount_rial = 1 WHERE account_id = ${wallet}`)).rejects.toThrow();
    });
  });
});
