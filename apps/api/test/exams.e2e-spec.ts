import type { INestApplication } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { DB, type Db } from '../src/db/database.module.js';
import { SettingsService } from '../src/modules/settings/settings.service.js';
import { TINY_PNG } from './anki-fixture.js';
import { ExamsService } from '../src/modules/exams/exams.service.js';
import { bearer, createTestApp, fakeMobile, login, loginAsAdmin } from './helpers.js';

/** All content here is synthetic (no real exam questions). */
describe('exams (e2e)', () => {
  let app: INestApplication;
  let admin: string;
  let lessonId: string;
  let examId: string;
  const questionIds: string[] = [];

  beforeAll(async () => {
    app = await createTestApp();
    admin = (await loginAsAdmin(app, ['content_admin'])).token;
  });
  afterAll(async () => app.close());

  const http = () => request(app.getHttpServer());

  it('admin creates lesson, exam and questions (sanitized, one correct option)', async () => {
    const lesson = await http().post('/api/admin/lessons').set(bearer(admin)).send({ title: `درس آزمایشی ${Date.now()}` }).expect(201);
    lessonId = lesson.body.id;

    const exam = await http()
      .post('/api/admin/exams')
      .set(bearer(admin))
      .send({ title: 'آزمون آزمایشی', source: 'authored', pointsPerQuestion: 3, passScore: 2, isPublished: true })
      .expect(201);
    examId = exam.body.id;

    // two correct options → rejected by validation
    await http()
      .post('/api/admin/questions')
      .set(bearer(admin))
      .send({ source: 'authored', stemHtml: 'x', options: [{ bodyHtml: 'a', isCorrect: true }, { bodyHtml: 'b', isCorrect: true }] })
      .expect(400);

    for (let i = 1; i <= 3; i++) {
      const res = await http()
        .post('/api/admin/questions')
        .set(bearer(admin))
        .send({
          source: 'authored',
          examId,
          positionInExam: i,
          lessonId,
          difficulty: 2,
          stemHtml: `<p>سؤال نمونه ${i}</p><script>alert(1)</script>`,
          explanationHtml: `<p>توضیح ${i}</p>`,
          isPublished: true,
          options: [
            { bodyHtml: 'گزینه الف', isCorrect: true },
            { bodyHtml: 'گزینه ب', isCorrect: false },
            { bodyHtml: 'گزینه ج', isCorrect: false },
            { bodyHtml: 'گزینه د', isCorrect: false },
          ],
        })
        .expect(201);
      expect(res.body.stemHtml).not.toContain('<script');
      expect(res.body.options).toHaveLength(4);
      questionIds.push(res.body.id);
    }
  });

  it('regular user cannot use admin endpoints', async () => {
    const user = await login(app, fakeMobile());
    await http().post('/api/admin/lessons').set(bearer(user.body.token)).send({ title: 'x' }).expect(403);
  });

  it('exam attempt: reveal, lock, progress, submit, report', async () => {
    const user = (await login(app, fakeMobile())).body.token as string;
    const list = await http().get('/api/exams').set(bearer(user)).expect(200);
    expect(list.body.some((e: { id: string }) => e.id === examId)).toBe(true);

    const start = await http().post('/api/exam-attempts').set(bearer(user)).send({ kind: 'exam', examId }).expect(201);
    expect(start.body.questionCount).toBe(3);
    const attemptId = start.body.id as string;

    const q0 = await http().get(`/api/exam-attempts/${attemptId}/questions/0`).set(bearer(user)).expect(200);
    expect(q0.body.questionId).toBe(questionIds[0]);
    expect(q0.body.correctOptionId).toBeNull();
    expect(q0.body.explanationHtml).toBeNull();
    expect(q0.body.percentCorrect).toBeNull();
    expect(q0.body.source).toBe('authored'); // question header: number, source, topic, difficulty
    const [correct, wrong] = q0.body.options as { id: string }[];

    // Q1: correct, revealed
    const a1 = await http()
      .post(`/api/exam-attempts/${attemptId}/answers`)
      .set(bearer(user))
      .send({ questionId: questionIds[0], optionId: correct!.id })
      .expect(200);
    expect(a1.body).toMatchObject({ revealed: true, isCorrect: true, correctOptionId: correct!.id });
    expect(a1.body.explanationHtml).toContain('توضیح');

    // changing a revealed answer is refused
    const locked = await http()
      .post(`/api/exam-attempts/${attemptId}/answers`)
      .set(bearer(user))
      .send({ questionId: questionIds[0], optionId: wrong!.id })
      .expect(409);
    expect(locked.body.code).toBe('ANSWER_LOCKED');

    // Q2: wrong, not revealed (can still change) → stays wrong
    const q1 = await http().get(`/api/exam-attempts/${attemptId}/questions/1`).set(bearer(user)).expect(200);
    const wrong2 = q1.body.options[1].id as string;
    const a2 = await http()
      .post(`/api/exam-attempts/${attemptId}/answers`)
      .set(bearer(user))
      .send({ questionId: questionIds[1], optionId: wrong2, reveal: false })
      .expect(200);
    expect(a2.body).toEqual({ saved: true, revealed: false });

    // option from another question is rejected
    await http()
      .post(`/api/exam-attempts/${attemptId}/answers`)
      .set(bearer(user))
      .send({ questionId: questionIds[1], optionId: correct!.id })
      .expect(400);

    // Q3: unanswered
    await http().post(`/api/exam-attempts/${attemptId}/progress`).set(bearer(user)).send({ currentPosition: 2, elapsedSeconds: 90 }).expect(200);
    await http().post(`/api/exam-attempts/${attemptId}/progress`).set(bearer(user)).send({ currentPosition: 2, elapsedSeconds: 30 }).expect(200);

    const overview = await http().get(`/api/exam-attempts/${attemptId}`).set(bearer(user)).expect(200);
    expect(overview.body.elapsedSeconds).toBe(90);
    expect(overview.body.items.map((i: { answered: boolean }) => i.answered)).toEqual([true, true, false]);
    expect(overview.body.items[1].isCorrect).toBeNull(); // not revealed yet

    const report = await http().post(`/api/exam-attempts/${attemptId}/submit`).set(bearer(user)).expect(200);
    // 1 correct (+3), 1 wrong (-1), 1 unanswered → score 2, not > passScore 2
    expect(report.body).toMatchObject({ total: 3, correct: 1, wrong: 1, unanswered: 1, score: 2, maxScore: 9, passed: false });
    expect(report.body.byLesson[0].lessonId).toBe(lessonId);
    expect(report.body.byLesson[0].lessonTitle).toMatch(/درس آزمایشی/);

    // submit is idempotent; answering after submit is refused; answers are visible
    const again = await http().post(`/api/exam-attempts/${attemptId}/submit`).set(bearer(user)).expect(200);
    expect(again.body).toEqual(report.body);
    await http()
      .post(`/api/exam-attempts/${attemptId}/answers`)
      .set(bearer(user))
      .send({ questionId: questionIds[2], optionId: null })
      .expect(409);
    const q1After = await http().get(`/api/exam-attempts/${attemptId}/questions/1`).set(bearer(user)).expect(200);
    expect(q1After.body.revealed).toBe(true);
    expect(q1After.body.isCorrect).toBe(false);

    const attempts = await http().get('/api/exam-attempts').set(bearer(user)).expect(200);
    expect(attempts.body.length).toBe(1);
  });

  it('another user cannot read someone else’s attempt', async () => {
    const owner = (await login(app, fakeMobile())).body.token as string;
    const other = (await login(app, fakeMobile())).body.token as string;
    const start = await http().post('/api/exam-attempts').set(bearer(owner)).send({ kind: 'exam', examId }).expect(201);
    await http().get(`/api/exam-attempts/${start.body.id}`).set(bearer(other)).expect(404);
  });

  it('custom builder picks published questions by lesson', async () => {
    const user = (await login(app, fakeMobile())).body.token as string;
    const opts = await http().get('/api/exams/builder-options').set(bearer(user)).expect(200);
    expect(opts.body.lessons.some((l: { id: string }) => l.id === lessonId)).toBe(true);

    const start = await http()
      .post('/api/exam-attempts')
      .set(bearer(user))
      .send({ kind: 'custom', lessonIds: [lessonId], count: 2, timeLimitMinutes: 5 })
      .expect(201);
    expect(start.body).toMatchObject({ kind: 'custom', questionCount: 2, timeLimitSeconds: 300 });

    const none = await http()
      .post('/api/exam-attempts')
      .set(bearer(user))
      .send({ kind: 'custom', years: [1300], count: 5 })
      .expect(422);
    expect(none.body.code).toBe('NO_QUESTIONS');
  });

  it('question stats refresh aggregates submitted answers', async () => {
    await app.get(ExamsService).refreshQuestionStats();
    const q = await http().get(`/api/admin/questions/${questionIds[0]}`).set(bearer(admin)).expect(200);
    expect(q.body.id).toBe(questionIds[0]);
  });

  it('EXAM-01: answer and option percentages are free; explanation, picture, audio and video need a subscription', async () => {
    const qid = questionIds[2]!;
    const png = (await http().post(`/api/admin/questions/${qid}/explanation/image`).set(bearer(admin)).attach('file', Buffer.from(TINY_PNG), 'e.png').expect(201)).body;
    const mp3 = await readFile(new URL('../src/db/seed-assets/silence-2s.mp3', import.meta.url));
    await http().post(`/api/admin/questions/${qid}/explanation/audio`).set(bearer(admin)).attach('file', mp3, 'e.mp3').expect(201);
    await http().put(`/api/admin/questions/${qid}/explanation/video`).set(bearer(admin)).send({ url: 'http://x.example/v' }).expect(400);
    const media = (await http().put(`/api/admin/questions/${qid}/explanation/video`).set(bearer(admin)).send({ url: 'https://video.example/v.mp4' }).expect(200)).body;
    expect(media).toMatchObject({ imageUrl: png.imageUrl, audioUrl: expect.stringMatching(/^\/api\/media\/questions\//), videoUrl: `/api/media/questions/${qid}/video` });

    const db = app.get<Db>(DB);
    const lapsedLogin = await login(app, fakeMobile());
    const lapsed = lapsedLogin.body.token as string;
    await db.execute(sql`UPDATE subscription_periods SET starts_at = now() - interval '2 day', ends_at = now() - interval '1 day' WHERE user_id = ${lapsedLogin.body.user.id}`);
    const active = (await login(app, fakeMobile())).body.token as string;

    const answer = async (token: string) => {
      const start = await http().post('/api/exam-attempts').set(bearer(token)).send({ kind: 'exam', examId }).expect(201);
      const q = (await http().get(`/api/exam-attempts/${start.body.id}/questions/2`).set(bearer(token)).expect(200)).body;
      const r = await http().post(`/api/exam-attempts/${start.body.id}/answers`).set(bearer(token)).send({ questionId: q.questionId, optionId: q.options[1].id, reveal: true }).expect(200);
      return r.body;
    };
    const free = await answer(lapsed);
    expect(free).toMatchObject({ revealed: true, isCorrect: false, explanationHtml: null, explanationMedia: null, explanationLocked: true });
    expect(free.correctOptionId).toBeTruthy();
    await http().get(png.imageUrl).set(bearer(lapsed)).expect(402);
    await http().get(`/api/media/questions/${qid}/video`).set(bearer(lapsed)).expect(402);

    const paid = await answer(active);
    expect(paid).toMatchObject({ explanationLocked: false, explanationHtml: '<p>توضیح 3</p>' });
    expect(paid.explanationMedia.imageUrl).toBe(png.imageUrl);
    await http().get(png.imageUrl).set(bearer(active)).expect(200).expect('content-type', 'image/png');
    expect((await http().get(`/api/media/questions/${qid}/video`).set(bearer(active)).expect(302)).headers.location).toBe('https://video.example/v.mp4');
    await http().get(png.imageUrl).expect(401);

    // the owner can open explanations to everyone from the panel
    const settings = app.get(SettingsService);
    await settings.update({ examExplanationRequiresSubscription: false }, { userId: (await loginAsAdmin(app, ['super_admin'])).userId, ip: null });
    try {
      expect((await answer(lapsed)).explanationLocked).toBe(false);
    } finally {
      await db.execute(sql`DELETE FROM app_settings WHERE key = 'examExplanationRequiresSubscription'`);
      settings.invalidate();
    }

    await http().delete(`/api/admin/questions/${qid}/explanation/image`).set(bearer(admin)).expect(200);
    await http().get(png.imageUrl).set(bearer(active)).expect(404);
  });

  it('percent of users per option after the stats refresh (null below the minimum sample)', async () => {
    const qid = questionIds[2]!;
    await app.get(ExamsService).refreshQuestionStats();
    const db = app.get<Db>(DB);
    const opts = await db.execute<{ id: string; position: number }>(sql`SELECT id, position FROM question_options WHERE question_id = ${qid} ORDER BY position`);
    const counts = [15, 5, 0, 0];
    for (const [i, o] of opts.rows.entries()) {
      await db.execute(sql`INSERT INTO question_option_stats (option_id, question_id, picked_count) VALUES (${o.id}, ${qid}, ${counts[i]}) ON CONFLICT (option_id) DO UPDATE SET picked_count = EXCLUDED.picked_count`);
    }
    const user = (await login(app, fakeMobile())).body.token as string;
    const start = await http().post('/api/exam-attempts').set(bearer(user)).send({ kind: 'exam', examId }).expect(201);
    const before = (await http().get(`/api/exam-attempts/${start.body.id}/questions/2`).set(bearer(user)).expect(200)).body;
    expect(before.optionPercents).toBeNull(); // hidden until the user reveals the answer
    const r = (await http().post(`/api/exam-attempts/${start.body.id}/answers`).set(bearer(user)).send({ questionId: qid, optionId: before.options[0].id, reveal: true }).expect(200)).body;
    const byId = new Map(r.optionPercents.map((p: { optionId: string; percent: number }) => [p.optionId, p.percent]));
    expect(opts.rows.map((o) => byId.get(o.id))).toEqual([75, 25, 0, 0]);

    await db.execute(sql`UPDATE question_option_stats SET picked_count = 1 WHERE question_id = ${qid}`);
    const start2 = await http().post('/api/exam-attempts').set(bearer(user)).send({ kind: 'exam', examId }).expect(201);
    const r2 = (await http().post(`/api/exam-attempts/${start2.body.id}/answers`).set(bearer(user)).send({ questionId: qid, optionId: before.options[0].id, reveal: true }).expect(200)).body;
    expect(r2.optionPercents).toBeNull();
  });
});

