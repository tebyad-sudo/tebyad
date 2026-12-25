import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, ilike, inArray, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { cellHtml, failIfErrors, readExcelRows, type RowError } from '../../common/excel-rows.js';
import { sanitizePlain, sanitizeRichHtml } from '../../common/sanitize.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { normalizePersian, toEnglishDigits } from '@tebyad/shared';
import { attemptQuestions, exams, lessons, questionOptions, questions } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { ClinicalInlineImages } from '../clinical/clinical-media.js';
import { htmlToText } from '../clinical/search-text.js';
import type { ExamInput, QuestionInput, QuestionStatusInput } from './exams.schemas.js';
import { parseWordQuestions } from './word-questions.js';

type Actor = { userId: string; ip: string | null };

const lines = (html: string[]) => html.map((l) => (/^<table/i.test(l) ? l : `<p>${l}</p>`)).join('');
/** Same question text = same question when a corrected file is imported again. */
const stemKey = (html: string) => normalizePersian(htmlToText(html));

/** Admin side of the question bank (role content_admin). All HTML is sanitized. */
@Injectable()
export class AdminExamsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly images: ClinicalInlineImages,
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
      ...(input.topic !== undefined ? { topic: input.topic ? sanitizePlain(input.topic) : null } : {}),
      stemHtml: sanitizeRichHtml(input.stemHtml),
      explanationHtml: input.explanationHtml ? sanitizeRichHtml(input.explanationHtml) : null,
    };
  }

  /** Checks the ids and returns the exam's year, which its questions take (the custom exam builder filters by it). */
  private async assertTarget(opts: { examId?: string; lessonId?: string }): Promise<number | null> {
    let year: number | null = null;
    if (opts.examId) {
      const [e] = await this.db.select({ id: exams.id, year: exams.year }).from(exams).where(eq(exams.id, opts.examId));
      if (!e) throw new ApiError(HttpStatus.NOT_FOUND, 'EXAM_NOT_FOUND', 'آزمون پیدا نشد');
      year = e.year;
    }
    if (opts.lessonId) {
      const [l] = await this.db.select({ id: lessons.id }).from(lessons).where(eq(lessons.id, opts.lessonId));
      if (!l) throw new ApiError(HttpStatus.NOT_FOUND, 'LESSON_NOT_FOUND', 'درس پیدا نشد');
    }
    return year;
  }

  /**
   * Questions from a Word file (word-questions.ts). Complete questions are saved; the
   * ones with a problem are left out and listed, so one missing answer never blocks a
   * 200-question file. Always unpublished: answers read from free text need a look first.
   * In an exam, the number in the file is the position, so importing the corrected file
   * again adds only the questions that were left out.
   */
  async importQuestionsWord(buffer: Buffer, opts: { examId?: string; lessonId?: string; dryRun: boolean }, actor: Actor) {
    const year = await this.assertTarget(opts);
    let parsed: Awaited<ReturnType<typeof parseWordQuestions>>;
    try {
      // Pictures are written only by the real import; the check shows what would happen.
      parsed = await parseWordQuestions(buffer, (bytes, type) => (opts.dryRun ? Promise.resolve('/check') : this.images.save(bytes, type)));
    } catch {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'INVALID_FILE', 'فایل Word خوانده نشد');
    }
    if (parsed.questions.length === 0) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'NO_QUESTIONS', 'سؤالی در فایل پیدا نشد. هر سؤال باید با «سؤال ۱» یا «۱-» شروع شود و گزینه‌ها با «الف)»، «ب)» …');

    const taken = new Set<string>();
    if (opts.examId) {
      for (const r of await this.db.select({ stem: questions.stemHtml }).from(questions).where(eq(questions.examId, opts.examId))) taken.add(stemKey(r.stem));
    }
    // A number used twice or missing in the file gives no safe position.
    const numbers = parsed.questions.map((q) => q.number);
    const position = (i: number) => (numbers[i] !== null && numbers.indexOf(numbers[i]!) === i ? numbers[i]! : null);
    const problems: { number: number | null; order: number; text: string; message: string; skipped: boolean }[] = [];
    const items: { q: QuestionInput; position: number | null }[] = [];
    let existing = 0;
    parsed.questions.forEach((q, i) => {
      const say = (message: string, skipped: boolean) => problems.push({ number: q.number, order: i + 1, text: htmlToText(q.stem[0] ?? '').trim().slice(0, 80), message, skipped });
      if (q.errors.length > 0) return say(q.errors.join('؛ '), true);
      const stemHtml = lines(q.stem);
      if (taken.has(stemKey(sanitizeRichHtml(stemHtml)))) {
        existing++;
        return;
      }
      if (q.warnings.length > 0) say(q.warnings.join('؛ '), false);
      items.push({
        position: position(i),
        q: {
          source: opts.examId ? 'national' : 'authored',
          examId: opts.examId ?? null,
          positionInExam: null,
          lessonId: opts.lessonId ?? null,
          year,
          difficulty: null,
          topic: q.topic,
          stemHtml,
          explanationHtml: q.explanation.length ? lines(q.explanation) : null,
          isPublished: false,
          options: q.options.map((o, j) => ({ bodyHtml: o, isCorrect: j === q.correct })),
        },
      });
    });
    const result = { found: parsed.questions.length, valid: items.length, imported: opts.dryRun ? 0 : items.length, existing, notes: parsed.notes, problems, dryRun: opts.dryRun };
    if (opts.dryRun || items.length === 0) return result;
    await this.db.transaction(async (tx) => {
      const used = new Set<number>();
      if (opts.examId) for (const r of await tx.select({ p: questions.positionInExam }).from(questions).where(eq(questions.examId, opts.examId))) if (r.p !== null) used.add(r.p);
      let last = Math.max(0, ...used, ...items.map((x) => x.position ?? 0));
      for (const { q, position: wanted } of items) {
        const positionInExam = !opts.examId ? null : wanted !== null && !used.has(wanted) ? wanted : ++last;
        if (positionInExam !== null) used.add(positionInExam);
        const [row] = await tx.insert(questions).values({ ...this.clean(q), positionInExam }).returning({ id: questions.id });
        await tx.insert(questionOptions).values(q.options.map((o, i) => ({ questionId: row!.id, position: i + 1, bodyHtml: sanitizeRichHtml(o.bodyHtml), isCorrect: o.isCorrect })));
      }
      await this.audit.log({ ...this.who(actor), action: 'question.import_word', entityType: 'question', after: { count: items.length, left: problems.filter((p) => p.skipped).length, examId: opts.examId ?? null } }, tx);
    });
    return result;
  }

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
    await this.assertTarget(opts);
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
  async setPublished(input: QuestionStatusInput, actor: Actor) {
    const scope = input.ids ? inArray(questions.id, input.ids) : eq(questions.examId, input.examId!);
    return this.db.transaction(async (tx) => {
      const rows = await tx.update(questions).set({ isPublished: input.isPublished }).where(and(scope, eq(questions.isPublished, !input.isPublished))).returning({ id: questions.id });
      await this.audit.log({ ...this.who(actor), action: 'question.bulk_status', entityType: 'question', entityId: input.examId ?? null, after: { isPublished: input.isPublished, count: rows.length } }, tx);
      return { changed: rows.length };
    });
  }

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

  /** Refused once a user has met the question in an exam: unpublish it instead, their result keeps pointing at it. */
  async deleteQuestion(id: string, actor: Actor) {
    const before = await this.getQuestion(id);
    if ((await this.db.$count(attemptQuestions, eq(attemptQuestions.questionId, id))) > 0) {
      throw new ApiError(HttpStatus.CONFLICT, 'QUESTION_IN_USE', 'این سؤال در آزمون کاربران آمده است؛ به‌جای حذف، انتشار آن را لغو کنید');
    }
    await this.db.delete(questions).where(eq(questions.id, id));
    await this.audit.log({ ...this.who(actor), action: 'question.delete', entityType: 'question', entityId: id, before: { stemHtml: before.stemHtml, examId: before.examId } });
    return { deleted: true };
  }

  private who(actor: Actor) {
    return { actorUserId: actor.userId, ip: actor.ip };
  }
}
