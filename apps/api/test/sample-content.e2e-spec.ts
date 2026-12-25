import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { buildNewApkg, TINY_PNG } from './anki-fixture.js';
import { image, makeDocx, p } from './docx-fixture.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';
import { makeXlsx } from './xlsx-fixture.js';

/** The import formats of the owner's sample files, with synthetic content. */
describe('sample content formats and panel editing (e2e)', () => {
  let app: INestApplication;
  let admin: string;
  let user: string;
  const run = Date.now().toString(36);

  beforeAll(async () => {
    app = await createTestApp();
    admin = (await loginAsAdmin(app, ['content_admin'])).token;
    user = (await login(app, fakeMobile())).body.token;
  });
  afterAll(async () => app.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object = {}) => http().post(`/api/admin${path}`).set(bearer(admin)).send(body);
  const category = async (name: string, parentId?: string) => (await post('/clinical/categories', { title: name, slug: `${name}-${run}`, parentId }).expect(201)).body.id as string;

  describe('clinical', () => {
    it('labelled Word file and a picture become drafts; keywords are searchable but not shown', async () => {
      const root = await category('drugs');
      const child = await category('sub', root);
      const docx = makeDocx([p('عنوان'), p('داروی فرضی'), p('کلمات کلیدی'), p(`واژه${run}`), p('نکات مهم'), p('متن نکته'), image()].join(''));
      const r = await http()
        .post('/api/admin/clinical/articles/import-docx-bulk')
        .set(bearer(admin))
        .field('categoryId', child)
        .attach('files', docx, 'x.docx')
        .attach('files', Buffer.from(TINY_PNG), 'chart.png')
        .expect(201);
      expect(r.body).toMatchObject({ created: 2, failed: 0 });
      const [doc, pic] = r.body.results as { articleId: string; title: string }[];
      expect(doc!.title).toBe('داروی فرضی');

      const picture = await http().get(`/api/admin/clinical/articles/${pic!.articleId}`).set(bearer(admin)).expect(200);
      expect(picture.body.sections[0].html).toMatch(/<img src="\/api\/media\/clinical-inline\/[0-9a-f]+\.png"/);

      // Publishing the parent category reaches articles in subcategories.
      const pub = await post('/clinical/articles/status', { categoryId: root, status: 'published' }).expect(200);
      expect(pub.body.changed).toBe(2);
      const listed = await http().get(`/api/admin/clinical/articles?categoryId=${root}&status=published`).set(bearer(admin)).expect(200);
      expect(listed.body.total).toBe(2);
      const found = await http().get('/api/clinical/search').query({ q: `واژه${run}` }).set(bearer(user)).expect(200);
      expect(JSON.stringify(found.body)).toContain(doc!.articleId);

      // An edit that does not send keywords keeps them.
      const a = (await http().get(`/api/admin/clinical/articles/${doc!.articleId}`).set(bearer(admin)).expect(200)).body;
      expect(a.keywords).toContain(`واژه${run}`);
      const saved = await http().put(`/api/admin/clinical/articles/${a.id}`).set(bearer(admin)).send({ categoryId: child, title: a.title, sections: a.sections, expectedVersion: a.version }).expect(200);
      expect(saved.body.keywords).toEqual(a.keywords);

      await post('/clinical/articles/status', { ids: [a.id], categoryId: root, status: 'draft' }).expect(400);
      await http().post('/api/admin/clinical/articles/status').set(bearer(user)).send({ ids: [a.id], status: 'archived' }).expect(403);
    });

    it('dictionary Excel: same titles merge, a second import skips or updates', async () => {
      const categoryId = await category('dict');
      const file = makeXlsx([
        ['شناسه', 'عنوان', 'خلاصه', 'توضیحات', 'تصویر'],
        [null, 'Alpha', 'معنی یک', 'معنی یک', null],
        [null, 'alpha', 'معنی دو', 'معنی دو', null],
        [null, 'Beta', 'معنی سه', null, null],
      ]);
      const send = (fields: Record<string, string>, f = file) => {
        const r = http().post('/api/admin/clinical/articles/import-excel').set(bearer(admin)).field('categoryId', categoryId);
        for (const [k, v] of Object.entries(fields)) r.field(k, v);
        return r.attach('file', f, 'd.xlsx');
      };
      expect((await send({ dryRun: 'true' }).expect(201)).body).toMatchObject({ created: 2, merged: 1, dryRun: true });
      expect((await send({}).expect(201)).body).toMatchObject({ created: 2, skipped: 0 });
      expect((await send({}).expect(201)).body).toMatchObject({ created: 0, skipped: 2 });
      expect((await send({ onDuplicate: 'update' }).expect(201)).body).toMatchObject({ created: 0, updated: 2 });
      const list = await http().get(`/api/admin/clinical/articles?categoryId=${categoryId}&q=Alpha`).set(bearer(admin)).expect(200);
      const a = await http().get(`/api/admin/clinical/articles/${list.body.items[0].id}`).set(bearer(admin)).expect(200);
      expect(a.body).toMatchObject({ version: 2, status: 'draft', sections: [{ html: '<p>معنی یک</p><p>معنی دو</p>' }] });

      const bad = await send({}, makeXlsx([['عنوان', 'خلاصه'], ['Gamma', null]])).expect(422);
      expect(bad.body.errors).toEqual([{ row: 2, message: expect.any(String) }]);
    });
  });

  describe('exam questions from Word', () => {
    const question = (n: number, answer: string | null) => [p(`سؤال ${n}`), p(`صورت فرضی ${run} ${n}؟`), p('الف) یک'), p('ب) دو'), p('ج) سه'), p('د) چهار'), ...(answer ? [p(`پاسخ صحیح: ${answer}`)] : []), p('پاسخ تشریحی: توضیح')].join('');
    const send = (examId: string, xml: string, dryRun = false) =>
      http().post('/api/admin/questions/import-word').set(bearer(admin)).field('examId', examId).field('dryRun', String(dryRun)).attach('file', makeDocx(xml), 'q.docx');

    it('imports complete questions unpublished, lists the rest, and a corrected file adds only the missing one', async () => {
      const examId = (await post('/exams', { title: 'آزمون فرضی', source: 'national', year: 1400 }).expect(201)).body.id as string;
      const first = question(1, 'ب) دو') + question(2, null) + question(3, 'د) چهار');
      const check = await send(examId, first, true).expect(201);
      expect(check.body).toMatchObject({ found: 3, valid: 2, imported: 0 });
      expect(check.body.problems.filter((x: { skipped: boolean }) => x.skipped)).toMatchObject([{ number: 2, skipped: true }]);

      expect((await send(examId, first).expect(201)).body).toMatchObject({ imported: 2, existing: 0 });
      expect((await send(examId, first.replace(question(2, null), question(2, 'الف) یک'))).expect(201)).body).toMatchObject({ imported: 1, existing: 2 });

      const list = await http().get(`/api/admin/questions?examId=${examId}`).set(bearer(admin)).expect(200);
      expect(list.body.items.map((q: { positionInExam: number; isPublished: boolean }) => [q.positionInExam, q.isPublished])).toEqual([[1, false], [2, false], [3, false]]);
      const q3 = await http().get(`/api/admin/questions/${list.body.items[2].id}`).set(bearer(admin)).expect(200);
      expect(q3.body.year).toBe(1400);
      expect(q3.body.options.map((o: { isCorrect: boolean }) => o.isCorrect)).toEqual([false, false, false, true]);

      expect((await post('/questions/status', { examId, isPublished: true }).expect(200)).body.changed).toBe(3);
      expect((await post('/questions/status', { ids: [q3.body.id], isPublished: false }).expect(200)).body.changed).toBe(1);
      await http().delete(`/api/admin/questions/${q3.body.id}`).set(bearer(admin)).expect(200);
      await http().get(`/api/admin/questions/${q3.body.id}`).set(bearer(admin)).expect(404);
    });

    it('a question users have met cannot be deleted', async () => {
      const examId = (await post('/exams', { title: 'آزمون فرضی ۲', source: 'national', isPublished: true }).expect(201)).body.id as string;
      await send(examId, question(1, 'ب) دو')).expect(201);
      await post('/questions/status', { examId, isPublished: true }).expect(200);
      const id = (await http().get(`/api/admin/questions?examId=${examId}`).set(bearer(admin))).body.items[0].id as string;
      await http().post('/api/exam-attempts').set(bearer(user)).send({ kind: 'exam', examId }).expect(201);
      expect((await http().delete(`/api/admin/questions/${id}`).set(bearer(admin)).expect(409)).body.code).toBe('QUESTION_IN_USE');
    });
  });

  describe('flashcards', () => {
    it('reads the current Anki format: note types, clozes and compressed media', async () => {
      const apkg = await buildNewApkg({
        deckName: 'بسته فرضی',
        notes: [
          { guid: 'n1', fields: ['روی کارت <img src="a b.png">', 'پشت کارت'] },
          { guid: 'n2', fields: ['پایتخت {{c1::فرضی}}'], cloze: true },
        ],
        media: { 'a b.png': TINY_PNG },
      });
      const r = await http().post('/api/admin/flashcards/import').set(bearer(admin)).attach('file', apkg, 'new.apkg').expect(201);
      expect(r.body).toMatchObject({ cards: 2, media: 1, warnings: [] });
      const rows = await app.get<Db>(DB).execute<{ front_html: string }>(sql`SELECT front_html FROM flashcards f JOIN products p ON p.id = f.deck_id WHERE p.title = 'بسته فرضی' ORDER BY f.sort_order`);
      expect(rows.rows[0]!.front_html).toMatch(/src="\/api\/flashcards\/media\/[^"]+\.png"/);
      expect(rows.rows[1]!.front_html).toContain('[...]');
    });

    it('Excel without a header row; incomplete rows stop the import unless they are skipped', async () => {
      const file = makeXlsx([['رو یک', 'پشت یک', 'فصل ۱'], ['رو دو', null, 'فصل ۱'], ['رو سه', 'پشت سه', 'فصل ۲']]);
      const send = (fields: Record<string, string>) => {
        const r = http().post('/api/admin/flashcards/import-excel').set(bearer(admin)).field('title', 'دک فرضی');
        for (const [k, v] of Object.entries(fields)) r.field(k, v);
        return r.attach('file', file, 'c.xlsx');
      };
      expect((await send({}).expect(422)).body.errors).toMatchObject([{ row: 2 }]);
      const r = await send({ skipInvalid: 'true' }).expect(201);
      expect(r.body).toMatchObject({ imported: 2, skipped: [{ row: 2 }], deck: { cardCount: 2, isPublished: false } });
    });
  });

  it('course chapters and videos can be edited, moved, given a picture and removed', async () => {
    const course = (await post('/courses', { slug: `c-${run}`, title: 'دوره فرضی', isPublished: true }).expect(201)).body.id as string;
    const other = (await post('/courses', { slug: `o-${run}`, title: 'دوره دیگر' }).expect(201)).body.id as string;
    const chapter = async (id: string, title: string) => (await post(`/courses/${id}/chapters`, { title }).expect(201)).body.id as string;
    const [one, two, foreign] = [await chapter(course, 'یک'), await chapter(course, 'دو'), await chapter(other, 'غریبه')];
    const db = app.get<Db>(DB);
    const { rows } = await db.execute<{ id: string }>(sql`INSERT INTO course_videos (chapter_id, title, status) VALUES (${one}, 'a', 'ready'), (${one}, 'b', 'ready') RETURNING id`);
    const [a, b] = rows.map((r) => r.id) as [string, string];
    const patch = (id: string, body: object) => http().patch(`/api/admin/courses/videos/${id}`).set(bearer(admin)).send(body);
    expect((await patch(a, { title: 'عنوان نو', chapterId: two, isFreePreview: true, sortOrder: 4 }).expect(200)).body).toMatchObject({ title: 'عنوان نو', chapterId: two, isFreePreview: true, sortOrder: 4 });
    expect((await patch(a, { title: 'نام آخر' }).expect(200)).body).toMatchObject({ title: 'نام آخر', sortOrder: 4, isFreePreview: true });
    await patch(a, { chapterId: foreign }).expect(400);

    await http().post(`/api/admin/courses/videos/${a}/poster`).set(bearer(admin)).attach('file', Buffer.from(TINY_PNG), 'p.png').expect(201);
    const seen = await http().get(`/api/courses/c-${run}`).set(bearer(user)).expect(200);
    const poster = seen.body.chapters.flatMap((c: { videos: { id: string; posterUrl: string | null }[] }) => c.videos).find((v: { id: string }) => v.id === a).posterUrl as string;
    await http().get(poster).expect(200).expect('Content-Type', /png/);

    const del = (path: string) => http().delete(`/api/admin/courses/${path}`).set(bearer(admin));
    await db.execute(sql`INSERT INTO video_progress (user_id, video_id) SELECT id, ${a} FROM users LIMIT 1`);
    expect((await del(`videos/${a}`).expect(409)).body.code).toBe('VIDEO_IN_USE');
    expect((await del(`chapters/${one}`).expect(409)).body.code).toBe('CHAPTER_NOT_EMPTY');
    await del(`videos/${b}`).expect(200);
    await del(`chapters/${one}`).expect(200);
    await http().patch(`/api/admin/courses/chapters/${two}`).set(bearer(admin)).send({ title: 'فصل نو' }).expect(200);
  });
});
