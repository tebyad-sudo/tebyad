"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { type CardSchedule, type LearningStep, newCardSchedule, scheduleCard, type Sm2Grade, UI_GRADES } from "@tebyad/shared";
import type { Profile } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { enqueueReview, flushReviews, startOutboxSync } from "@/lib/review-outbox";
import { useApi } from "@/lib/use-api";
import { Button, Card, ErrorCard, Html, Loading } from "@/components/ui";

interface ServerState { repetitions: number; intervalDays: number; easeFactor: number; dueAt: string; learningStep: number; mastered: boolean }
interface StudyCard { id: string; frontHtml: string; backHtml: string; chapter?: string | null; isNew: boolean; state: ServerState | null }
interface QueueItem { card: StudyCard; schedule: CardSchedule | null; dueAt: number }

/** Four buttons mapped to SM-2 quality 1/3/4/5 (reference §5.3). */
const GRADES = [
  { grade: UI_GRADES.again, label: "دوباره", className: "border-danger text-danger" },
  { grade: UI_GRADES.hard, label: "سخت", className: "border-border" },
  { grade: UI_GRADES.good, label: "خوب", className: "border-brand text-brand" },
  { grade: UI_GRADES.easy, label: "آسان", className: "border-brand bg-brand text-brand-contrast" },
];

/** A card due again within this window (learning steps of 1 and 10 minutes) stays in the session. */
const SAME_SESSION_MS = 20 * 60_000;

/** Same seed as the server's replay (apps/api flashcards.service reviewSeed). */
const reviewSeed = (cardId: string, at: Date) => `${cardId}|${at.toISOString()}`;

function toSchedule(s: ServerState | null): CardSchedule | null {
  if (!s) return null;
  return { repetitions: s.repetitions, intervalDays: s.intervalDays, easeFactor: s.easeFactor, learningStep: s.learningStep as LearningStep, dueAt: new Date(s.dueAt), mastered: s.mastered };
}

/** Next card: the first one that is due; if only learning cards are left, the earliest of them. */
function pick(queue: QueueItem[], now: number): number {
  if (queue.length === 0) return -1;
  const due = queue.findIndex((q) => q.dueAt <= now);
  if (due >= 0) return due;
  let best = 0;
  for (let i = 1; i < queue.length; i++) if (queue[i]!.dueAt < queue[best]!.dueAt) best = i;
  return best;
}

/**
 * One review session, for a single deck or for the whole «میز مطالعه» (interleaved).
 * Offline-first: grading computes the next schedule locally with the same shared
 * function the server uses, writes the review to the outbox and uploads it later.
 */
export function StudySession({ deckId }: { deckId?: string }) {
  const url = deckId ? `/flashcards/decks/${deckId}/study?limit=100&newLimit=20` : `/flashcards/desk/study?limit=150&newLimit=30`;
  const session = useApi<{ cards: StudyCard[]; deckCount?: number }>(url);
  const initial = useMemo<QueueItem[] | null>(
    () => session.data?.cards.map((card) => ({ card, schedule: toSchedule(card.state), dueAt: 0 })) ?? null,
    [session.data],
  );
  const [queue, setQueue] = useState<QueueItem[] | null>(null);
  const [reviewed, setReviewed] = useState(0);
  const [showBack, setShowBack] = useState(false);
  /** Time of the last grade (render stays pure; unseen cards have dueAt 0). */
  const [clock, setClock] = useState(0);

  const me = useApi<Profile>("/me");
  const userId = me.data?.id;
  useEffect(() => (userId ? startOutboxSync(userId) : undefined), [userId]);
  const items = queue ?? initial;

  if (session.error) return <ErrorCard error={session.error} />;
  if (me.error) return <ErrorCard error={me.error} />;
  if (!items || !userId) return <Loading />;

  const index = pick(items, clock);
  const current = index >= 0 ? items[index]! : null;

  function grade(item: QueueItem, g: number) {
    const now = new Date();
    const next = scheduleCard(item.schedule ?? newCardSchedule(now), g as Sm2Grade, now, reviewSeed(item.card.id, now));
    enqueueReview(userId!, item.card.id, g, now);
    void flushReviews(userId!);
    const rest = items!.filter((q) => q !== item);
    if (next.dueAt.getTime() - now.getTime() <= SAME_SESSION_MS) rest.push({ card: item.card, schedule: next, dueAt: next.dueAt.getTime() });
    setQueue(rest);
    setReviewed((n) => n + 1);
    setClock(now.getTime());
    setShowBack(false);
  }

  if (!current) {
    const empty = reviewed === 0;
    return (
      <Card className="space-y-3 text-center">
        <p className="font-bold">{empty ? "کارتی برای مرور نیست" : "مرور امروز تمام شد"}</p>
        <p className="text-sm text-muted">
          {empty
            ? deckId
              ? "همه کارت‌های این دسته مرور شده‌اند."
              : "دسته‌ای به میز مطالعه اضافه کنید یا فردا برگردید."
            : `${formatNumber(reviewed)} پاسخ ثبت شد. پاسخ‌ها حتی بدون اینترنت ذخیره و بعداً ارسال می‌شوند.`}
        </p>
        <Link href="/flashcards" className="text-brand">بازگشت به فلش‌کارت‌ها</Link>
      </Card>
    );
  }

  const card = current.card;
  const learning = current.schedule !== null && current.schedule.learningStep < 3;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted" aria-live="polite">
        {formatNumber(items.length)} کارت باقی‌مانده
        {card.isNew && !current.schedule ? " · جدید" : learning ? " · در حال یادگیری" : ""}
        {card.chapter ? ` · ${card.chapter}` : ""}
      </p>
      <div className="[perspective:1200px]">
        <div
          className={`grid transition-transform duration-500 [transform-style:preserve-3d] motion-reduce:transition-none ${showBack ? "[transform:rotateY(180deg)]" : ""}`}
        >
          <div className="col-start-1 row-start-1 [backface-visibility:hidden]" aria-hidden={showBack}>
            <Card className="h-full min-h-56">
              <Html html={card.frontHtml} className="text-lg" />
            </Card>
          </div>
          <div className="col-start-1 row-start-1 [backface-visibility:hidden] [transform:rotateY(180deg)]" aria-hidden={!showBack}>
            <Card className="h-full min-h-56 space-y-3">
              <Html html={card.frontHtml} className="text-sm text-muted" />
              <hr className="border-border" />
              <Html html={card.backHtml} className="text-lg" />
            </Card>
          </div>
        </div>
      </div>
      {!showBack ? (
        <Button className="w-full" onClick={() => setShowBack(true)}>
          مشاهده پاسخ
        </Button>
      ) : (
        <div className="grid grid-cols-4 gap-2">
          {GRADES.map((g) => (
            <button key={g.grade} onClick={() => grade(current, g.grade)} className={`rounded-xl border px-2 py-2.5 ${g.className}`}>
              {g.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
