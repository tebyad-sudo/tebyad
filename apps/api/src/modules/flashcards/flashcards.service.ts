import { HttpStatus, Injectable } from '@nestjs/common';
import { type Sm2Grade, sm2DueDate, sm2Review, SM2_INITIAL, type Sm2State } from '@tebyad/shared';
import { and, asc, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { flashcardDeckGroupItems, flashcardDeckGroups, flashcardDecks, flashcardReviewLogs, flashcardReviewStates, flashcards } from '../../db/schema/index.js';
import type { ReviewBatch } from './flashcards.schemas.js';

/** A review may be stamped slightly in the future by a fast device clock. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export interface CardState {
  cardId: string;
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  dueAt: Date;
  lastReviewedAt: Date | null;
}

/**
 * Learner side of flashcards (DEC-035). Review is offline-first: the device
 * computes SM-2 locally with the same function from @tebyad/shared, keeps a log
 * with its own `clientReviewId`, and uploads the log later. The server is the
 * source of truth: it stores each log once and REPLAYS all logs of a card in
 * `reviewedAt` order, so two devices that reviewed offline converge on the same state.
 */
@Injectable()
export class FlashcardsService {
  constructor(@InjectDb() private readonly db: Db) {}

  /**
   * Published decks with the caller's due/new counts (one query), the cover, the
   * shelves each deck sits on and whether the caller owns it outright.
   */
  async listDecks(userId: string) {
    const rows = await this.db.execute<{
      id: string;
      title: string;
      description: string | null;
      cover_path: string | null;
      card_count: number;
      due_count: number;
      new_count: number;
      owned: boolean;
      group_ids: string[] | null;
    }>(sql`
      SELECT d.id, d.title, d.description, d.cover_path, d.card_count,
             count(*) FILTER (WHERE s.due_at <= now())::int AS due_count,
             count(*) FILTER (WHERE s.card_id IS NULL AND c.id IS NOT NULL)::int AS new_count,
             EXISTS (SELECT 1 FROM flashcard_deck_grants g WHERE g.deck_id = d.id AND g.user_id = ${userId}) AS owned,
             (SELECT array_agg(gi.group_id) FROM flashcard_deck_group_items gi WHERE gi.deck_id = d.id) AS group_ids
      FROM flashcard_decks d
      LEFT JOIN flashcards c ON c.deck_id = d.id
      LEFT JOIN flashcard_review_states s ON s.card_id = c.id AND s.user_id = ${userId}
      WHERE d.is_published
      GROUP BY d.id
      ORDER BY d.sort_order, d.title`);
    return rows.rows.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      coverUrl: r.cover_path,
      cardCount: r.card_count,
      dueCount: r.due_count,
      newCount: r.new_count,
      owned: r.owned,
      groupIds: r.group_ids ?? [],
    }));
  }

  /** Shelves with their published decks in order. */
  async listGroups() {
    const groups = await this.db.select().from(flashcardDeckGroups).orderBy(asc(flashcardDeckGroups.sortOrder), asc(flashcardDeckGroups.title));
    const items = await this.db
      .select({ groupId: flashcardDeckGroupItems.groupId, deckId: flashcardDeckGroupItems.deckId })
      .from(flashcardDeckGroupItems)
      .innerJoin(flashcardDecks, eq(flashcardDecks.id, flashcardDeckGroupItems.deckId))
      .where(eq(flashcardDecks.isPublished, true))
      .orderBy(asc(flashcardDeckGroupItems.sortOrder));
    return groups.map((g) => ({
      id: g.id,
      title: g.title,
      coverUrl: g.coverPath,
      deckIds: items.filter((i) => i.groupId === g.id).map((i) => i.deckId),
    }));
  }

  private async publishedDeck(deckId: string) {
    const [deck] = await this.db
      .select({ id: flashcardDecks.id, title: flashcardDecks.title })
      .from(flashcardDecks)
      .where(and(eq(flashcardDecks.id, deckId), eq(flashcardDecks.isPublished, true)));
    if (!deck) throw new ApiError(HttpStatus.NOT_FOUND, 'DECK_NOT_FOUND', 'دسته کارت پیدا نشد');
    return deck;
  }

  /** Today's session: due cards first (oldest due), then up to `newLimit` unseen cards. */
  async study(userId: string, deckId: string, limit: number, newLimit: number) {
    await this.publishedDeck(deckId);
    const cardCols = {
      id: flashcards.id,
      frontHtml: flashcards.frontHtml,
      backHtml: flashcards.backHtml,
      chapter: flashcards.chapter,
    };
    const due = await this.db
      .select({ ...cardCols, state: flashcardReviewStates })
      .from(flashcardReviewStates)
      .innerJoin(flashcards, eq(flashcards.id, flashcardReviewStates.cardId))
      .where(and(eq(flashcardReviewStates.userId, userId), eq(flashcards.deckId, deckId), lte(flashcardReviewStates.dueAt, new Date())))
      .orderBy(asc(flashcardReviewStates.dueAt))
      .limit(limit);
    const room = Math.max(0, Math.min(newLimit, limit - due.length));
    const fresh =
      room === 0
        ? []
        : await this.db
            .select(cardCols)
            .from(flashcards)
            .leftJoin(
              flashcardReviewStates,
              and(eq(flashcardReviewStates.cardId, flashcards.id), eq(flashcardReviewStates.userId, userId)),
            )
            .where(and(eq(flashcards.deckId, deckId), isNull(flashcardReviewStates.cardId)))
            .orderBy(asc(flashcards.sortOrder))
            .limit(room);
    return {
      cards: [
        ...due.map((c) => ({ id: c.id, frontHtml: c.frontHtml, backHtml: c.backHtml, chapter: c.chapter, isNew: false, state: toState(c.state) })),
        ...fresh.map((c) => ({ ...c, isNew: true, state: null })),
      ],
    };
  }

  /** Keyset-paginated full download for offline mode (cards + caller's state). */
  async cardsPage(userId: string, deckId: string, afterSortOrder: number, limit: number) {
    await this.publishedDeck(deckId);
    const rows = await this.db
      .select({
        id: flashcards.id,
        sortOrder: flashcards.sortOrder,
        frontHtml: flashcards.frontHtml,
        backHtml: flashcards.backHtml,
        chapter: flashcards.chapter,
        state: flashcardReviewStates,
      })
      .from(flashcards)
      .leftJoin(flashcardReviewStates, and(eq(flashcardReviewStates.cardId, flashcards.id), eq(flashcardReviewStates.userId, userId)))
      .where(and(eq(flashcards.deckId, deckId), gt(flashcards.sortOrder, afterSortOrder)))
      .orderBy(asc(flashcards.sortOrder))
      .limit(limit);
    return {
      cards: rows.map((r) => ({ ...r, state: r.state ? toState(r.state) : null })),
      nextAfter: rows.length === limit ? rows[rows.length - 1]!.sortOrder : null,
    };
  }

  /** States changed since a timestamp (another device reviewed). */
  async statesSince(userId: string, since: Date) {
    const rows = await this.db
      .select()
      .from(flashcardReviewStates)
      .where(and(eq(flashcardReviewStates.userId, userId), gt(flashcardReviewStates.updatedAt, since)))
      .orderBy(asc(flashcardReviewStates.updatedAt))
      .limit(5000);
    return { states: rows.map(toState), serverTime: new Date().toISOString() };
  }

  /**
   * Uploads a batch of reviews (from one session or from offline storage).
   * Idempotent: a `clientReviewId` already stored is skipped.
   */
  async syncReviews(userId: string, batch: ReviewBatch, onlyDecks: string[] | null = null) {
    const cardIds = [...new Set(batch.reviews.map((r) => r.cardId))];
    return this.db.transaction(async (tx) => {
      const known = await tx
        .select({ id: flashcards.id })
        .from(flashcards)
        .innerJoin(flashcardDecks, eq(flashcardDecks.id, flashcards.deckId))
        .where(
          and(
            inArray(flashcards.id, cardIds),
            eq(flashcardDecks.isPublished, true),
            // Without an active period, only reviews of owned decks are accepted.
            onlyDecks ? inArray(flashcards.deckId, onlyDecks) : undefined,
          ),
        );
      const knownIds = new Set(known.map((k) => k.id));
      const now = Date.now();
      const valid = batch.reviews.filter((r) => knownIds.has(r.cardId));
      const rejected = batch.reviews.length - valid.length;

      const inserted =
        valid.length === 0
          ? []
          : await tx
              .insert(flashcardReviewLogs)
              .values(
                valid.map((r) => ({
                  userId,
                  cardId: r.cardId,
                  grade: r.grade,
                  clientReviewId: r.clientReviewId,
                  reviewedAt: new Date(Math.min(new Date(r.reviewedAt).getTime(), now + CLOCK_SKEW_MS)),
                })),
              )
              .onConflictDoNothing({ target: [flashcardReviewLogs.userId, flashcardReviewLogs.clientReviewId] })
              .returning({ cardId: flashcardReviewLogs.cardId });

      const touched = [...new Set(inserted.map((i) => i.cardId))];
      const states = touched.length > 0 ? await this.replay(tx, userId, touched) : [];
      return { accepted: inserted.length, duplicates: valid.length - inserted.length, rejected, states };
    });
  }

  /** Rebuilds the SM-2 state of the given cards from their full log. */
  private async replay(tx: Parameters<Parameters<Db['transaction']>[0]>[0], userId: string, cardIds: string[]): Promise<CardState[]> {
    const logs = await tx
      .select({ cardId: flashcardReviewLogs.cardId, grade: flashcardReviewLogs.grade, reviewedAt: flashcardReviewLogs.reviewedAt })
      .from(flashcardReviewLogs)
      .where(and(eq(flashcardReviewLogs.userId, userId), inArray(flashcardReviewLogs.cardId, cardIds)))
      .orderBy(asc(flashcardReviewLogs.reviewedAt), asc(flashcardReviewLogs.id));
    const byCard = new Map<string, { state: Sm2State; last: Date }>();
    for (const log of logs) {
      const prev = byCard.get(log.cardId)?.state ?? SM2_INITIAL;
      byCard.set(log.cardId, { state: sm2Review(prev, log.grade as Sm2Grade), last: log.reviewedAt });
    }
    const values = [...byCard].map(([cardId, { state, last }]) => ({
      userId,
      cardId,
      repetitions: state.repetitions,
      intervalDays: state.intervalDays,
      easeFactor: state.easeFactor,
      dueAt: sm2DueDate(last, state),
      lastReviewedAt: last,
    }));
    await tx
      .insert(flashcardReviewStates)
      .values(values)
      .onConflictDoUpdate({
        target: [flashcardReviewStates.userId, flashcardReviewStates.cardId],
        set: {
          repetitions: sql`excluded.repetitions`,
          intervalDays: sql`excluded.interval_days`,
          easeFactor: sql`excluded.ease_factor`,
          dueAt: sql`excluded.due_at`,
          lastReviewedAt: sql`excluded.last_reviewed_at`,
          updatedAt: new Date(),
        },
      });
    return values.map(({ userId: _u, ...v }) => v);
  }
}

function toState(s: typeof flashcardReviewStates.$inferSelect): CardState {
  return {
    cardId: s.cardId,
    repetitions: s.repetitions,
    intervalDays: s.intervalDays,
    easeFactor: s.easeFactor,
    dueAt: s.dueAt,
    lastReviewedAt: s.lastReviewedAt,
  };
}
