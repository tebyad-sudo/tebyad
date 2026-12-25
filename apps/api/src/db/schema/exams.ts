import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './_common.js';
import { users } from './identity.js';

/** درس — admin defined, used for per-lesson report breakdown (DEC-030). */
export const lessons = pgTable(
  'lessons',
  {
    id: id(),
    title: text('title').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('lessons_title_uq').on(t.title)],
);

/** کشوری / تألیفی are kept separate (DEC-030). */
export const questionSource = pgEnum('question_source', ['national', 'authored']);

/** Exam bank categories (reference spec §5.4). */
export const examCategory = pgEnum('exam_category', ['residency', 'basic_sciences', 'pre_internship', 'clinical_competency', 'employment', 'other']);

export const exams = pgTable('exams', {
  id: id(),
  title: text('title').notNull(),
  source: questionSource('source').notNull(),
  /** دستیاری، علوم پایه، پره‌انترنی، صلاحیت بالینی، استخدامی، سایر. */
  category: examCategory('category').notNull().default('other'),
  year: smallint('year'),
  /** National exams: the exam's round («دوره ۵۳»); listed newest first. */
  period: smallint('period'),
  /** Authored exams: their topic («ریه، کلیه»), for grouping. */
  topicLessonId: uuid('topic_lesson_id').references(() => lessons.id),
  /** DEC-033: example +3 per correct, wrong = -1/3 of this. */
  pointsPerQuestion: integer('points_per_question').notNull().default(3),
  /** Fixed pass mark (score > pass_score). Wins over pass_percent when set. */
  passScore: integer('pass_score'),
  /** Relative pass mark, percent of the exam's total points (DEC-082). Null = panel default (`examPassPercent`). */
  passPercent: smallint('pass_percent'),
  isPublished: boolean('is_published').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const questions = pgTable(
  'questions',
  {
    id: id(),
    source: questionSource('source').notNull(),
    /** National-exam questions belong to an exam; authored ones may not. */
    examId: uuid('exam_id').references(() => exams.id),
    positionInExam: integer('position_in_exam'),
    lessonId: uuid('lesson_id').references(() => lessons.id),
    year: smallint('year'),
    /** Free-text topic from the source file («سنکوپ»); shown instead of the lesson title when present. */
    topic: text('topic'),
    /** Set manually by admin (DEC-030), 1..5. */
    difficulty: smallint('difficulty'),
    stemHtml: text('stem_html').notNull(),
    explanationHtml: text('explanation_html'),
    /** Explanation parts besides text (reference §5.4): picture and audio are stored files, video an https link. */
    explanationImageKey: text('explanation_image_key'),
    explanationAudioKey: text('explanation_audio_key'),
    explanationVideoUrl: text('explanation_video_url'),
    isPublished: boolean('is_published').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('questions_exam_idx').on(t.examId, t.positionInExam),
    index('questions_lesson_idx').on(t.lessonId),
    check('question_difficulty_range', sql`${t.difficulty} IS NULL OR ${t.difficulty} BETWEEN 1 AND 5`),
    check('question_explanation_video_https', sql`${t.explanationVideoUrl} IS NULL OR ${t.explanationVideoUrl} LIKE 'https://%'`),
  ],
);

export const questionOptions = pgTable(
  'question_options',
  {
    id: id(),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    position: smallint('position').notNull(),
    bodyHtml: text('body_html').notNull(),
    isCorrect: boolean('is_correct').notNull().default(false),
  },
  (t) => [
    uniqueIndex('question_options_position_uq').on(t.questionId, t.position),
    uniqueIndex('question_options_one_correct_uq').on(t.questionId).where(sql`${t.isCorrect}`),
  ],
);

/**
 * "% of previous users who answered correctly" (DEC-030). Aggregated periodically
 * by a pg-boss job from attempt_answers, NOT incremented per answer (finding 6:
 * avoid hot-row updates). Whether legacy stats are imported is still open.
 */
export const questionStats = pgTable('question_stats', {
  questionId: uuid('question_id')
    .primaryKey()
    .references(() => questions.id, { onDelete: 'cascade' }),
  answeredCount: integer('answered_count').notNull().default(0),
  correctCount: integer('correct_count').notNull().default(0),
  refreshedAt: timestamp('refreshed_at', { withTimezone: true }).notNull().defaultNow(),
});

/** How many users picked each option (EXAM-01: shown after «ثبت و مشاهده پاسخ»). Refreshed with question_stats. */
export const questionOptionStats = pgTable(
  'question_option_stats',
  {
    optionId: uuid('option_id')
      .primaryKey()
      .references(() => questionOptions.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    pickedCount: integer('picked_count').notNull().default(0),
  },
  (t) => [index('question_option_stats_q_idx').on(t.questionId)],
);

export const attemptKind = pgEnum('attempt_kind', ['exam', 'custom']);

/**
 * One row per attempt. Answers belong to the attempt (finding 2), so the same
 * user can retake exams and build custom exams freely.
 * DEC-034: timer is informative only; progress auto-saves and resumes.
 */
export const examAttempts = pgTable(
  'exam_attempts',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    kind: attemptKind('kind').notNull(),
    examId: uuid('exam_id').references(() => exams.id),
    /** Custom builder filters (lessons, years, count, time). */
    config: jsonb('config'),
    pointsPerQuestion: integer('points_per_question').notNull().default(3),
    passScore: integer('pass_score'),
    timeLimitSeconds: integer('time_limit_seconds'),
    elapsedSeconds: integer('elapsed_seconds').notNull().default(0),
    currentPosition: integer('current_position').notNull().default(0),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).notNull().defaultNow(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    /** Snapshot of packages/shared scoreExam() output at submit time. */
    report: jsonb('report'),
  },
  (t) => [
    index('exam_attempts_user_idx').on(t.userId, t.startedAt),
    check('attempt_exam_matches_kind', sql`(${t.kind} = 'exam') = (${t.examId} IS NOT NULL)`),
  ],
);

export const attemptQuestions = pgTable(
  'attempt_questions',
  {
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => examAttempts.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id),
  },
  (t) => [primaryKey({ columns: [t.attemptId, t.position] }), uniqueIndex('attempt_questions_q_uq').on(t.attemptId, t.questionId)],
);

/** DEC-031/032: "submit and show answer" reveals explanation immediately (bank and builder). */
export const attemptAnswers = pgTable(
  'attempt_answers',
  {
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => examAttempts.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id),
    selectedOptionId: uuid('selected_option_id').references(() => questionOptions.id),
    isCorrect: boolean('is_correct'),
    answeredAt: timestamp('answered_at', { withTimezone: true }).notNull().defaultNow(),
    revealedAt: timestamp('revealed_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.attemptId, t.questionId] })],
);
