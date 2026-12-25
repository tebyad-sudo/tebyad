"use client";

import { api, ApiError } from "./api";

/**
 * Offline-first flashcard reviews (DEC-035). Every review is written to
 * localStorage first with its own id, then uploaded in batches. The server
 * stores each id once and replays logs in time order, so uploading late or twice
 * is safe. A service-worker + IndexedDB cache for whole decks is a follow-up (TASK).
 */
export interface PendingReview {
  /** Account that made the review: a shared device keeps each user's reviews apart. Missing in rows of older versions. */
  userId?: string;
  clientReviewId: string;
  cardId: string;
  grade: number;
  reviewedAt: string;
}

const KEY = "tebyad:review-outbox";
const BATCH = 500;

function read(): PendingReview[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as PendingReview[];
  } catch {
    return [];
  }
}

const write = (items: PendingReview[]) => localStorage.setItem(KEY, JSON.stringify(items));

/** `reviewedAt` must be the same instant the device used for its local schedule (fuzz seed). */
export function enqueueReview(userId: string, cardId: string, grade: number, reviewedAt: Date = new Date()) {
  write([...read(), { userId, clientReviewId: crypto.randomUUID(), cardId, grade, reviewedAt: reviewedAt.toISOString() }]);
}

let flushing: Promise<void> | null = null;

const post = ({ userId, rows }: { userId: string; rows: PendingReview[] }) =>
  api("/flashcards/reviews", {
    method: "POST",
    json: { userId, reviews: rows.map(({ clientReviewId, cardId, grade, reviewedAt }) => ({ clientReviewId, cardId, grade, reviewedAt })) },
  });

/**
 * Sends a batch. When the server finds it malformed (400), it is split until the bad
 * review is alone and only that one is dropped, so it cannot block all the others.
 */
async function send(userId: string, rows: PendingReview[]): Promise<void> {
  try {
    await post({ userId, rows });
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 400) throw e;
    if (rows.length > 1) {
      const half = Math.ceil(rows.length / 2);
      await send(userId, rows.slice(0, half));
      await send(userId, rows.slice(half));
    }
  }
}

/** Uploads this user's pending reviews; keeps them when offline or on server error. */
export function flushReviews(userId: string): Promise<void> {
  flushing ??= (async () => {
    try {
      for (;;) {
        const batch = read()
          .filter((r) => (r.userId ?? userId) === userId)
          .slice(0, BATCH);
        if (batch.length === 0) return;
        await send(userId, batch);
        const sent = new Set(batch.map((b) => b.clientReviewId));
        write(read().filter((r) => !sent.has(r.clientReviewId)));
      }
    } catch {
      // offline, server down, or another account is logged in now: try again later
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

/** Starts syncing; returns a cleanup function for useEffect. */
export function startOutboxSync(userId: string): () => void {
  const onOnline = () => void flushReviews(userId);
  window.addEventListener("online", onOnline);
  void flushReviews(userId);
  return () => window.removeEventListener("online", onOnline);
}
