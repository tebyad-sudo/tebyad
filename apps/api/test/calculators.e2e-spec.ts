import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

/** Fake sample calculator (not clinical guidance): a points score with bands. */
const definition = {
  inputs: [
    { key: 'age', label: 'سن', type: 'number', min: 0, max: 120 },
    { key: 'smoker', label: 'سیگاری', type: 'boolean' },
    { key: 'grade', label: 'درجه', type: 'select', options: [{ value: 0, label: 'کم' }, { value: 2, label: 'زیاد' }] },
  ],
  outputs: [
    {
      key: 'score',
      label: 'امتیاز',
      expr: '(age >= 65 ? 1 : 0) + smoker + grade',
      decimals: 0,
      bands: [{ when: 'score >= 2', text: 'پرخطر', level: 'danger' }, { when: 'true', text: 'کم‌خطر', level: 'normal' }],
    },
  ],
};

describe('medical calculators and bookmarks (e2e)', () => {
  let app: INestApplication;
  let admin: { token: string };
  const http = () => request(app.getHttpServer());
  const slug = `sample-score-${Date.now()}`;

  beforeAll(async () => {
    app = await createTestApp();
    admin = await loginAsAdmin(app, ['content_admin']);
  });
  afterAll(async () => {
    await app.close();
  });

  it('rejects invalid formulas, blocks publishing until test cases pass, re-drafts on edit', async () => {
    const bad = await http()
      .post('/api/admin/calculators')
      .set(bearer(admin.token))
      .send({ slug, title: 'نمونه', definition: { ...definition, outputs: [{ key: 'x', label: 'x', expr: 'process.exit()' }] }, testCases: [] })
      .expect(400);
    expect(bad.body.code).toBe('CALCULATOR_INVALID');

    const created = await http().post('/api/admin/calculators').set(bearer(admin.token)).send({ slug, title: 'امتیاز نمونه', definition, testCases: [] }).expect(201);
    const id = created.body.id as string;
    expect((await http().post(`/api/admin/calculators/${id}/status`).set(bearer(admin.token)).send({ status: 'published' }).expect(400)).body.code).toBe('TESTS_REQUIRED');

    const wrongTests = [{ inputs: { age: 70, smoker: 1, grade: 0 }, expected: { score: 5 } }];
    await http().put(`/api/admin/calculators/${id}`).set(bearer(admin.token)).send({ slug, title: 'امتیاز نمونه', definition, testCases: wrongTests }).expect(200);
    const failed = await http().post(`/api/admin/calculators/${id}/status`).set(bearer(admin.token)).send({ status: 'published' }).expect(400);
    expect(failed.body.code).toBe('TESTS_FAILED');

    const preview = await http().post('/api/admin/calculators/preview').set(bearer(admin.token)).send({ definition, testCases: wrongTests }).expect(200);
    expect(preview.body.tests[0].problems[0]).toMatch(/expected 5, got 2/);

    const goodTests = [
      { inputs: { age: 70, smoker: 1, grade: 0 }, expected: { score: 2 }, expectedBands: { score: 'پرخطر' } },
      { inputs: { age: 30, smoker: 0, grade: 0 }, expected: { score: 0 }, expectedBands: { score: 'کم‌خطر' } },
    ];
    await http().put(`/api/admin/calculators/${id}`).set(bearer(admin.token)).send({ slug, title: 'امتیاز نمونه', definition, testCases: goodTests }).expect(200);
    const pub = await http().post(`/api/admin/calculators/${id}/status`).set(bearer(admin.token)).send({ status: 'published' }).expect(200);
    expect(pub.body.status).toBe('published');
    expect(pub.body.reviewedAt).toBeTruthy();

    const user = (await login(app, fakeMobile())).body.token as string;
    const list = await http().get('/api/calculators').set(bearer(user)).expect(200);
    expect(list.body.some((c: { slug: string }) => c.slug === slug)).toBe(true);
    const computed = await http().post(`/api/calculators/${slug}/compute`).set(bearer(user)).send({ inputs: { age: 80, smoker: 0, grade: 2 } }).expect(200);
    expect(computed.body.results[0]).toMatchObject({ key: 'score', value: 3, band: { text: 'پرخطر' } });
    const outOfRange = await http().post(`/api/calculators/${slug}/compute`).set(bearer(user)).send({ inputs: { age: 200, smoker: 0, grade: 2 } }).expect(400);
    expect(outOfRange.body.code).toBe('CALCULATOR_INPUT');

    // Any edit sends it back to draft (must be re-tested and re-published).
    const edited = await http().put(`/api/admin/calculators/${id}`).set(bearer(admin.token)).send({ slug, title: 'امتیاز نمونه ۲', definition, testCases: goodTests }).expect(200);
    expect(edited.body.status).toBe('draft');
    await http().get(`/api/calculators/${slug}`).set(bearer(user)).expect(404);

    const users = await http().get('/api/admin/calculators').set(bearer(user)).expect(403);
    expect(users.body.code).toBe('FORBIDDEN');
  });

  it('bookmarks are idempotent and only for published articles', async () => {
    const cat = await http().post('/api/admin/clinical/categories').set(bearer(admin.token)).send({ title: 'نشان', slug: `bm-${Date.now()}` }).expect(201);
    const art = await http().post('/api/admin/clinical/articles').set(bearer(admin.token)).send({ categoryId: cat.body.id, title: 'مطلب نشان', sections: [] }).expect(201);
    const a = { id: art.body.id as string };
    const user = (await login(app, fakeMobile())).body.token as string;
    await http().put(`/api/me/bookmarks/${a.id}`).set(bearer(user)).expect(404); // draft
    await http().post(`/api/admin/clinical/articles/${a.id}/status`).set(bearer(admin.token)).send({ status: 'published' }).expect(200);
    await http().put(`/api/me/bookmarks/${a.id}`).set(bearer(user)).expect(200);
    await http().put(`/api/me/bookmarks/${a.id}`).set(bearer(user)).expect(200);
    expect((await http().get('/api/me/bookmarks').set(bearer(user)).expect(200)).body).toHaveLength(1);
    await http().delete(`/api/me/bookmarks/${a.id}`).set(bearer(user)).expect(200);
    expect((await http().get('/api/me/bookmarks').set(bearer(user)).expect(200)).body).toHaveLength(0);
    await http().put('/api/me/bookmarks/00000000-0000-4000-8000-000000000000').set(bearer(user)).expect(404);
  });
});
