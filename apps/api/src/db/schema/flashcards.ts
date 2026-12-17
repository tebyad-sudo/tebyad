import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './_common.js';
import { users } from './identity.js';

/**
 * Flashcards are imported from Anki (.apkg) and only reviewed by users; neither
 * users nor admins author cards in-app (DEC-035).
 */
export const flashcardDecks = pgTable('flashcard_decks', {
  id: id(),
  title: text('title').notNull(),
  description: text('description'),
  sourceFileName: text('source_file_name'),
  sourceSha256: text('source_sha256'),
  cardCount: integer('card_count').notNull().default(0),
  isPublished: boolean('is_published').notNull().default(false),
  importedAt: timestamp('imported_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const flashcards = pgTable(
  'flashcards',
  {
    id: id(),
    deckId: uuid('deck_id')
      .notNull()
      .references(() => flashcardDecks.id, { onDelete: 'cascade' }),
    /** Anki note GUID, so re-importing a deck updates cards instead of duplicating them. */
    ankiGuid: text('anki_guid').notNull(),
    frontHtml: text('front_html').notNull(),
    backHtml: text('back_html').notNull(),
    /** [{ fileName, storagePath, mime }] */
    media: jsonb('media').notNull().default(sql`'[]'::jsonb`),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('flashcards_deck_guid_uq').on(t.deckId, t.ankiGuid)],
);

/** Current SM-2 state per user and card (packages/shared sm2Review). */
export const flashcardReviewStates = pgTable(
  'flashcard_review_states',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    cardId: uuid('card_id')
      .notNull()
      .references(() => flashcards.id, { onDelete: 'cascade' }),
    repetitions: integer('repetitions').notNull().default(0),
    intervalDays: integer('interval_days').notNull().default(0),
    easeFactor: real('ease_factor').notNull().default(2.5),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    lastReviewedAt: timestamp('last_reviewed_at', { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.cardId] }), index('flashcard_states_due_idx').on(t.userId, t.dueAt)],
);

/**
 * Raw review log synced from offline clients. `clientReviewId` is generated on the
 * device so the same offline review uploaded twice is stored once.
 * The server replays logs in `reviewedAt` order to rebuild the state on conflict.
 */
export const flashcardReviewLogs = pgTable(
  'flashcard_review_logs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    cardId: uuid('card_id')
      .notNull()
      .references(() => flashcards.id, { onDelete: 'cascade' }),
    grade: smallint('grade').notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }).notNull(),
    clientReviewId: text('client_review_id').notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('flashcard_review_logs_client_uq').on(t.userId, t.clientReviewId),
    check('flashcard_grade_range', sql`${t.grade} BETWEEN 0 AND 5`),
  ],
);
