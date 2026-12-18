import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, ilike, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { sanitizePlain, sanitizeRichHtml } from '../../common/sanitize.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { exams, lessons, questionOptions, questions } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { ExamInput, QuestionInput } from './exams.schemas.js';

type Actor = { userId: string; ip: string | null };

/** Admin side of the question bank (role content_admin). All HTML is sanitized. */
@Injectable()
export class AdminExamsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async createLesson(title: string, sortOrder: number | undefined, actor: Actor) {
    const [row] = await this.db
      .insert(lessons)
      .values({ title: sanitizePlain(title), sortOrder: sortOrder ?? 0 })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new ApiError(HttpStatus.CONFLICT, 'LESSON_EXISTS', 'این درس قبلاً تعریف شده است');
    await this.audit.log({ ...this.who(actor), action: 'lesson.create', entityType: 'lesson', entityId: row.id, after: row });
    return row;
  }

  async createExam(input: ExamInput, actor: Actor) {
    const [row] = await this.db.insert(exams).values({ ...input, title: sanitizePlain(input.title) }).returning();
    await this.audit.log({ ...this.who(actor), action: 'exam.create', entityType: 'exam', entityId: row!.id, after: row });
    return row!;
  }

  async updateExam(id: string, input: ExamInput, actor: Actor) {
    const [before] = await this.db.select().from(exams).where(eq(exams.id, id));
    if (!before) throw new ApiError(HttpStatus.NOT_FOUND, 'EXAM_NOT_FOUND', 'آزمون پیدا نشد');
    const [after] = await this.db.update(exams).set({ ...input, title: sanitizePlain(input.title) }).where(eq(exams.id, id)).returning();
    await this.audit.log({ ...this.who(actor), action: 'exam.update', entityType: 'exam', entityId: id, before, after });
    return after!;
  }

  listExams() {
    return this.db.select().from(exams).orderBy(desc(exams.createdAt));
  }

  async listQuestions(opts: { examId?: string; lessonId?: string; q?: string; page: number; pageSize: number }) {
    const where = and(
      opts.examId ? eq(questions.examId, opts.examId) : undefined,
      opts.lessonId ? eq(questions.lessonId, opts.lessonId) : undefined,
      opts.q ? ilike(questions.stemHtml, `%${opts.q}%`) : undefined,
    );
    const items = await this.db
      .select()
      .from(questions)
      .where(where)
      .orderBy(asc(questions.positionInExam), desc(questions.createdAt))
      .limit(opts.pageSize)
      .offset((opts.page - 1) * opts.pageSize);
    const [{ total }] = (await this.db.select({ total: sql<number>`count(*)::int` }).from(questions).where(where)) as [{ total: number }];
    return { items, total, page: opts.page, pageSize: opts.pageSize };
  }

  async getQuestion(id: string) {
    const [q] = await this.db.select().from(questions).where(eq(questions.id, id));
    if (!q) throw new ApiError(HttpStatus.NOT_FOUND, 'QUESTION_NOT_FOUND', 'سؤال پیدا نشد');
    const options = await this.db.select().from(questionOptions).where(eq(questionOptions.questionId, id)).orderBy(asc(questionOptions.position));
    return { ...q, options };
  }

  private clean(input: QuestionInput) {
    const { options: _o, ...rest } = input;
    return {
      ...rest,
      stemHtml: sanitizeRichHtml(input.stemHtml),
      explanationHtml: input.explanationHtml ? sanitizeRichHtml(input.explanationHtml) : null,
    };
  }

  async createQuestion(input: QuestionInput, actor: Actor) {
    const id = await this.db.transaction(async (tx) => {
      const [q] = await tx.insert(questions).values(this.clean(input)).returning({ id: questions.id });
      await tx.insert(questionOptions).values(
        input.options.map((o, i) => ({ questionId: q!.id, position: i + 1, bodyHtml: sanitizeRichHtml(o.bodyHtml), isCorrect: o.isCorrect })),
      );
      await this.audit.log({ ...this.who(actor), action: 'question.create', entityType: 'question', entityId: q!.id }, tx);
      return q!.id;
    });
    return this.getQuestion(id);
  }

  /**
   * Options are matched by position so answers already given keep pointing to
   * the same option row. Removing an option that users already chose is refused.
   */
  async updateQuestion(id: string, input: QuestionInput, actor: Actor) {
    const before = await this.getQuestion(id);
    await this.db.transaction(async (tx) => {
      await tx.update(questions).set(this.clean(input)).where(eq(questions.id, id));
      await tx.update(questionOptions).set({ isCorrect: false }).where(eq(questionOptions.questionId, id));
      for (const [i, o] of input.options.entries()) {
        await tx
          .insert(questionOptions)
          .values({ questionId: id, position: i + 1, bodyHtml: sanitizeRichHtml(o.bodyHtml), isCorrect: o.isCorrect })
          .onConflictDoUpdate({
            target: [questionOptions.questionId, questionOptions.position],
            set: { bodyHtml: sanitizeRichHtml(o.bodyHtml), isCorrect: o.isCorrect },
          });
      }
      try {
        await tx.delete(questionOptions).where(and(eq(questionOptions.questionId, id), gt(questionOptions.position, input.options.length)));
      } catch {
        throw new ApiError(HttpStatus.CONFLICT, 'OPTION_IN_USE', 'گزینه‌ای که کاربران انتخاب کرده‌اند قابل حذف نیست');
      }
      await this.audit.log(
        { ...this.who(actor), action: 'question.update', entityType: 'question', entityId: id, before: { stemHtml: before.stemHtml, options: before.options } },
        tx,
      );
    });
    return this.getQuestion(id);
  }

  private who(actor: Actor) {
    return { actorUserId: actor.userId, ip: actor.ip };
  }
}
