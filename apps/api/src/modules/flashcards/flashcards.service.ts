import { HttpStatus, Injectable } from '@nestjs/common';
import { type CardSchedule, type LearningStep, newCardSchedule, scheduleCard, type Sm2Grade } from '@tebyad/shared';
import { and, asc, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { sanitizePlain } from '../../common/sanitize.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { flashcardDeckGroupItems, flashcardDeckGroups, flashcardDecks, flashcardDeskItems, flashcardReviewLogs, flashcardReviewStates, flashcards, productEntitlements, products, subscriptionPeriods } from '../../db/schema/index.js';
import { AccessService } from '../common-access.js';
import { SettingsService } from '../settings/settings.service.js';
import type { ReviewBatch } from './flashcards.schemas.js';

/** A review may be stamped slightly in the future by a fast device clock. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export interface CardState {
  cardId: string;
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  dueAt: Date;
  learningStep: number;
  mastered: boolean;
  lastReviewedAt: Date | null;
}

/** Fuzz seed of one review: identical on every device and on every server replay. */
export const reviewSeed = (cardId: string, reviewedAt: Date) => `${cardId}|${reviewedAt.toISOString()}`;

/**
 * Learner side of flashcards (DEC-035). Review is offline-first: the device
 * computes SM-2 locally with the same function from @tebyad/shared, keeps a log
 * with its own `clientReviewId`, and uploads the log later. The server is the
 * source of truth: it stores each log once and REPLAYS all logs of a card in
 * `reviewedAt` order, so two devices that reviewed offline converge on the same state.
 */
@Injectable()
export class FlashcardsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: AccessService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Published decks with the caller's due/new counts (one query), the cover, the
   * shelves each deck sits on, whether the caller owns it outright and whether
   * the caller may study it now (free, owned or covered by the active period).
   */
  async listDecks(userId: string) {
    const active = await this.access.isActive(userId);
    const rows = await this.db.execute<{
      id: string;
      title: string;
      description: string | null;
      cover_path: string | null;
      card_count: number;
      due_count: number;
      new_count: number;
      owned: boolean;
      can_use: boolean;
      access_mode: string;
      group_ids: string[] | null;
      studied_count: number;
      mastered_count: number;
      chapter_count: number;
      source: string | null;
      on_desk: boolean;
    }>(sql`
      SELECT d.id, p.title, p.description, p.cover_path, d.card_count, d.source, p.access_mode,
             count(s.card_id)::int AS studied_count,
             count(*) FILTER (WHERE s.mastered)::int AS mastered_count,
             count(DISTINCT c.chapter)::int AS chapter_count,
             EXISTS (SELECT 1 FROM flashcard_desk_items k WHERE k.deck_id = d.id AND k.user_id = ${userId}) AS on_desk,
             count(*) FILTER (WHERE s.due_at <= now())::int AS due_count,
             count(*) FILTER (WHERE s.card_id IS NULL AND c.id IS NOT NULL)::int AS new_count,
             EXISTS (SELECT 1 FROM product_entitlements e WHERE e.product_id = d.id AND e.user_id = ${userId}
                     AND (e.ends_at IS NULL OR e.ends_at > now())) AS owned,
             ${this.access.usableSql(userId, active, sql`d.id`)} AS can_use,
             (SELECT array_agg(gi.group_id) FROM flashcard_deck_group_items gi WHERE gi.deck_id = d.id) AS group_ids
      FROM flashcard_decks d
      JOIN products p ON p.id = d.id
      LEFT JOIN flashcards c ON c.deck_id = d.id
      LEFT JOIN flashcard_review_states s ON s.card_id = c.id AND s.user_id = ${userId}
      WHERE p.is_published AND p.deleted_at IS NULL
      GROUP BY d.id, p.id
      ORDER BY p.sort_order, p.title`);
    return rows.rows.map((r) => ({
      id: r.id,
      title: r.title,
      // The column is HTML (product page); the deck list shows one line of text.
      description: r.description === null ? null : sanitizePlain(r.description),
      coverUrl: r.cover_path,
      cardCount: r.card_count,
      dueCount: r.due_count,
      newCount: r.new_count,
      owned: r.owned,
      canUse: r.can_use,
      accessMode: r.access_mode,
      groupIds: r.group_ids ?? [],
      studiedCount: r.studied_count,
      masteredCount: r.mastered_count,
      chapterCount: r.chapter_count,
      source: r.source,
      onDesk: r.on_desk,
    }));
  }

  /** «میز مطالعه»: the caller's desk decks with both progress bars (studied once, mastered). */
  async desk(userId: string) {
    const decks = await this.listDecks(userId);
    return decks.filter((d) => d.onDesk);
  }

  async addToDesk(userId: string, deckId: string) {
    await this.publishedDeck(deckId);
    await this.db.insert(flashcardDeskItems).values({ userId, deckId }).onConflictDoNothing();
    return { onDesk: true };
  }

  async removeFromDesk(userId: string, deckId: string) {
    await this.db.delete(flashcardDeskItems).where(and(eq(flashcardDeskItems.userId, userId), eq(flashcardDeskItems.deckId, deckId)));
    return { onDesk: false };
  }

  /**
   * One study session over the whole desk (reference §5.3): due cards of every
   * desk deck the caller may use now, plus new cards taken in turn from each deck,
   * shuffled together so lessons are interleaved instead of studied one by one.
   */
  async studyDesk(userId: string, limit: number, newLimit: number, random: () => number = Math.random) {
    const active = await this.access.isActive(userId);
    const deckRows = await this.db
      .select({ id: flashcardDeskItems.deckId })
      .from(flashcardDeskItems)
      .innerJoin(products, eq(products.id, flashcardDeskItems.deckId))
      .where(
        and(
          eq(flashcardDeskItems.userId, userId),
          eq(products.isPublished, true),
          isNull(products.deletedAt),
          this.access.usableSql(userId, active, flashcardDeskItems.deckId),
        ),
      );
    const deckIds = deckRows.map((d) => d.id);
    if (deckIds.length === 0) return { cards: [], deckCount: 0 };
    const cardCols = { id: flashcards.id, deckId: flashcards.deckId, frontHtml: flashcards.frontHtml, backHtml: flashcards.backHtml, chapter: flashcards.chapter };
    const due = await this.db
      .select({ ...cardCols, state: flashcardReviewStates })
      .from(flashcardReviewStates)
      .innerJoin(flashcards, eq(flashcards.id, flashcardReviewStates.cardId))
      .where(and(eq(flashcardReviewStates.userId, userId), inArray(flashcards.deckId, deckIds), lte(flashcardReviewStates.dueAt, new Date())))
      .orderBy(asc(flashcardReviewStates.dueAt))
      .limit(limit);
    const room = Math.max(0, Math.min(newLimit, limit - due.length));
    let fresh: { id: string; deckId: string; frontHtml: string; backHtml: string; chapter: string | null }[] = [];
    if (room > 0) {
      // Round-robin over decks: the first `room` unseen cards by per-deck position.
      const rows = await this.db.execute<{ id: string; deck_id: string; front_html: string; back_html: string; chapter: string | null }>(sql`
        SELECT id, deck_id, front_html, back_html, chapter FROM (
          SELECT c.id, c.deck_id, c.front_html, c.back_html, c.chapter, c.sort_order,
                 row_number() OVER (PARTITION BY c.deck_id ORDER BY c.sort_order) AS rn
          FROM flashcards c
          WHERE c.deck_id IN (${sql.join(deckIds.map((d) => sql`${d}::uuid`), sql`, `)})
            AND NOT EXISTS (SELECT 1 FROM flashcard_review_states s WHERE s.card_id = c.id AND s.user_id = ${userId})
        ) x WHERE rn <= ${room}
        ORDER BY rn, deck_id
        LIMIT ${room}`);
      fresh = rows.rows.map((r) => ({ id: r.id, deckId: r.deck_id, frontHtml: r.front_html, backHtml: r.back_html, chapter: r.chapter }));
    }
    const cards = [
      ...due.map((c) => ({ id: c.id, deckId: c.deckId, frontHtml: c.frontHtml, backHtml: c.backHtml, chapter: c.chapter, isNew: false, state: toState(c.state) })),
      ...fresh.map((c) => ({ ...c, isNew: true, state: null })),
    ];
    return { cards: shuffle(cards, random), deckCount: deckIds.length };
  }

  /** Shelves with their published decks in order. */
  async listGroups() {
    const groups = await this.db.select().from(flashcardDeckGroups).orderBy(asc(flashcardDeckGroups.sortOrder), asc(flashcardDeckGroups.title));
    const items = await this.db
      .select({ groupId: flashcardDeckGroupItems.groupId, deckId: flashcardDeckGroupItems.deckId })
      .from(flashcardDeckGroupItems)
      .innerJoin(products, eq(products.id, flashcardDeckGroupItems.deckId))
      .where(and(eq(products.isPublished, true), isNull(products.deletedAt)))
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
      .select({ id: flashcardDecks.id, title: products.title })
      .from(flashcardDecks)
      .innerJoin(products, eq(products.id, flashcardDecks.id))
      .where(and(eq(flashcardDecks.id, deckId), eq(products.isPublished, true)));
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
  async syncReviews(userId: string, batch: ReviewBatch) {
    if (batch.userId && batch.userId !== userId) {
      // Shared device: these were made in another account. The device keeps them for that account.
      throw new ApiError(HttpStatus.CONFLICT, 'REVIEWS_OF_OTHER_ACCOUNT', 'این مرورها برای حساب دیگری است');
    }
    const active = await this.access.isActive(userId);
    const cardIds = [...new Set(batch.reviews.map((r) => r.cardId))];
    return this.db.transaction(async (tx) => {
      const known = await tx
        .select({ id: flashcards.id })
        .from(flashcards)
        .innerJoin(products, eq(products.id, flashcards.deckId))
        .where(
          and(
            inArray(flashcards.id, cardIds),
            eq(products.isPublished, true),
            // Only reviews of decks the caller may use now (free, owned, or covered by the period).
            this.access.usableSql(userId, active, flashcards.deckId),
          ),
        );
      const knownIds = new Set(known.map((k) => k.id));
      const now = Date.now();
      // Reviews made while the user still had access, uploaded after it ended (offline study).
      const had = await this.accessWhenReviewed(tx, userId, cardIds.filter((id) => !knownIds.has(id)));
      const valid = batch.reviews.filter((r) => knownIds.has(r.cardId) || had(r.cardId, new Date(r.reviewedAt)));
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

  /** For cards the user may not open now: could they at the time of the review? (period + grace, or owned then) */
  private async accessWhenReviewed(tx: Parameters<Parameters<Db['transaction']>[0]>[0], userId: string, cardIds: string[]) {
    if (cardIds.length === 0) return () => false;
    const cards = await tx
      .select({ id: flashcards.id, mode: products.accessMode, ownedFrom: productEntitlements.startsAt, ownedUntil: productEntitlements.endsAt })
      .from(flashcards)
      .innerJoin(products, eq(products.id, flashcards.deckId))
      .leftJoin(productEntitlements, and(eq(productEntitlements.productId, products.id), eq(productEntitlements.userId, userId)))
      .where(and(inArray(flashcards.id, cardIds), eq(products.isPublished, true)));
    const periods = await tx
      .select({ from: subscriptionPeriods.startsAt, to: subscriptionPeriods.endsAt })
      .from(subscriptionPeriods)
      .where(and(eq(subscriptionPeriods.userId, userId), isNull(subscriptionPeriods.revokedAt)));
    const graceMs = (await this.settings.get()).expiryGraceHours * 3_600_000;
    const byId = new Map(cards.map((c) => [c.id, c]));
    return (cardId: string, at: Date): boolean => {
      const c = byId.get(cardId);
      if (!c) return false;
      if (c.ownedFrom && c.ownedFrom <= at && c.ownedUntil && at < c.ownedUntil) return true;
      const bySubscription = c.mode === 'subscription' || c.mode === 'subscription_or_purchase';
      return bySubscription && periods.some((p) => p.from <= at && at.getTime() < p.to.getTime() + graceMs);
    };
  }

  /** Rebuilds the schedule (learning steps + SM-2) of the given cards from their full log. */
  private async replay(tx: Parameters<Parameters<Db['transaction']>[0]>[0], userId: string, cardIds: string[]): Promise<CardState[]> {
    const logs = await tx
      .select({ cardId: flashcardReviewLogs.cardId, grade: flashcardReviewLogs.grade, reviewedAt: flashcardReviewLogs.reviewedAt })
      .from(flashcardReviewLogs)
      .where(and(eq(flashcardReviewLogs.userId, userId), inArray(flashcardReviewLogs.cardId, cardIds)))
      .orderBy(asc(flashcardReviewLogs.reviewedAt), asc(flashcardReviewLogs.id));
    const byCard = new Map<string, { state: CardSchedule; last: Date }>();
    for (const log of logs) {
      const prev = byCard.get(log.cardId)?.state ?? newCardSchedule(log.reviewedAt);
      byCard.set(log.cardId, { state: scheduleCard(prev, log.grade as Sm2Grade, log.reviewedAt, reviewSeed(log.cardId, log.reviewedAt)), last: log.reviewedAt });
    }
    const values = [...byCard].map(([cardId, { state, last }]) => ({
      userId,
      cardId,
      repetitions: state.repetitions,
      intervalDays: state.intervalDays,
      easeFactor: state.easeFactor,
      dueAt: state.dueAt,
      learningStep: state.learningStep,
      mastered: state.mastered,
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
          learningStep: sql`excluded.learning_step`,
          mastered: sql`excluded.mastered`,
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
    learningStep: s.learningStep as LearningStep,
    mastered: s.mastered,
    lastReviewedAt: s.lastReviewedAt,
  };
}

/** Fisher–Yates; `random` is injectable for tests. */
export function shuffle<T>(items: T[], random: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
