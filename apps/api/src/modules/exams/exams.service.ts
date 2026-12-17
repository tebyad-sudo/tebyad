import { HttpStatus, Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { scoreExam, type ExamReport } from '@tebyad/shared';
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env.js';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import {
  attemptAnswers,
  attemptQuestions,
  examAttempts,
  exams,
  lessons,
  questionOptions,
  questions,
  questionStats,
} from '../../db/schema/index.js';
import { JobsService, QUEUES } from '../jobs/jobs.service.js';
import type { AnswerDto, StartAttemptDto } from './exams.schemas.js';

type Attempt = typeof examAttempts.$inferSelect;

/**
 * Question bank and custom exam builder (DEC-030..DEC-034).
 *
 * - Answers belong to an attempt, so exams can be retaken.
 * - "Submit and show answer" reveals correctness + explanation immediately,
 *   in both the bank and the builder (DEC-032). After reveal the answer is final.
 * - The timer is informative only (DEC-034); progress auto-saves and resumes.
 * - "% of users who answered correctly" comes from question_stats, refreshed by
 *   a background job; below EXAM_STATS_MIN_ANSWERS it reports "not enough data".
 */
@Injectable()
export class ExamsService implements OnModuleInit {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly jobs: JobsService,
  ) {}

  onModuleInit() {
    this.jobs.handle(QUEUES.questionStatsRefresh, () => this.refreshQuestionStats(), '*/15 * * * *');
  }

  listLessons() {
    return this.db.select({ id: lessons.id, title: lessons.title }).from(lessons).orderBy(asc(lessons.sortOrder), asc(lessons.title));
  }

  async listExams() {
    return this.db
      .select({
        id: exams.id,
        title: exams.title,
        source: exams.source,
        year: exams.year,
        questionCount: sql<number>`(SELECT count(*)::int FROM ${questions} q WHERE q.exam_id = ${exams.id} AND q.is_published)`,
      })
      .from(exams)
      .where(eq(exams.isPublished, true))
      .orderBy(desc(exams.year), asc(exams.title));
  }

  /** Builder filters: available years per source, for the UI. */
  async builderOptions() {
    const years = await this.db
      .selectDistinct({ year: questions.year })
      .from(questions)
      .where(and(eq(questions.isPublished, true), isNotNull(questions.year)))
      .orderBy(desc(questions.year));
    return { lessons: await this.listLessons(), years: years.map((y) => y.year) };
  }

  async start(userId: string, dto: StartAttemptDto) {
    return this.db.transaction(async (tx) => {
      let questionIds: string[];
      let pointsPerQuestion = 3;
      let passScore: number | null = null;
      let examId: string | null = null;
      let timeLimitSeconds: number | null = null;

      if (dto.kind === 'exam') {
        const [exam] = await tx.select().from(exams).where(and(eq(exams.id, dto.examId), eq(exams.isPublished, true))).limit(1);
        if (!exam) throw new ApiError(HttpStatus.NOT_FOUND, 'EXAM_NOT_FOUND', 'آزمون پیدا نشد');
        const rows = await tx
          .select({ id: questions.id })
          .from(questions)
          .where(and(eq(questions.examId, exam.id), eq(questions.isPublished, true)))
          .orderBy(asc(questions.positionInExam), asc(questions.createdAt));
        questionIds = rows.map((r) => r.id);
        pointsPerQuestion = exam.pointsPerQuestion;
        passScore = exam.passScore;
        examId = exam.id;
      } else {
        const where = and(
          eq(questions.isPublished, true),
          dto.source ? eq(questions.source, dto.source) : undefined,
          dto.lessonIds?.length ? inArray(questions.lessonId, dto.lessonIds) : undefined,
          dto.years?.length ? inArray(questions.year, dto.years) : undefined,
          dto.difficulties?.length ? inArray(questions.difficulty, dto.difficulties) : undefined,
        );
        const rows = await tx.select({ id: questions.id }).from(questions).where(where).orderBy(sql`random()`).limit(dto.count);
        questionIds = rows.map((r) => r.id);
        timeLimitSeconds = dto.timeLimitMinutes ? dto.timeLimitMinutes * 60 : null;
      }
      if (questionIds.length === 0) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'NO_QUESTIONS', 'سؤالی با این شرایط پیدا نشد');

      const [attempt] = await tx
        .insert(examAttempts)
        .values({
          userId,
          kind: dto.kind,
          examId,
          config: dto.kind === 'custom' ? dto : null,
          pointsPerQuestion,
          passScore,
          timeLimitSeconds,
        })
        .returning();
      await tx.insert(attemptQuestions).values(questionIds.map((questionId, position) => ({ attemptId: attempt!.id, position, questionId })));
      return { id: attempt!.id, kind: attempt!.kind, questionCount: questionIds.length, timeLimitSeconds };
    });
  }

  private async ownAttempt(userId: string, attemptId: string): Promise<Attempt> {
    const [a] = await this.db
      .select()
      .from(examAttempts)
      .where(and(eq(examAttempts.id, attemptId), eq(examAttempts.userId, userId)))
      .limit(1);
    if (!a) throw new ApiError(HttpStatus.NOT_FOUND, 'ATTEMPT_NOT_FOUND', 'آزمون پیدا نشد');
    return a;
  }

  async listAttempts(userId: string) {
    return this.db
      .select({
        id: examAttempts.id,
        kind: examAttempts.kind,
        examId: examAttempts.examId,
        examTitle: exams.title,
        startedAt: examAttempts.startedAt,
        submittedAt: examAttempts.submittedAt,
        score: sql<number | null>`(${examAttempts.report} ->> 'score')::float8`,
      })
      .from(examAttempts)
      .leftJoin(exams, eq(exams.id, examAttempts.examId))
      .where(eq(examAttempts.userId, userId))
      .orderBy(desc(examAttempts.startedAt))
      .limit(100);
  }

  /** Overview for the jump list: every position with its answered/revealed state. */
  async getAttempt(userId: string, attemptId: string) {
    const a = await this.ownAttempt(userId, attemptId);
    const items = await this.db
      .select({
        position: attemptQuestions.position,
        questionId: attemptQuestions.questionId,
        answered: sql<boolean>`${attemptAnswers.selectedOptionId} IS NOT NULL`,
        revealed: sql<boolean>`${attemptAnswers.revealedAt} IS NOT NULL`,
        isCorrect: attemptAnswers.isCorrect,
      })
      .from(attemptQuestions)
      .leftJoin(
        attemptAnswers,
        and(eq(attemptAnswers.attemptId, attemptQuestions.attemptId), eq(attemptAnswers.questionId, attemptQuestions.questionId)),
      )
      .where(eq(attemptQuestions.attemptId, attemptId))
      .orderBy(asc(attemptQuestions.position));
    return {
      id: a.id,
      kind: a.kind,
      examId: a.examId,
      currentPosition: a.currentPosition,
      elapsedSeconds: a.elapsedSeconds,
      timeLimitSeconds: a.timeLimitSeconds,
      submittedAt: a.submittedAt,
      report: a.report,
      items: items.map((i) => ({ ...i, isCorrect: i.revealed || a.submittedAt ? i.isCorrect : null })),
    };
  }

  async getQuestion(userId: string, attemptId: string, position: number) {
    const a = await this.ownAttempt(userId, attemptId);
    const [aq] = await this.db
      .select({ questionId: attemptQuestions.questionId })
      .from(attemptQuestions)
      .where(and(eq(attemptQuestions.attemptId, attemptId), eq(attemptQuestions.position, position)))
      .limit(1);
    if (!aq) throw new ApiError(HttpStatus.NOT_FOUND, 'POSITION_NOT_FOUND', 'سؤال پیدا نشد');

    const [q] = await this.db
      .select({
        id: questions.id,
        stemHtml: questions.stemHtml,
        explanationHtml: questions.explanationHtml,
        year: questions.year,
        difficulty: questions.difficulty,
        lessonTitle: lessons.title,
        answeredCount: questionStats.answeredCount,
        correctCount: questionStats.correctCount,
      })
      .from(questions)
      .leftJoin(lessons, eq(lessons.id, questions.lessonId))
      .leftJoin(questionStats, eq(questionStats.questionId, questions.id))
      .where(eq(questions.id, aq.questionId))
      .limit(1);
    const options = await this.db
      .select({ id: questionOptions.id, bodyHtml: questionOptions.bodyHtml, isCorrect: questionOptions.isCorrect })
      .from(questionOptions)
      .where(eq(questionOptions.questionId, aq.questionId))
      .orderBy(asc(questionOptions.position));
    const [ans] = await this.db
      .select()
      .from(attemptAnswers)
      .where(and(eq(attemptAnswers.attemptId, attemptId), eq(attemptAnswers.questionId, aq.questionId)))
      .limit(1);

    const showAnswer = Boolean(ans?.revealedAt) || a.submittedAt !== null;
    const answered = q!.answeredCount ?? 0;
    return {
      position,
      questionId: q!.id,
      stemHtml: q!.stemHtml,
      year: q!.year,
      difficulty: q!.difficulty,
      lesson: q!.lessonTitle,
      /** DEC-030: % of previous users who answered correctly, or null = not enough data. */
      percentCorrect: answered >= this.env.EXAM_STATS_MIN_ANSWERS ? Math.round(((q!.correctCount ?? 0) / answered) * 1000) / 10 : null,
      options: options.map((o) => ({ id: o.id, bodyHtml: o.bodyHtml })),
      selectedOptionId: ans?.selectedOptionId ?? null,
      revealed: showAnswer,
      correctOptionId: showAnswer ? (options.find((o) => o.isCorrect)?.id ?? null) : null,
      isCorrect: showAnswer ? (ans?.isCorrect ?? null) : null,
      explanationHtml: showAnswer ? q!.explanationHtml : null,
    };
  }

  async answer(userId: string, attemptId: string, dto: AnswerDto) {
    const a = await this.ownAttempt(userId, attemptId);
    if (a.submittedAt) throw new ApiError(HttpStatus.CONFLICT, 'ATTEMPT_SUBMITTED', 'این آزمون قبلاً پایان یافته است');
    const [inAttempt] = await this.db
      .select({ q: attemptQuestions.questionId })
      .from(attemptQuestions)
      .where(and(eq(attemptQuestions.attemptId, attemptId), eq(attemptQuestions.questionId, dto.questionId)))
      .limit(1);
    if (!inAttempt) throw new ApiError(HttpStatus.BAD_REQUEST, 'QUESTION_NOT_IN_ATTEMPT', 'این سؤال در آزمون نیست');

    const options = await this.db
      .select({ id: questionOptions.id, isCorrect: questionOptions.isCorrect })
      .from(questionOptions)
      .where(eq(questionOptions.questionId, dto.questionId));
    const chosen = dto.optionId ? options.find((o) => o.id === dto.optionId) : null;
    if (dto.optionId && !chosen) throw new ApiError(HttpStatus.BAD_REQUEST, 'INVALID_OPTION', 'گزینه نامعتبر است');

    const [existing] = await this.db
      .select()
      .from(attemptAnswers)
      .where(and(eq(attemptAnswers.attemptId, attemptId), eq(attemptAnswers.questionId, dto.questionId)))
      .limit(1);
    if (existing?.revealedAt) throw new ApiError(HttpStatus.CONFLICT, 'ANSWER_LOCKED', 'پاسخ این سؤال پس از مشاهده جواب قابل تغییر نیست');

    const isCorrect = chosen ? chosen.isCorrect : null;
    const revealedAt = dto.reveal && chosen ? new Date() : null;
    await this.db
      .insert(attemptAnswers)
      .values({ attemptId, questionId: dto.questionId, selectedOptionId: dto.optionId, isCorrect, revealedAt })
      .onConflictDoUpdate({
        target: [attemptAnswers.attemptId, attemptAnswers.questionId],
        set: { selectedOptionId: dto.optionId, isCorrect, revealedAt, answeredAt: new Date() },
      });
    await this.db.update(examAttempts).set({ lastActivityAt: new Date() }).where(eq(examAttempts.id, attemptId));

    if (!revealedAt) return { saved: true, revealed: false as const };
    const [q] = await this.db.select({ explanationHtml: questions.explanationHtml }).from(questions).where(eq(questions.id, dto.questionId));
    return {
      saved: true,
      revealed: true as const,
      isCorrect,
      correctOptionId: options.find((o) => o.isCorrect)?.id ?? null,
      explanationHtml: q?.explanationHtml ?? null,
    };
  }

  async saveProgress(userId: string, attemptId: string, currentPosition: number, elapsedSeconds: number) {
    const a = await this.ownAttempt(userId, attemptId);
    if (a.submittedAt) return { saved: false };
    // Elapsed time never goes backwards (two tabs, late requests).
    await this.db
      .update(examAttempts)
      .set({ currentPosition, elapsedSeconds: sql`GREATEST(${examAttempts.elapsedSeconds}, ${elapsedSeconds})`, lastActivityAt: new Date() })
      .where(eq(examAttempts.id, attemptId));
    return { saved: true };
  }

  async submit(userId: string, attemptId: string): Promise<ExamReport> {
    const a = await this.ownAttempt(userId, attemptId);
    if (a.submittedAt && a.report) return a.report as ExamReport;
    const rows = await this.db
      .select({ lessonId: questions.lessonId, isCorrect: attemptAnswers.isCorrect })
      .from(attemptQuestions)
      .innerJoin(questions, eq(questions.id, attemptQuestions.questionId))
      .leftJoin(
        attemptAnswers,
        and(eq(attemptAnswers.attemptId, attemptQuestions.attemptId), eq(attemptAnswers.questionId, attemptQuestions.questionId)),
      )
      .where(eq(attemptQuestions.attemptId, attemptId));
    const report = scoreExam(
      rows.map((r) => ({ lessonId: r.lessonId, isCorrect: r.isCorrect ?? null })),
      { pointsPerQuestion: a.pointsPerQuestion, passScore: a.passScore },
    );
    const lessonTitles = new Map((await this.listLessons()).map((l) => [l.id, l.title]));
    const enriched = { ...report, byLesson: report.byLesson.map((l) => ({ ...l, lessonTitle: l.lessonId ? (lessonTitles.get(l.lessonId) ?? null) : null })) };
    await this.db.update(examAttempts).set({ submittedAt: new Date(), report: enriched }).where(eq(examAttempts.id, attemptId));
    return enriched;
  }

  /** Aggregates answers into question_stats (set-based, one statement). */
  async refreshQuestionStats(): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO question_stats (question_id, answered_count, correct_count, refreshed_at)
      SELECT question_id, count(*)::int, count(*) FILTER (WHERE is_correct)::int, now()
      FROM attempt_answers WHERE is_correct IS NOT NULL
      GROUP BY question_id
      ON CONFLICT (question_id) DO UPDATE
        SET answered_count = EXCLUDED.answered_count, correct_count = EXCLUDED.correct_count, refreshed_at = now()`);
  }
}
