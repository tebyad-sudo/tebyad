import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './_common.js';
import { users } from './identity.js';
import { products } from './catalog.js';

/** Course -> chapter -> video (DEC-041). */
/** Course or «طب‌تیوب» channel content. Title, price, cover and publish state live on `products` (same id). */
export const courses = pgTable('courses', {
  id: uuid('id')
    .primaryKey()
    .references(() => products.id),
  /** DEC-042: certificate needs total quiz score strictly above this percent. */
  certificateThresholdPercent: integer('certificate_threshold_percent').notNull().default(50),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const courseChapters = pgTable(
  'course_chapters',
  {
    id: id(),
    courseId: uuid('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('course_chapters_course_idx').on(t.courseId, t.sortOrder)],
);

/** `awaiting_source`: metadata imported from the previous system, video file not transferred yet. */
export const videoStatus = pgEnum('video_status', ['uploaded', 'processing', 'ready', 'failed', 'awaiting_source']);

/** Self-hosted HLS (architecture row 12). `hlsPath` is relative to the protected media root. */
export const courseVideos = pgTable(
  'course_videos',
  {
    id: id(),
    chapterId: uuid('chapter_id')
      .notNull()
      .references(() => courseChapters.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    durationSeconds: integer('duration_seconds'),
    sourcePath: text('source_path'),
    hlsPath: text('hls_path'),
    status: videoStatus('status').notNull().default('uploaded'),
    /** Free sample episode: playable without subscription or enrollment (legacy «دمو»). */
    isFreePreview: boolean('is_free_preview').notNull().default(false),
    description: text('description'),
    /** Public thumbnail URL (stored with the course's public files, content-hash name). */
    posterPath: text('poster_path'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('course_videos_chapter_idx').on(t.chapterId, t.sortOrder)],
);

/**
 * Quiz inside a video (at `atSecond`) or at the end of a chapter (DEC-041).
 * Exact count/placement per video is still to be confirmed by the owner.
 */
export const quizzes = pgTable(
  'quizzes',
  {
    id: id(),
    courseId: uuid('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    chapterId: uuid('chapter_id').references(() => courseChapters.id, { onDelete: 'cascade' }),
    videoId: uuid('video_id').references(() => courseVideos.id, { onDelete: 'cascade' }),
    atSecond: integer('at_second'),
    title: text('title').notNull(),
    maxScore: integer('max_score').notNull(),
    /** Submissions allowed per user; null = unlimited (DEC-070 default). */
    maxAttempts: integer('max_attempts'),
    createdAt: createdAt(),
  },
  (t) => [
    check('quiz_max_attempts', sql`${t.maxAttempts} IS NULL OR ${t.maxAttempts} > 0`),
    index('quizzes_course_idx').on(t.courseId),
    check('quiz_placement', sql`(${t.videoId} IS NOT NULL AND ${t.atSecond} IS NOT NULL) OR (${t.videoId} IS NULL AND ${t.chapterId} IS NOT NULL)`),
  ],
);

export const quizQuestions = pgTable('quiz_questions', {
  id: id(),
  quizId: uuid('quiz_id')
    .notNull()
    .references(() => quizzes.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  stemHtml: text('stem_html').notNull(),
  /** ["option 1", "option 2", ...] */
  options: jsonb('options').notNull(),
  correctIndex: integer('correct_index').notNull(),
  points: integer('points').notNull().default(1),
});

export const quizAttempts = pgTable(
  'quiz_attempts',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    quizId: uuid('quiz_id')
      .notNull()
      .references(() => quizzes.id),
    score: integer('score').notNull(),
    maxScore: integer('max_score').notNull(),
    answers: jsonb('answers').notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('quiz_attempts_user_quiz_idx').on(t.userId, t.quizId)],
);

/** Watch progress. A video is "completed" when the player reports it was watched to the end. */
export const videoProgress = pgTable(
  'video_progress',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    videoId: uuid('video_id')
      .notNull()
      .references(() => courseVideos.id, { onDelete: 'cascade' }),
    watchedSeconds: integer('watched_seconds').notNull().default(0),
    lastPositionSeconds: integer('last_position_seconds').notNull().default(0),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.videoId] })],
);

/** PDF rendered by Gotenberg from an HTML template (architecture row 17). */
export const certificates = pgTable(
  'certificates',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    courseId: uuid('course_id')
      .notNull()
      .references(() => courses.id),
    serial: text('serial').notNull(),
    scorePercent: numeric('score_percent', { precision: 5, scale: 1 }).notNull(),
    pdfPath: text('pdf_path'),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('certificates_serial_uq').on(t.serial), uniqueIndex('certificates_user_course_uq').on(t.userId, t.courseId)],
);
