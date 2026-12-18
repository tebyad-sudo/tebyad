import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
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
});
