import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { CatalogService } from '../src/modules/catalog/catalog.service.js';
import { bearer, createTestApp, fakeMobile, login } from './helpers.js';

/** Products, access modes and single-product checkout (ADR-0015). All data is synthetic. */
describe('catalog (e2e)', () => {
  let app: INestApplication;
  let db: Db;
  const http = () => request(app.getHttpServer());
  const tag = Date.now().toString(36);
  const day = 86_400_000;

  async function product(v: { kind?: string; mode: string; price?: number | null; sale?: number | null; saleEnds?: Date | null; days?: number | null; published?: boolean; sort?: number }) {
    const slug = `t-${tag}-${randomUUID().slice(0, 8)}`;
    const r = await db.execute<{ id: string }>(sql`
      INSERT INTO products (kind, slug, title, access_mode, price_rial, sale_price_rial, sale_ends_at, access_days, is_published, sort_order)
      VALUES (${v.kind ?? 'book'}::product_kind, ${slug}, ${'محصول ' + slug}, ${v.mode}::access_mode, ${v.price ?? null}, ${v.sale ?? null},
              ${v.saleEnds?.toISOString() ?? null}, ${v.days ?? null}, ${v.published ?? true}, ${v.sort ?? 0})
      RETURNING id`);
    app.get(CatalogService).invalidate();
    return { id: r.rows[0]!.id, slug };
  }

  /** A logged-in user whose sign-up trial was taken away, so only free/owned products open. */
  async function userWithoutAccess() {
    const res = await login(app, fakeMobile());
    await db.execute(sql`UPDATE subscription_periods SET revoked_at = now() WHERE user_id = ${res.body.user.id}`);
    return { token: res.body.token as string, id: res.body.user.id as string };
  }

  async function payAtGateway(redirectUrl: string) {
    const url = new URL(redirectUrl);
    url.searchParams.set('status', 'OK');
    await http().get(`${url.pathname}${url.search}`).expect(303);
  }

  async function buy(token: string, productId: string) {
    const co = await http().post('/api/payments/checkout').set(bearer(token)).set('Idempotency-Key', randomUUID()).send({ purpose: 'product', productId }).expect(201);
    return co.body as { paymentId: string; redirectUrl: string; payableRial: string; amountRial: string };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Db>(DB);
  });
  afterAll(async () => app.close());

  it('lists published products publicly with the sale price, pages by cursor', async () => {
    const onSale = await product({ mode: 'purchase', price: 1_000_000, sale: 600_000, saleEnds: new Date(Date.now() + day), sort: -1000 });
    const hidden = await product({ mode: 'free', published: false, sort: -1000 });
    const deleted = await product({ mode: 'free', sort: -1000 });
    await db.execute(sql`UPDATE products SET deleted_at = now() WHERE id = ${deleted.id}`);
    app.get(CatalogService).invalidate();

    const first = await http().get('/api/catalog/book?limit=1').expect(200);
    expect(first.body.items).toHaveLength(1);
    const all: { id: string; price: unknown }[] = [...first.body.items];
    let cursor = first.body.nextCursor as string | null;
    while (cursor) {
      const next = await http().get(`/api/catalog/book?limit=50&cursor=${cursor}`).expect(200);
      all.push(...next.body.items);
      cursor = next.body.nextCursor;
    }
    const found = all.find((p) => p.id === onSale.id);
    expect(found?.price).toMatchObject({ listRial: '1000000', payableRial: '600000', onSale: true });
    expect(all.some((p) => p.id === hidden.id || p.id === deleted.id)).toBe(false);
    await http().get('/api/catalog/book?cursor=garbage').expect(400);
    await http().get('/api/catalog/unknown-kind').expect(400);
  });

  it('access follows the mode: free opens, subscription needs a period, purchase needs ownership', async () => {
    const u = await userWithoutAccess();
    const free = await product({ mode: 'free' });
    const sub = await product({ mode: 'subscription' });
    const sold = await product({ mode: 'purchase', price: 500_000 });
    const item = async (slug: string) => (await http().get(`/api/catalog/item/${slug}`).set(bearer(u.token)).expect(200)).body;
    expect((await item(free.slug)).access).toMatchObject({ canUse: true, reason: 'free' });
    expect((await item(sub.slug)).access).toMatchObject({ canUse: false });
    expect((await item(sub.slug)).price).toBeNull();
    expect((await item(sold.slug)).access).toMatchObject({ canUse: false });
  });

  it('buying a time-limited product grants access; renewing early extends from the old end', async () => {
    const u = await userWithoutAccess();
    const p = await product({ mode: 'purchase', price: 300_000, days: 30 });
    const co = await buy(u.token, p.id);
    expect(co.payableRial).toBe('300000');
    await payAtGateway(co.redirectUrl);
    await payAtGateway(co.redirectUrl); // a refresh or gateway retry never grants twice
    const first = (await http().get(`/api/catalog/item/${p.slug}`).set(bearer(u.token)).expect(200)).body.access;
    expect(first).toMatchObject({ canUse: true, reason: 'owned' });
    const firstEnd = new Date(first.endsAt).getTime();
    expect(Math.abs(firstEnd - (Date.now() + 30 * day))).toBeLessThan(60_000);

    const again = await buy(u.token, p.id);
    await payAtGateway(again.redirectUrl);
    const second = (await http().get(`/api/catalog/item/${p.slug}`).set(bearer(u.token)).expect(200)).body.access;
    expect(new Date(second.endsAt).getTime() - firstEnd).toBe(30 * day);

    const mine = (await http().get('/api/catalog/mine').set(bearer(u.token)).expect(200)).body;
    expect(mine.find((m: { id: string }) => m.id === p.id)).toMatchObject({ active: true });
    const ledger = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM ledger_transactions WHERE idempotency_key = ${'payment:' + co.paymentId}`);
    expect(ledger.rows[0]!.n).toBe(1);
  });

  it('the sale price is frozen at checkout even if the sale ends before the callback', async () => {
    const u = await userWithoutAccess();
    const p = await product({ mode: 'subscription_or_purchase', price: 900_000, sale: 450_000, saleEnds: new Date(Date.now() + day) });
    const co = await buy(u.token, p.id);
    expect(co).toMatchObject({ amountRial: '450000', payableRial: '450000' });
    await db.execute(sql`UPDATE products SET sale_ends_at = now() - interval '1 minute' WHERE id = ${p.id}`);
    await payAtGateway(co.redirectUrl);
    const pay = (await http().get(`/api/payments/${co.paymentId}`).set(bearer(u.token)).expect(200)).body;
    expect(pay.status).toBe('paid');
    expect((await http().get(`/api/catalog/item/${p.slug}`).set(bearer(u.token)).expect(200)).body.access).toMatchObject({ canUse: true, endsAt: null });
  });

  it('refuses products that are not sold alone, and a second purchase of a permanent product', async () => {
    const u = await userWithoutAccess();
    const sub = await product({ mode: 'subscription' });
    const free = await product({ mode: 'free' });
    const send = (productId: string) =>
      http().post('/api/payments/checkout').set(bearer(u.token)).set('Idempotency-Key', randomUUID()).send({ purpose: 'product', productId });
    expect((await send(sub.id).expect(409)).body.code).toBe('NOT_FOR_SALE');
    expect((await send(free.id).expect(409)).body.code).toBe('NOT_FOR_SALE');
    await send(randomUUID()).expect(404);

    const forever = await product({ mode: 'purchase', price: 100_000 });
    await payAtGateway((await buy(u.token, forever.id)).redirectUrl);
    expect((await send(forever.id).expect(409)).body.code).toBe('ALREADY_OWNED');
  });

  it('a removed product disappears from the shop but owners keep it', async () => {
    const owner = await userWithoutAccess();
    const other = await userWithoutAccess();
    const p = await product({ mode: 'purchase', price: 200_000 });
    await payAtGateway((await buy(owner.token, p.id)).redirectUrl);
    await db.execute(sql`UPDATE products SET deleted_at = now() WHERE id = ${p.id}`);
    expect((await http().get(`/api/catalog/item/${p.slug}`).set(bearer(owner.token)).expect(200)).body.access.canUse).toBe(true);
    await http().get(`/api/catalog/item/${p.slug}`).set(bearer(other.token)).expect(404);
  });

  it('listing and access lookups use indexes, not a full scan (5,000 products)', async () => {
    await db.execute(sql`
      INSERT INTO products (kind, slug, title, access_mode, is_published, sort_order)
      SELECT (ARRAY['course','channel','podcast','book'])[1 + g % 4]::product_kind, 'perf-' || ${tag} || '-' || g, 'محصول ' || g, 'free', g % 5 <> 0, g % 100
      FROM generate_series(1, 5000) g`);
    const owner = await userWithoutAccess();
    await db.execute(sql`INSERT INTO product_entitlements (user_id, product_id, source)
      SELECT ${owner.id}, id, 'admin_grant' FROM products WHERE slug LIKE ${'perf-' + tag + '-%'}`);
    await db.execute(sql`ANALYZE products`);
    await db.execute(sql`ANALYZE product_entitlements`);
    const plan = async (q: ReturnType<typeof sql>) => (await db.execute<{ 'QUERY PLAN': string }>(sql`EXPLAIN ${q}`)).rows.map((r) => r['QUERY PLAN']).join('\n');
    const list = await plan(sql`SELECT * FROM products WHERE kind = 'book' AND is_published AND deleted_at IS NULL ORDER BY sort_order, id LIMIT 21`);
    expect(list).toContain('products_listing_idx');
    expect(list).not.toMatch(/Seq Scan on products/);
    const slug = await plan(sql`SELECT * FROM products WHERE slug = 'perf-x' AND is_published`);
    expect(slug).toContain('products_slug_uq');
    const own = await plan(sql`SELECT ends_at FROM product_entitlements WHERE user_id = ${owner.id} AND product_id = ${randomUUID()}`);
    expect(own).toMatch(/Index (Only )?Scan using product_entitlements_/);
    expect(own).not.toMatch(/Seq Scan/);
    await db.execute(sql`DELETE FROM product_entitlements WHERE user_id = ${owner.id}`);
    await db.execute(sql`DELETE FROM products WHERE slug LIKE ${'perf-' + tag + '-%'}`);
  });

  it('the public list is cacheable', async () => {
    const r = await http().get('/api/catalog/course').expect(200);
    expect(r.headers['cache-control']).toBe('public, max-age=30, stale-while-revalidate=120');
  });
});
