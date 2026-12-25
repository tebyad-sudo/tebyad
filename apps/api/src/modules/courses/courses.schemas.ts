import { z } from 'zod';

export const progressSchema = z.object({
  positionSeconds: z.number().int().min(0).max(24 * 3600),
  /** Seconds actually played since the previous report (the player sends every ~15 s). */
  secondsWatched: z.number().int().min(0).max(600),
});

export const quizSubmitSchema = z.object({ answers: z.array(z.number().int().min(0).max(9).nullable()).max(200) });

// ---------------- admin ----------------

export const courseSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{2,80}$/),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(20_000).nullable().optional(),
  /** 'channel' = a Tebtube channel; same chapters/videos structure as a course. */
  kind: z.enum(['course', 'channel']).default('course'),
  certificateThresholdPercent: z.number().int().min(0).max(100).default(50),
  isPublished: z.boolean().default(false),
});
export type CourseInput = z.infer<typeof courseSchema>;

export const chapterSchema = z.object({ title: z.string().trim().min(1).max(200), sortOrder: z.number().int().min(0).default(0) });

export const chapterPatchSchema = z.object({ title: z.string().trim().min(1).max(200).optional(), sortOrder: z.number().int().min(0).optional() });
export type ChapterPatch = z.infer<typeof chapterPatchSchema>;

export const videoPatchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  sortOrder: z.number().int().min(0).optional(),
  isFreePreview: z.boolean().optional(),
  chapterId: z.uuid().optional(),
});
export type VideoPatch = z.infer<typeof videoPatchSchema>;

export const videoMetaSchema = z.object({
  chapterId: z.uuid(),
  title: z.string().trim().min(1).max(200),
  sortOrder: z.coerce.number().int().min(0).default(0),
});

export const quizSchema = z
  .object({
    chapterId: z.uuid().nullable().optional(),
    videoId: z.uuid().nullable().optional(),
    atSecond: z.number().int().min(0).nullable().optional(),
    title: z.string().trim().min(1).max(200),
    /** Submissions allowed per user; null or missing = unlimited. */
    maxAttempts: z.number().int().min(1).max(100).nullable().optional(),
    questions: z
      .array(
        z.object({
          stemHtml: z.string().min(1).max(20_000),
          options: z.array(z.string().trim().min(1).max(2000)).min(2).max(8),
          correctIndex: z.number().int().min(0).max(7),
          points: z.number().int().min(1).max(100).default(1),
        }),
      )
      .min(1)
      .max(100),
  })
  .refine((q) => (q.videoId ? q.atSecond !== null && q.atSecond !== undefined : Boolean(q.chapterId)), {
    message: 'آزمونک یا داخل ویدیو (با زمان) است یا پایان فصل',
    path: ['videoId'],
  })
  .refine((q) => q.questions.every((x) => x.correctIndex < x.options.length), { message: 'گزینه صحیح نامعتبر است', path: ['questions'] });
export type QuizInput = z.infer<typeof quizSchema>;

export const enrollSchema = z.object({ userId: z.uuid() });
