import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DB, type Db } from '../src/db/database.module.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

describe('offline clinical library sync (e2e)', () => {
  let app: INestApplication;
  let admin: { token: string };
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    admin = await loginAsAdmin(app, ['content_admin']);
  });
  afterAll(async () => {
    await app.close();
  });

  async function publish(categoryId: string, title: string) {
    const a = await http().post('/api/admin/clinical/articles').set(bearer(admin.token)).send({ categoryId, title, sections: [{ heading: 'بخش', html: `<p>${title}</p>` }] }).expect(201);
    await http().post(`/api/admin/clinical/articles/${a.body.id}/status`).set(bearer(admin.token)).send({ status: 'published' }).expect(200);
    return a.body.id as string;
  }

  it('pages through a full download, then returns only changes and removals since the last sync', async () => {
    const cat = await http().post('/api/admin/clinical/categories').set(bearer(admin.token)).send({ title: 'آفلاین', slug: `off-${Date.now()}` }).expect(201);
    const ids = [];
    for (let i = 0; i < 12; i++) ids.push(await publish(cat.body.id, `مقاله آفلاین ${i}`));
    const draft = await http().post('/api/admin/clinical/articles').set(bearer(admin.token)).send({ categoryId: cat.body.id, title: 'پیش‌نویس', sections: [] }).expect(201);

    const user = (await login(app, fakeMobile())).body.token as string; // trial gives access
    const seen = new Set<string>();
    let cursor: string | null = null;
    let first: { nextSince: string; accessEndsAt: string; offlineMaxDays: number } | null = null;
    do {
      const page: request.Response = await http().get('/api/clinical/offline/sync').query({ limit: 10, ...(cursor ? { cursor } : {}) }).set(bearer(user)).expect(200);
      first ??= page.body;
      for (const a of page.body.articles) seen.add(a.id);
      expect(page.body.removed).toEqual([]);
      cursor = page.body.nextCursor;
    } while (cursor);
    for (const id of ids) expect(seen.has(id)).toBe(true);
    expect(seen.has(draft.body.id)).toBe(false);
    expect(new Date(first!.accessEndsAt).getTime()).toBeGreaterThan(Date.now());
    expect(first!.offlineMaxDays).toBe(14);

    // Move the sync point past existing rows, then change two articles.
    const db = app.get<Db>(DB);
    await db.execute(sql`UPDATE clinical_articles SET updated_at = now() - interval '1 hour'`);
    const since = new Date(Date.now() - 10 * 60_000).toISOString();
    await http().post(`/api/admin/clinical/articles/${ids[0]}/status`).set(bearer(admin.token)).send({ status: 'archived' }).expect(200);
    await http().put(`/api/admin/clinical/articles/${ids[1]}`).set(bearer(admin.token)).send({ categoryId: cat.body.id, title: 'ویرایش شد', sections: [], expectedVersion: 1 }).expect(200);
    const delta = await http().get('/api/clinical/offline/sync').query({ since }).set(bearer(user)).expect(200);
    expect(delta.body.removed).toEqual([ids[0]]);
    expect(delta.body.articles.map((a: { id: string; title: string }) => [a.id, a.title])).toEqual([[ids[1], 'ویرایش شد']]);
    expect(delta.body.nextCursor).toBeNull();

    await http().get('/api/clinical/offline/sync').query({ cursor: 'garbage' }).set(bearer(user)).expect(400);
  });

  it('needs an active subscription', async () => {
    const res = await login(app, fakeMobile());
    const db = app.get<Db>(DB);
    await db.execute(sql`UPDATE subscription_periods SET revoked_at = now() WHERE user_id = ${res.body.user.id}`);
    const r = await http().get('/api/clinical/offline/sync').set(bearer(res.body.token)).expect(402);
    expect(r.body.code).toBe('SUBSCRIPTION_REQUIRED');
  });

  it('exposes the VAPID public key config (push off when not configured)', async () => {
    const r = await http().get('/api/notifications/push-config').expect(200);
    expect(r.body).toEqual({ enabled: false, publicKey: null });
  });
});
