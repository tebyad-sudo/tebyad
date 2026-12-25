import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, ilike, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { cellHtml, failIfErrors, readExcelRows, type RowError } from '../../common/excel-rows.js';
import { sanitizePlain, sanitizeRichHtml } from '../../common/sanitize.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { toEnglishDigits } from '@tebyad/shared';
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

  /**
   * Excel import (ADM-01). One question per row: stem, 2-6 options, the number of
   * the right option, optional explanation / year / difficulty / source. All rows
   * are checked first; one bad row imports nothing and lists every error.
   */
  async importQuestionsExcel(buffer: Buffer, opts: { examId?: string; lessonId?: string; isPublished: boolean; dryRun: boolean }, actor: Actor) {
    const rows = await readExcelRows(buffer, {
      stem: ['سوال', 'سؤال', 'متن سوال', 'صورت سوال', 'question'],
      option1: ['گزینه۱', 'گزینه 1', 'الف', 'a'],
      option2: ['گزینه۲', 'گزینه 2', 'ب', 'b'],
      option3: ['گزینه۳', 'گزینه 3', 'ج', 'c'],
      option4: ['گزینه۴', 'گزینه 4', 'د', 'd'],
      option5: ['گزینه۵', 'گزینه 5', 'e'],
      option6: ['گزینه۶', 'گزینه 6', 'f'],
      correct: ['پاسخ', 'گزینه صحیح', 'جواب', 'answer'],
      explanation: ['پاسخ تشریحی', 'توضیح', 'explanation'],
      year: ['سال'],
      difficulty: ['سختی', 'درجه سختی'],
      source: ['منبع', 'نوع'],
    });
    if (rows.length === 0) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'EXCEL_EMPTY', 'هیچ سؤالی در فایل نبود');
    if (opts.examId) await this.db.select({ id: exams.id }).from(exams).where(eq(exams.id, opts.examId)).then((r) => { if (!r[0]) throw new ApiError(HttpStatus.NOT_FOUND, 'EXAM_NOT_FOUND', 'آزمون پیدا نشد'); });
    if (opts.lessonId) await this.db.select({ id: lessons.id }).from(lessons).where(eq(lessons.id, opts.lessonId)).then((r) => { if (!r[0]) throw new ApiError(HttpStatus.NOT_FOUND, 'LESSON_NOT_FOUND', 'درس پیدا نشد'); });
    const digits = (s?: string) => (s ? Number(toEnglishDigits(s).replace(/[^\d]/g, '')) : NaN);
    const errors: RowError[] = [];
    const items: QuestionInput[] = [];
    for (const r of rows) {
      const opts6 = [r.option1, r.option2, r.option3, r.option4, r.option5, r.option6];
      const last = opts6.reduce((n, o, i) => (o ? i + 1 : n), 0);
      const options = opts6.slice(0, last);
      const correct = digits(r.correct);
      const year = digits(r.year);
      const difficulty = digits(r.difficulty);
      if (!r.stem) errors.push({ row: r.__row, message: 'متن سؤال خالی است' });
      else if (options.length < 2) errors.push({ row: r.__row, message: 'دست‌کم دو گزینه لازم است' });
      else if (options.some((o) => !o)) errors.push({ row: r.__row, message: 'بین گزینه‌ها گزینه خالی هست' });
      else if (!Number.isInteger(correct) || correct < 1 || correct > options.length) errors.push({ row: r.__row, message: 'شماره گزینه صحیح نامعتبر است' });
      else if (r.year && (year < 1300 || year > 2100)) errors.push({ row: r.__row, message: 'سال نامعتبر است' });
      else if (r.difficulty && (difficulty < 1 || difficulty > 5)) errors.push({ row: r.__row, message: 'سختی باید ۱ تا ۵ باشد' });
      else {
        items.push({
          source: r.source && /کشوری|national/i.test(r.source) ? 'national' : opts.examId ? 'national' : 'authored',
          examId: opts.examId ?? null,
          positionInExam: null,
          lessonId: opts.lessonId ?? null,
          year: r.year ? year : null,
          difficulty: r.difficulty ? difficulty : null,
          stemHtml: cellHtml(r.stem),
          explanationHtml: r.explanation ? cellHtml(r.explanation) : null,
          isPublished: opts.isPublished,
          options: options.map((o, i) => ({ bodyHtml: cellHtml(o!), isCorrect: i + 1 === correct })),
        });
      }
    }
    failIfErrors(errors);
    if (opts.dryRun) return { imported: 0, valid: items.length, dryRun: true };
    await this.db.transaction(async (tx) => {
      let position = 0;
      if (opts.examId) {
        const [m] = await tx.select({ max: sql<number>`coalesce(max(${questions.positionInExam}), 0)::int` }).from(questions).where(eq(questions.examId, opts.examId));
        position = m!.max;
      }
      for (const q of items) {
        const [row] = await tx
          .insert(questions)
          .values({ ...this.clean(q), positionInExam: opts.examId ? ++position : null })
          .returning({ id: questions.id });
        await tx.insert(questionOptions).values(q.options.map((o, i) => ({ questionId: row!.id, position: i + 1, bodyHtml: o.bodyHtml, isCorrect: o.isCorrect })));
      }
      await this.audit.log({ ...this.who(actor), action: 'question.import_excel', entityType: 'question', after: { count: items.length, examId: opts.examId ?? null } }, tx);
    });
    return { imported: items.length, valid: items.length, dryRun: false };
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
