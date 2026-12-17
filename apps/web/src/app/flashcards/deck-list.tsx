"use client";

import Link from "next/link";
import { formatNumber } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Card, ErrorCard, Loading } from "@/components/ui";

interface Deck { id: string; title: string; description: string | null; cardCount: number; dueCount: number; newCount: number }

export function DeckList() {
  const decks = useApi<Deck[]>("/flashcards/decks");
  if (decks.error) return <ErrorCard error={decks.error} />;
  if (!decks.data) return <Loading />;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">فلش‌کارت</h1>
      {decks.data.length === 0 && <p className="text-muted">هنوز دسته کارتی منتشر نشده است.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {decks.data.map((d) => (
          <Link key={d.id} href={`/flashcards/${d.id}`}>
            <Card className="h-full space-y-2 hover:border-brand">
              <h2 className="font-bold">{d.title}</h2>
              {d.description && <p className="text-sm text-muted">{d.description}</p>}
              <p className="text-sm">
                <span className="text-brand">{formatNumber(d.dueCount)} مرور</span> · {formatNumber(d.newCount)} جدید · {formatNumber(d.cardCount)} کارت
              </p>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
