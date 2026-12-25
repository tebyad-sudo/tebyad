"use client";

import { api } from "./api";

/**
 * Offline-first flashcard reviews (DEC-035). Every review is written to
 * localStorage first with its own id, then uploaded in batches. The server
 * stores each id once and replays logs in time order, so uploading late or twice
 * is safe. A service-worker + IndexedDB cache for whole decks is a follow-up (TASK).
 */
export interface PendingReview {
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
export function enqueueReview(cardId: string, grade: number, reviewedAt: Date = new Date()) {
  write([...read(), { clientReviewId: crypto.randomUUID(), cardId, grade, reviewedAt: reviewedAt.toISOString() }]);
}

export const pendingCount = () => read().length;

let flushing: Promise<void> | null = null;

/** Uploads pending reviews; keeps them when offline or on server error. */
export function flushReviews(): Promise<void> {
  flushing ??= (async () => {
    try {
      for (;;) {
        const batch = read().slice(0, BATCH);
        if (batch.length === 0) return;
        await api("/flashcards/reviews", { method: "POST", json: { reviews: batch } });
        const sent = new Set(batch.map((b) => b.clientReviewId));
        write(read().filter((r) => !sent.has(r.clientReviewId)));
      }
    } catch {
      // offline or server down: try again on the next review or when the browser is back online
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

/** Starts syncing; returns a cleanup function for useEffect. */
export function startOutboxSync(): () => void {
  const onOnline = () => void flushReviews();
  window.addEventListener("online", onOnline);
  void flushReviews();
  return () => window.removeEventListener("online", onOnline);
}
