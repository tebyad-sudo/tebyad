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
import { products } from './catalog.js';

/**
 * Flashcards are imported from Anki (.apkg) and only reviewed by users; neither
 * users nor admins author cards in-app (DEC-035).
 */
export const flashcardDecks = pgTable('flashcard_decks', {
  /** Same id as the deck's product (title, cover, pricing, publish state live there). */
  id: uuid('id')
    .primaryKey()
    .references(() => products.id),
  sourceFileName: text('source_file_name'),
  sourceSha256: text('source_sha256'),
  cardCount: integer('card_count').notNull().default(0),
  /** Source of the content shown on the deck page («منبع»), e.g. a textbook. */
  source: text('source'),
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
    /** Chapter/section inside the deck (legacy decks), for studying one chapter at a time. */
    chapter: text('chapter'),
    /** [{ fileName, storagePath, mime }] */
    media: jsonb('media').notNull().default(sql`'[]'::jsonb`),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('flashcards_deck_guid_uq').on(t.deckId, t.ankiGuid)],
);

/** Current schedule per user and card (packages/shared scheduleCard: learning steps + SM-2). */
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
    /** 0 new, 1/2 same-day learning steps (1 and 10 minutes), 3 graduated. */
    learningStep: smallint('learning_step').notNull().default(3),
    /** Interval ≥ 21 days after ≥ 4 reviews: counts toward the second progress bar. */
    mastered: boolean('mastered').notNull().default(false),
    lastReviewedAt: timestamp('last_reviewed_at', { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.cardId] }),
    index('flashcard_states_due_idx').on(t.userId, t.dueAt),
    check('flashcard_learning_step_range', sql`${t.learningStep} BETWEEN 0 AND 3`),
  ],
);

/**
 * «میز مطالعه»: decks a user added for study. Studying the desk mixes due cards of
 * all its decks (interleaved), as in the reference spec §5.3.
 */
export const flashcardDeskItems = pgTable(
  'flashcard_desk_items',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    deckId: uuid('deck_id')
      .notNull()
      .references(() => flashcardDecks.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.deckId] })],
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

/** Shelves that group decks in the app (a deck can be on several), e.g. «دستیاری»، «علوم پایه». */
export const flashcardDeckGroups = pgTable('flashcard_deck_groups', {
  id: id(),
  title: text('title').notNull(),
  /** URL path of the cover image, served by the API (e.g. /api/media/legacy/...). */
  coverPath: text('cover_path'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const flashcardDeckGroupItems = pgTable(
  'flashcard_deck_group_items',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => flashcardDeckGroups.id, { onDelete: 'cascade' }),
    deckId: uuid('deck_id')
      .notNull()
      .references(() => flashcardDecks.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.deckId] }), index('flashcard_deck_group_items_deck_idx').on(t.deckId)],
);

/**
 * Permanent access to one deck without a subscription: decks bought one by one in
 * the previous system (DEC-060) or granted by an admin. Subscription still opens all decks.
 */
