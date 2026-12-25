import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { ArticleIndexer } from '../src/modules/clinical/article-indexer.js';
import { image, makeDocx, p, table } from './docx-fixture.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

describe('Admin clinical content (roles, sanitize, versions, Word import)', () => {
  let app: INestApplication;
  let admin: { token: string; userId: string };
  let categoryId: string;

  beforeAll(async () => {
    app = await createTestApp();
    admin = await loginAsAdmin(app, ['content_admin']);
  });
  afterAll(async () => {
    await app.close();
  });

  it('rejects users without the content_admin role', async () => {
    const user = await login(app, fakeMobile());
    await request(app.getHttpServer()).get('/api/admin/clinical/articles').set(bearer(user.body.token)).expect(403);
    await request(app.getHttpServer()).get('/api/admin/clinical/articles').expect(401);
  });

  it('creates a category tree and blocks cycles', async () => {
    const slug = `cat-${Date.now()}`;
    const parent = await request(app.getHttpServer())
      .post('/api/admin/clinical/categories')
      .set(bearer(admin.token))
      .send({ title: 'دسته آزمون', slug })
      .expect(201);
    const child = await request(app.getHttpServer())
      .post('/api/admin/clinical/categories')
      .set(bearer(admin.token))
      .send({ title: 'زیر دسته', slug: `${slug}-child`, parentId: parent.body.id })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/admin/clinical/categories/${parent.body.id}`)
      .set(bearer(admin.token))
      .send({ parentId: child.body.id })
      .expect(400);
    await request(app.getHttpServer()).post('/api/admin/clinical/categories').set(bearer(admin.token)).send({ title: 'x', slug }).expect(409);
    categoryId = parent.body.id;
  });

  it('sanitizes HTML, versions every edit, detects conflicts and rolls back', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/admin/clinical/articles')
      .set(bearer(admin.token))
      .send({
        categoryId,
        title: 'مقاله <b>آزمون</b>',
        sections: [{ heading: 'بخش', html: '<p onclick="x()">متن نسخه یک</p><script>alert(1)</script><a href="javascript:alert(1)">لینک</a>' }],
      })
      .expect(201);
    const id = created.body.id as string;
    expect(created.body.title).toBe('مقاله آزمون');
    expect(created.body.sections[0].html).not.toMatch(/script|onclick|javascript:/);
    expect(created.body.status).toBe('draft');

    const v2 = await request(app.getHttpServer())
      .put(`/api/admin/clinical/articles/${id}`)
      .set(bearer(admin.token))
      .send({ categoryId, title: 'مقاله آزمون', sections: [{ heading: 'بخش', html: '<p>متن نسخه دو</p>' }], expectedVersion: 1 })
      .expect(200);
    expect(v2.body.version).toBe(2);

    const conflict = await request(app.getHttpServer())
      .put(`/api/admin/clinical/articles/${id}`)
      .set(bearer(admin.token))
      .send({ categoryId, title: 'x', sections: [], expectedVersion: 1 })
      .expect(409);
    expect(conflict.body.currentVersion).toBe(2);

    const rolled = await request(app.getHttpServer())
      .post(`/api/admin/clinical/articles/${id}/rollback`)
      .set(bearer(admin.token))
      .send({ version: 1 })
      .expect(200);
    expect(rolled.body.version).toBe(3);
    expect(rolled.body.sections[0].html).toContain('نسخه یک');

    const revs = await request(app.getHttpServer()).get(`/api/admin/clinical/articles/${id}/revisions`).set(bearer(admin.token)).expect(200);
    expect(revs.body.map((r: { version: number }) => r.version)).toEqual([1, 2, 3]);

    await request(app.getHttpServer())
      .post(`/api/admin/clinical/articles/${id}/status`)
      .set(bearer(admin.token))
      .send({ status: 'published' })
      .expect(200);

    const db = app.get<Db>(DB);
    const audit = await db.execute(sql`SELECT action FROM audit_logs WHERE entity_id = ${id} ORDER BY id`);
    expect(audit.rows.map((r) => r.action)).toEqual(['article.create', 'article.update', 'article.update', 'article.published']);

    // Chunking for RAG
    const n = await app.get(ArticleIndexer).reindex(id);
    expect(n).toBe(1);
  });

  it('imports a Word file into title, summary and sections', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/admin/clinical/articles/import-docx')
      .set(bearer(admin.token))
      .field('categoryId', categoryId)
      .attach('file', new URL('./fixtures/sample-article.docx', import.meta.url).pathname)
      .expect(201);
    expect(res.body.article.title).toBe('مقاله نمونه ورود از ورد');
    expect(res.body.article.summary).toContain('خلاصه نمونه');
    expect(res.body.article.sections.map((s: { heading: string }) => s.heading)).toEqual(['تعریف', 'درمان']);
    expect(res.body.article.sections[1].html).toContain('<strong>متن پررنگ</strong>');
  });

  it('rejects non-docx uploads', async () => {
    await request(app.getHttpServer())
      .post('/api/admin/clinical/articles/import-docx')
      .set(bearer(admin.token))
      .field('categoryId', categoryId)
      .attach('file', Buffer.from('not a zip'), 'evil.docx')
      .expect(400);
  });

  it('bulk Word import: many files per request, pictures to storage, equations and tables kept, duplicates skipped', async () => {
    const stamp = Date.now();
    const eq = '<m:oMath><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f></m:oMath>';
    const doc = (title: string) => makeDocx(p(title, 'Title') + p('بخش', 'Heading1') + `<w:p>${eq}</w:p>` + table([['الف', 'ب']]) + image());
    const send = (files: [Buffer, string][], onDuplicate?: string) => {
      const r = request(app.getHttpServer()).post('/api/admin/clinical/articles/import-docx-bulk').set(bearer(admin.token)).field('categoryId', categoryId);
      if (onDuplicate) r.field('onDuplicate', onDuplicate);
      for (const [b, n] of files) r.attach('files', b, n);
      return r;
    };
    const first = await send([
      [doc(`مطلب اول ${stamp}`), 'a.docx'],
      [doc(`مطلب دوم ${stamp}`), 'b.docx'],
      [Buffer.from('not a zip'), 'bad.docx'],
    ]).expect(201);
    expect(first.body).toMatchObject({ created: 2, failed: 1, skipped: 0 });
    const id = first.body.results[0].articleId as string;
    const art = await request(app.getHttpServer()).get(`/api/admin/clinical/articles/${id}`).set(bearer(admin.token)).expect(200);
    const html = art.body.sections[0].html as string;
    expect(html).toContain('<mfrac>');
    expect(html).toContain('<table>');
    const src = /src="(\/api\/media\/clinical-inline\/[a-f0-9]{32}\.png)"/.exec(html)?.[1];
    expect(src).toBeDefined();
    const img = await request(app.getHttpServer()).get(src!).expect(200);
    expect(img.headers['content-type']).toBe('image/png');

    const again = await send([[doc(`مطلب اول ${stamp}`), 'a.docx']]).expect(201);
    expect(again.body).toMatchObject({ created: 0, skipped: 1 });
    const upd = await send([[doc(`مطلب اول ${stamp}`), 'a.docx']], 'update').expect(201);
    expect(upd.body).toMatchObject({ updated: 1 });
    expect(upd.body.results[0].articleId).toBe(id);
  });
});
