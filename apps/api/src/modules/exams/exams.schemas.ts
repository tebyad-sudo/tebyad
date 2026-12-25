import { z } from 'zod';

export const startAttemptSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('exam'), examId: z.uuid() }),
  /** Custom exam builder (آزمون‌ساز): picks published questions by filters. */
  z.object({
    kind: z.literal('custom'),
    source: z.enum(['national', 'authored']).optional(),
    lessonIds: z.array(z.uuid()).max(50).optional(),
    years: z.array(z.number().int().min(1300).max(2100)).max(50).optional(),
    difficulties: z.array(z.number().int().min(1).max(5)).max(5).optional(),
    count: z.number().int().min(1).max(300),
    timeLimitMinutes: z.number().int().min(1).max(600).optional(),
  }),
]);
export type StartAttemptDto = z.infer<typeof startAttemptSchema>;

export const answerSchema = z.object({
  questionId: z.uuid(),
  /** null = clear the answer (only before it was revealed). */
  optionId: z.uuid().nullable(),
  /** "ثبت و مشاهده پاسخ صحیح" (DEC-031/032): reveal correctness and explanation now. */
  reveal: z.boolean().default(true),
});
export type AnswerDto = z.infer<typeof answerSchema>;

export const progressSchema = z.object({
  currentPosition: z.number().int().min(0),
  elapsedSeconds: z.number().int().min(0).max(24 * 3600),
});

// ---------------- admin ----------------

export const lessonSchema = z.object({ title: z.string().trim().min(1).max(120), sortOrder: z.number().int().min(0).optional() });

export const examSchema = z.object({
  title: z.string().trim().min(1).max(200),
  source: z.enum(['national', 'authored']),
  year: z.number().int().min(1300).max(2100).nullable().optional(),
  category: z.enum(['residency', 'basic_sciences', 'pre_internship', 'clinical_competency', 'employment', 'other']).default('other'),
  period: z.number().int().min(1).max(500).nullable().optional(),
  topicLessonId: z.uuid().nullable().optional(),
  pointsPerQuestion: z.number().int().min(1).max(100).default(3),
  passScore: z.number().int().min(0).nullable().optional(),
  passPercent: z.number().int().min(0).max(100).nullable().optional(),
  isPublished: z.boolean().default(false),
});
export type ExamInput = z.infer<typeof examSchema>;

export const questionSchema = z
  .object({
    source: z.enum(['national', 'authored']),
    examId: z.uuid().nullable().optional(),
    positionInExam: z.number().int().min(1).nullable().optional(),
    lessonId: z.uuid().nullable().optional(),
    year: z.number().int().min(1300).max(2100).nullable().optional(),
    difficulty: z.number().int().min(1).max(5).nullable().optional(),
    topic: z.string().trim().max(200).nullable().optional(),
    stemHtml: z.string().min(1).max(50_000),
    explanationHtml: z.string().max(100_000).nullable().optional(),
    isPublished: z.boolean().default(false),
    options: z.array(z.object({ bodyHtml: z.string().min(1).max(10_000), isCorrect: z.boolean() })).min(2).max(8),
  })
  .refine((q) => q.options.filter((o) => o.isCorrect).length === 1, { message: 'دقیقاً یک گزینه باید صحیح باشد', path: ['options'] });
/** Publish or unpublish a selection, or every question of one exam. */
export const questionStatusSchema = z
  .object({ ids: z.array(z.uuid()).min(1).max(500).optional(), examId: z.uuid().optional(), isPublished: z.boolean() })
  .refine((v) => Boolean(v.ids) !== Boolean(v.examId), 'فهرست سؤال‌ها یا آزمون، یکی از این دو');
export type QuestionStatusInput = z.infer<typeof questionStatusSchema>;
export type QuestionInput = z.infer<typeof questionSchema>;
