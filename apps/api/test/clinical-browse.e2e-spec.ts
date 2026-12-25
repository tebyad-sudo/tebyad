import { readFile } from 'node:fs/promises';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { TINY_PNG } from './anki-fixture.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

/** Category browsing, view ranking, article media and content gaps (reference §4.2, §5.2, CLIN-01). */
describe('clinical browsing and media (e2e)', () => {
  let app: INestApplication;
  let admin: string;
  let user: string;
  let catId: string;
  let subId: string;
  const ids: string[] = [];
  const http = () => request(app.getHttpServer());
  const tag = `t${Date.now()}`;

  async function article(categoryId: string, title: string) {
    const a = await http().post('/api/admin/clinical/articles').set(bearer(admin)).send({ categoryId, title, sections: [{ heading: 'اوردر / نسخه', html: '<p>متن نمونه</p>' }] }).expect(201);
    await http().post(`/api/admin/clinical/articles/${a.body.id}/status`).set(bearer(admin)).send({ status: 'published' }).expect(200);
    return a.body.id as string;
  }

  beforeAll(async () => {
    app = await createTestApp();
    admin = (await loginAsAdmin(app, ['content_admin'])).token;
    user = (await login(app, fakeMobile())).body.token as string;
    catId = (await http().post('/api/admin/clinical/categories').set(bearer(admin)).send({ title: 'قلب نمونه', slug: `${tag}-card` }).expect(201)).body.id;
    subId = (await http().post('/api/admin/clinical/categories').set(bearer(admin)).send({ title: 'زیر', slug: `${tag}-sub`, parentId: catId }).expect(201)).body.id;
    ids.push(await article(catId, `اوردر نمونه ${tag} الف`), await article(subId, `اوردر نمونه ${tag} ب`));
  });
  afterAll(async () => app.close());

  it('has the main sections of the clinical assistant', async () => {
    const tree = (await http().get('/api/clinical/categories').expect(200)).body as { slug: string }[];
    const slugs = tree.map((c) => c.slug);
    for (const s of ['orders', 'drugs', 'ddx', 'diseases', 'approach', 'dictionary', 'ecg']) expect(slugs).toContain(s);
  });

  it('lists a category subtree, most viewed first; opening counts a view', async () => {
    let list = (await http().get(`/api/clinical/categories/${catId}/articles`).expect(200)).body;
    expect(list.total).toBe(2);
    await http().get(`/api/clinical/articles/${ids[1]}`).set(bearer(user)).expect(200);
    await http().get(`/api/clinical/articles/${ids[1]}`).set(bearer(user)).expect(200);
    list = (await http().get(`/api/clinical/categories/${catId}/articles`).expect(200)).body;
    expect(list.items.map((i: { id: string }) => i.id)).toEqual([ids[1], ids[0]]);
    await http().get('/api/clinical/categories/00000000-0000-4000-8000-000000000000/articles').expect(404);
  });

  it('search ties are broken by views', async () => {
    const res = (await http().get('/api/clinical/search').query({ q: `اوردر نمونه ${tag}` }).set(bearer(user)).expect(200)).body;
    expect(res.items.slice(0, 2).map((i: { id: string }) => i.id)).toEqual([ids[1], ids[0]]);
  });

  it('cover and gallery are public; audio and link need a subscription', async () => {
    const id = ids[0]!;
    const cover = (await http().post(`/api/admin/clinical/articles/${id}/cover`).set(bearer(admin)).attach('file', Buffer.from(TINY_PNG), 'c.png').expect(201)).body.coverPath as string;
    await http().get(cover).expect(200).expect('content-type', 'image/png');
    const g = (await http().post(`/api/admin/clinical/articles/${id}/gallery`).set(bearer(admin)).attach('file', Buffer.from(TINY_PNG), 'g.png').expect(201)).body.gallery;
    expect(g).toHaveLength(1);
    await http().post(`/api/admin/clinical/articles/${id}/gallery`).set(bearer(admin)).attach('file', Buffer.from('x'), 'g.svg').expect(400);

    const mp3 = await readFile(new URL('../src/db/seed-assets/silence-2s.mp3', import.meta.url));
    const audio = (await http().post(`/api/admin/clinical/articles/${id}/audio`).set(bearer(admin)).attach('file', mp3, 'a.mp3').expect(201)).body.media;
    expect(audio.type).toBe('audio');
    const a = (await http().get(`/api/clinical/articles/${id}`).set(bearer(user)).expect(200)).body;
    expect(a).toMatchObject({ coverPath: cover, gallery: g, media: { type: 'audio', url: audio.url } });
    expect(a).not.toHaveProperty('mediaKey');
    await http().get(audio.url).expect(401);
    await http().get(audio.url).set(bearer(user)).expect(200).expect('content-type', 'audio/mpeg');

    await http().put(`/api/admin/clinical/articles/${id}/media`).set(bearer(admin)).send({ media: { type: 'video', url: 'http://insecure.example/v.mp4' } }).expect(400);
    const link = (await http().put(`/api/admin/clinical/articles/${id}/media`).set(bearer(admin)).send({ media: { type: 'video', url: 'https://media.example/v.mp4' } }).expect(200)).body.media;
    expect(link.url).toBe(`/api/media/clinical/${id}/link`);
    const r = await http().get(link.url).set(bearer(user)).expect(302);
    expect(r.headers.location).toBe('https://media.example/v.mp4');
    await http().get(audio.url).set(bearer(user)).expect(404); // old audio no longer served

    // a logged-in user without access gets 402
    const db = app.get<Db>(DB);
    const lapsed = await login(app, fakeMobile());
    await db.execute(sql`UPDATE subscription_periods SET starts_at = now() - interval '2 day', ends_at = now() - interval '1 day' WHERE user_id = ${lapsed.body.user.id}`);
    await http().get(link.url).set(bearer(lapsed.body.token)).expect(402);
  });

  it('reports searches with no result to the content team', async () => {
    const letters = 'ضصثقفغعهخحجچپشسیبلاتنمکگظطزرذدو';
    const q = Array.from({ length: 12 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
    for (let i = 0; i < 2; i++) await http().get('/api/clinical/search').query({ q }).set(bearer(user)).expect(200);
    const gaps = (await http().get('/api/admin/clinical/search-gaps').set(bearer(admin)).expect(200)).body as { query: string; count: number; users: number }[];
    expect(gaps.find((g) => g.query === q)).toMatchObject({ count: 2, users: 1 });
    await http().get('/api/admin/clinical/search-gaps').set(bearer(user)).expect(403);
  });
});
