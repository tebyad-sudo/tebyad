import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { CatalogService } from '../src/modules/catalog/catalog.service.js';
import { productFileKey, sha256Hex } from '../src/modules/catalog/product-files.js';
import { StorageProvider } from '../src/modules/storage/storage.js';
import { bearer, createTestApp, fakeMobile, login } from './helpers.js';

/** Podcasts, books and their protected files (DEC-066). Files are tiny synthetic bytes. */
describe('catalog media (e2e)', () => {
  let app: INestApplication;
  let db: Db;
  let storage: StorageProvider;
  const http = () => request(app.getHttpServer());

  async function product(kind: 'podcast' | 'book', mode: string, price: number | null = null) {
    const slug = `m-${randomUUID().slice(0, 12)}`;
    const r = await db.execute<{ id: string }>(sql`
      INSERT INTO products (kind, slug, title, access_mode, price_rial, is_published)
      VALUES (${kind}::product_kind, ${slug}, 'نمونه', ${mode}::access_mode, ${price}, true) RETURNING id`);
    const id = r.rows[0]!.id;
    await db.execute(kind === 'podcast' ? sql`INSERT INTO podcasts (id, host) VALUES (${id}, 'میزبان نمونه')` : sql`INSERT INTO books (id, author) VALUES (${id}, 'نویسنده نمونه')`);
    app.get(CatalogService).invalidate();
    return { id, slug };
  }

  async function stored(productId: string, ext: string, bytes: Buffer) {
    const file = `${sha256Hex(bytes).slice(0, 32)}.${ext}`;
    await storage.put(productFileKey(productId, file), bytes);
    return { file, key: productFileKey(productId, file) };
  }

  async function userWithoutAccess() {
    const res = await login(app, fakeMobile());
    await db.execute(sql`UPDATE subscription_periods SET revoked_at = now() WHERE user_id = ${res.body.user.id}`);
    return res.body.token as string;
  }

  async function grant(token: string, productId: string) {
    const me = await http().get('/api/me').set(bearer(token)).expect(200);
    await db.execute(sql`INSERT INTO product_entitlements (user_id, product_id, source) VALUES (${me.body.id ?? me.body.user?.id}, ${productId}, 'admin_grant')`);
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Db>(DB);
    storage = app.get(StorageProvider);
  });
  afterAll(async () => app.close());

  it('book file: hidden and 402 without access, streamed with Range after a grant', async () => {
    const u = await userWithoutAccess();
    const b = await product('book', 'purchase', 100_000);
    const pdf = Buffer.from('%PDF-1.4 synthetic test book');
    const { file, key } = await stored(b.id, 'pdf', pdf);
    await db.execute(sql`UPDATE books SET file_key = ${key} WHERE id = ${b.id}`);

    const before = (await http().get(`/api/catalog/item/${b.slug}`).set(bearer(u)).expect(200)).body;
    expect(before.book).toMatchObject({ author: 'نویسنده نمونه', file: null });
    await http().get(`/api/media/products/${b.id}/${file}`).set(bearer(u)).expect(402);
    await http().get(`/api/media/products/${b.id}/${file}`).expect(401);

    await grant(u, b.id);
    const after = (await http().get(`/api/catalog/item/${b.slug}`).set(bearer(u)).expect(200)).body;
    expect(after.book.file).toEqual({ kind: 'upload', url: `/api/media/products/${b.id}/${file}` });
    const full = await http().get(after.book.file.url).set(bearer(u)).expect(200);
    expect(full.headers['content-type']).toBe('application/pdf');
    expect(full.headers['cache-control']).toMatch(/^private/);
    const part = await http().get(after.book.file.url).set(bearer(u)).set('Range', 'bytes=0-3').expect(206);
    expect(part.headers['content-range']).toBe(`bytes 0-3/${pdf.length}`);
    expect(Buffer.from(part.body).toString()).toBe('%PDF');
    await http().get(after.book.file.url).set(bearer(u)).set('Range', 'bytes=9999-').expect(416);
  });

  it('external book link: 302 only after the access check, never shown before', async () => {
    const u = await userWithoutAccess();
    const b = await product('book', 'purchase', 100_000);
    await db.execute(sql`UPDATE books SET file_url = 'https://files.example.test/book.pdf' WHERE id = ${b.id}`);
    await http().get(`/api/media/products/${b.id}/link`).set(bearer(u)).expect(402);
    await grant(u, b.id);
    const detail = (await http().get(`/api/catalog/item/${b.slug}`).set(bearer(u)).expect(200)).body;
    expect(detail.book.file).toEqual({ kind: 'link', url: `/api/media/products/${b.id}/link` });
    const r = await http().get(detail.book.file.url).set(bearer(u)).expect(302);
    expect(r.headers['location']).toBe('https://files.example.test/book.pdf');
  });

  it('podcast: free-preview episode plays without access, paid episode does not', async () => {
    const u = await userWithoutAccess();
    const p = await product('podcast', 'subscription');
    const free = await stored(p.id, 'mp3', Buffer.from('ID3 free sample'));
    const paid = await stored(p.id, 'mp3', Buffer.from('ID3 paid episode'));
    await db.execute(sql`INSERT INTO podcast_episodes (podcast_id, title, audio_key, is_free_preview, sort_order) VALUES
      (${p.id}, 'قسمت رایگان', ${free.key}, true, 0), (${p.id}, 'قسمت اشتراکی', ${paid.key}, false, 1)`);
    await db.execute(sql`INSERT INTO podcast_episodes (podcast_id, title, audio_url, is_free_preview, sort_order) VALUES (${p.id}, 'قسمت لینکی', 'https://cdn.example.test/e3.mp3', false, 2)`);

    const d = (await http().get(`/api/catalog/item/${p.slug}`).set(bearer(u)).expect(200)).body;
    expect(d.podcast.host).toBe('میزبان نمونه');
    expect(d.podcast.episodes.map((e: { audio: unknown }) => e.audio === null)).toEqual([false, true, true]);
    const ok = await http().get(d.podcast.episodes[0].audio.url).set(bearer(u)).expect(200);
    expect(ok.headers['content-type']).toBe('audio/mpeg');
    await http().get(`/api/media/products/${p.id}/${paid.file}`).set(bearer(u)).expect(402);
    const linkEp = d.podcast.episodes[2].id as string;
    await http().get(`/api/media/products/${p.id}/link?episode=${linkEp}`).set(bearer(u)).expect(402);
  });

  it('a removed product: 404 for others and at checkout, owners still stream it', async () => {
    const owner = await userWithoutAccess();
    const other = await userWithoutAccess();
    const b = await product('book', 'purchase', 100_000);
    const { file, key } = await stored(b.id, 'pdf', Buffer.from('%PDF removed'));
    await db.execute(sql`UPDATE books SET file_key = ${key} WHERE id = ${b.id}`);
    await grant(owner, b.id);
    await db.execute(sql`UPDATE products SET deleted_at = now() WHERE id = ${b.id}`);
    await http().get(`/api/media/products/${b.id}/${file}`).set(bearer(owner)).expect(200);
    await http().get(`/api/media/products/${b.id}/${file}`).set(bearer(other)).expect(404);
    await http().post('/api/payments/checkout').set(bearer(other)).set('Idempotency-Key', randomUUID()).send({ purpose: 'product', productId: b.id }).expect(404);
  });

  it('rejects file names that are not content hashes', async () => {
    const u = await userWithoutAccess();
    const b = await product('book', 'free');
    await http().get(`/api/media/products/${b.id}/..%2F..%2Fetc%2Fpasswd`).set(bearer(u)).expect(400);
    await http().get(`/api/media/products/${b.id}/notahash.pdf`).set(bearer(u)).expect(400);
  });
});
