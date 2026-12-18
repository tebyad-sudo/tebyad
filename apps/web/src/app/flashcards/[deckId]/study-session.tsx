"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatNumber } from "@/lib/format";
import { enqueueReview, flushReviews, startOutboxSync } from "@/lib/review-outbox";
import { useApi } from "@/lib/use-api";
import { Button, Card, ErrorCard, Html, Loading } from "@/components/ui";

interface StudyCard { id: string; frontHtml: string; backHtml: string; chapter?: string | null; isNew: boolean }

/** SM-2 grades (0..5) behind four buttons, like common spaced-repetition apps. */
const GRADES = [
  { grade: 1, label: "دوباره", className: "border-danger text-danger" },
  { grade: 3, label: "سخت", className: "border-border" },
  { grade: 4, label: "خوب", className: "border-brand text-brand" },
  { grade: 5, label: "آسان", className: "border-brand bg-brand text-brand-contrast" },
];

export function StudySession({ deckId }: { deckId: string }) {
  const session = useApi<{ cards: StudyCard[] }>(`/flashcards/decks/${deckId}/study?limit=100&newLimit=20`);
  const [index, setIndex] = useState(0);
  const [showBack, setShowBack] = useState(false);

  useEffect(() => startOutboxSync(), []);

  function grade(cardId: string, g: number) {
    enqueueReview(cardId, g);
    void flushReviews();
    setShowBack(false);
    setIndex((i) => i + 1);
  }

  if (session.error) return <ErrorCard error={session.error} />;
  if (!session.data) return <Loading />;
  const cards = session.data.cards;
  const card = cards[index];

  if (!card) {
    return (
      <Card className="space-y-3 text-center">
        <p className="font-bold">مرور امروز تمام شد</p>
        <p className="text-sm text-muted">{formatNumber(cards.length)} کارت مرور شد. پاسخ‌ها حتی بدون اینترنت ذخیره و بعداً ارسال می‌شوند.</p>
        <Link href="/flashcards" className="text-brand">بازگشت به دسته‌ها</Link>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        کارت {formatNumber(index + 1)} از {formatNumber(cards.length)}
        {card.isNew ? " · جدید" : ""}
        {card.chapter ? ` · ${card.chapter}` : ""}
      </p>
      <Card className="min-h-48 space-y-4">
        <Html html={card.frontHtml} className="text-lg" />
        {showBack && (
          <>
            <hr className="border-border" />
            <Html html={card.backHtml} />
          </>
        )}
      </Card>
      {!showBack ? (
        <Button className="w-full" onClick={() => setShowBack(true)}>
          نمایش پاسخ
        </Button>
      ) : (
        <div className="grid grid-cols-4 gap-2">
          {GRADES.map((g) => (
            <button key={g.grade} onClick={() => grade(card.id, g.grade)} className={`rounded-xl border px-2 py-2.5 ${g.className}`}>
              {g.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
