import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

/** Catalog admin (DEC-066). Synthetic products and files only. */
describe('admin catalog (e2e)', () => {
  let app: INestApplication;
  let db: Db;
  let admin: string;
  const http = () => request(app.getHttpServer());
  const slug = () => `a-${randomUUID().slice(0, 12)}`;
  const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Db>(DB);
    admin = (await loginAsAdmin(app, ['content_admin'])).token;
  });
  afterAll(async () => app.close());

  const create = (body: Record<string, unknown>) => http().post('/api/admin/catalog/products').set(bearer(admin)).send(body);

  it('creates every kind with its own row', async () => {
    for (const kind of ['course', 'channel', 'podcast', 'book'] as const) {
      const r = await create({ kind, slug: slug(), title: `نمونه ${kind}`, accessMode: 'subscription', host: kind === 'podcast' ? 'میزبان' : undefined, author: kind === 'book' ? 'نویسنده' : undefined }).expect(201);
      expect(r.body.kind).toBe(kind);
      if (kind === 'course' || kind === 'channel') expect(r.body.course.certificateThresholdPercent).toBe(50);
      if (kind === 'podcast') expect(r.body.podcast.host).toBe('میزبان');
      if (kind === 'book') expect(r.body.book.author).toBe('نویسنده');
    }
    await create({ kind: 'flashcard_deck', slug: slug(), title: 'x', accessMode: 'free' }).expect(400);
  });

  it('validates pricing, sale window and links', async () => {
    expect((await create({ kind: 'book', slug: slug(), title: 'x', accessMode: 'purchase' }).expect(400)).body.code).toBe('PRICE_REQUIRED');
    expect((await create({ kind: 'book', slug: slug(), title: 'x', accessMode: 'purchase', priceRial: '1000', salePriceRial: '1000' }).expect(400)).body.code).toBe('SALE_NOT_BELOW_PRICE');
    const start = new Date(Date.now() + 86_400_000).toISOString();
    expect(
      (await create({ kind: 'book', slug: slug(), title: 'x', accessMode: 'purchase', priceRial: '1000', salePriceRial: '500', saleStartsAt: start, saleEndsAt: new Date().toISOString() }).expect(400)).body.code,
    ).toBe('SALE_WINDOW');
    const b = (await create({ kind: 'book', slug: slug(), title: 'x', accessMode: 'free' }).expect(201)).body;
    await http().put(`/api/admin/catalog/products/${b.id}/book-file`).set(bearer(admin)).send({ fileUrl: 'http://insecure.example.test/b.pdf' }).expect(400);
    const ok = await http().put(`/api/admin/catalog/products/${b.id}/book-file`).set(bearer(admin)).send({ fileUrl: 'https://files.example.test/b.pdf' }).expect(200);
    expect(ok.body).toEqual({ fileKey: null, fileUrl: 'https://files.example.test/b.pdf' });
    // Turning a free product into a sold one later still needs a price.
    expect((await http().put(`/api/admin/catalog/products/${b.id}`).set(bearer(admin)).send({ accessMode: 'purchase' }).expect(400)).body.code).toBe('PRICE_REQUIRED');
    const s = slug();
    await create({ kind: 'book', slug: s, title: 'x', accessMode: 'free' }).expect(201);
    expect((await create({ kind: 'book', slug: s, title: 'y', accessMode: 'free' }).expect(409)).body.code).toBe('SLUG_EXISTS');
  });

  it('timed sale and access length show up in the public catalog', async () => {
    const ends = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const p = (await create({ kind: 'course', slug: slug(), title: 'دوره فروشی', accessMode: 'subscription_or_purchase', priceRial: '2000000', salePriceRial: '1500000', saleEndsAt: ends, accessDays: 90, isPublished: true }).expect(201)).body;
    const u = (await login(app, fakeMobile())).body.token as string;
    const item = (await http().get(`/api/catalog/item/${p.slug}`).set(bearer(u)).expect(200)).body;
    expect(item.price).toMatchObject({ listRial: '2000000', payableRial: '1500000', onSale: true, saleEndsAt: ends });
    expect(item.accessDays).toBe(90);
  });

  it('cover upload is public, sanitized description, audit rows written', async () => {
    const p = (await create({ kind: 'podcast', slug: slug(), title: '<b>پادکست</b>', description: '<p>متن</p><script>alert(1)</script>', accessMode: 'free', isPublished: true }).expect(201)).body;
    expect(p.title).not.toContain('<b>');
    expect(p.description).not.toContain('<script>');
    const c = await http().post(`/api/admin/catalog/products/${p.id}/cover`).set(bearer(admin)).attach('file', PNG, 'cover.png').expect(201);
    expect(c.body.coverPath).toMatch(new RegExp(`^/api/media/products/${p.id}/public/[a-f0-9]{32}\\.png$`));
    const img = await http().get(c.body.coverPath).expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    await http().post(`/api/admin/catalog/products/${p.id}/cover`).set(bearer(admin)).attach('file', Buffer.from('MZ'), 'evil.exe').expect(400);
    const audit = await db.execute<{ action: string }>(sql`SELECT action FROM audit_logs WHERE entity_id = ${p.id} ORDER BY created_at`);
    expect(audit.rows.map((r) => r.action)).toEqual(['product.create', 'product.cover']);
  });

  it('podcast episodes: upload, link, not both; delete hides it', async () => {
    const p = (await create({ kind: 'podcast', slug: slug(), title: 'پادکست', accessMode: 'subscription', isPublished: true }).expect(201)).body;
    const base = `/api/admin/catalog/products/${p.id}/episodes`;
    const up = await http().post(base).set(bearer(admin)).field('title', 'قسمت ۱').field('isFreePreview', 'true').attach('file', Buffer.from('ID3 test'), 'e1.mp3').expect(201);
    expect(up.body).toMatchObject({ isFreePreview: true, audioUrl: null });
    expect(up.body.audioKey).toMatch(/\.mp3$/);
    const link = await http().post(base).set(bearer(admin)).send({ title: 'قسمت ۲', audioUrl: 'https://cdn.example.test/2.mp3' }).expect(201);
    await http().post(base).set(bearer(admin)).field('title', 'قسمت ۳').field('audioUrl', 'https://cdn.example.test/3.mp3').attach('file', Buffer.from('ID3'), 'e3.mp3').expect(400);
    await http().delete(`${base}/${link.body.id}`).set(bearer(admin)).expect(200);
    const u = (await login(app, fakeMobile())).body.token as string;
    const item = (await http().get(`/api/catalog/item/${p.slug}`).set(bearer(u)).expect(200)).body;
    expect(item.podcast.episodes.map((e: { title: string }) => e.title)).toEqual(['قسمت ۱']);
  });

  it('soft delete hides, restore brings back; grants and revokes only manual access', async () => {
    const p = (await create({ kind: 'book', slug: slug(), title: 'کتاب', accessMode: 'purchase', priceRial: '100000', isPublished: true }).expect(201)).body;
    await http().delete(`/api/admin/catalog/products/${p.id}`).set(bearer(admin)).expect(200);
    const deleted = (await http().get('/api/admin/catalog/products?deleted=1&kind=book').set(bearer(admin)).expect(200)).body;
    expect(deleted.some((d: { id: string }) => d.id === p.id)).toBe(true);
    const u = await login(app, fakeMobile());
    await http().get(`/api/catalog/item/${p.slug}`).set(bearer(u.body.token)).expect(404);
    await http().post(`/api/admin/catalog/products/${p.id}/restore`).set(bearer(admin)).expect(200);
    await http().get(`/api/catalog/item/${p.slug}`).set(bearer(u.body.token)).expect(200);

    await http().post(`/api/admin/catalog/products/${p.id}/grants`).set(bearer(admin)).send({ userId: u.body.user.id, days: 7 }).expect(200);
    expect((await http().get(`/api/catalog/item/${p.slug}`).set(bearer(u.body.token)).expect(200)).body.access.reason).toBe('owned');
    await http().delete(`/api/admin/catalog/products/${p.id}/grants/${u.body.user.id}`).set(bearer(admin)).expect(200);
    await db.execute(sql`INSERT INTO product_entitlements (user_id, product_id, source) VALUES (${u.body.user.id}, ${p.id}, 'purchase')`);
    await http().delete(`/api/admin/catalog/products/${p.id}/grants/${u.body.user.id}`).set(bearer(admin)).expect(404);
  });

  it('only catalog admins', async () => {
    const user = (await login(app, fakeMobile())).body.token as string;
    await http().get('/api/admin/catalog/products').set(bearer(user)).expect(403);
    const support = (await loginAsAdmin(app, ['support_agent'])).token;
    await http().get('/api/admin/catalog/products').set(bearer(support)).expect(403);
  });
});
