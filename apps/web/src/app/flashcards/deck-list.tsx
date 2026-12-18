"use client";

import Link from "next/link";
import { useState } from "react";
import type { Profile } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Card, ErrorCard, Loading } from "@/components/ui";

interface Deck {
  id: string;
  title: string;
  description: string | null;
  coverUrl: string | null;
  cardCount: number;
  dueCount: number;
  newCount: number;
  /** Bought outright (previous system): open even without a subscription. */
  owned: boolean;
  groupIds: string[];
}
interface Group { id: string; title: string; coverUrl: string | null; deckIds: string[] }

const ALL = "all";
const OTHER = "other";

export function DeckList() {
  const decks = useApi<Deck[]>("/flashcards/decks");
  const groups = useApi<Group[]>("/flashcards/groups");
  const me = useApi<Profile>("/me");
  const [shelf, setShelf] = useState<string>(ALL);

  if (decks.error) return <ErrorCard error={decks.error} />;
  if (!decks.data) return <Loading />;
  const active = me.data?.access.active ?? true;
  const shelves = (groups.data ?? []).filter((g) => g.deckIds.length > 0);
  const hasOther = decks.data.some((d) => d.groupIds.length === 0);

  let shown = decks.data;
  if (shelf === OTHER) shown = decks.data.filter((d) => d.groupIds.length === 0);
  else if (shelf !== ALL) {
    const order = shelves.find((g) => g.id === shelf)?.deckIds ?? [];
    const byId = new Map(decks.data.map((d) => [d.id, d]));
    shown = order.map((id) => byId.get(id)).filter((d): d is Deck => !!d);
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">فلش‌کارت</h1>
      {decks.data.length === 0 && <p className="text-muted">هنوز دسته کارتی منتشر نشده است.</p>}

      {shelves.length > 0 && (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="قفسه‌ها">
          {[{ id: ALL, title: "همه" }, ...shelves, ...(hasOther ? [{ id: OTHER, title: "سایر" }] : [])].map((g) => (
            <button
              key={g.id}
              role="tab"
              aria-selected={shelf === g.id}
              onClick={() => setShelf(g.id)}
              className={`rounded-full border px-3 py-1 text-sm ${shelf === g.id ? "border-brand bg-brand/10 text-brand" : "border-border"}`}
            >
              {g.title}
            </button>
          ))}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {shown.map((d) => {
          const locked = !active && !d.owned;
          return (
            <Link key={d.id} href={`/flashcards/${d.id}`}>
              <Card className={`flex h-full gap-3 hover:border-brand ${locked ? "opacity-70" : ""}`}>
                {d.coverUrl && (
                  // Covers come from our own API (logged-in media route); next/image adds nothing here.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={d.coverUrl} alt="" loading="lazy" className="h-16 w-16 shrink-0 rounded object-cover" />
                )}
                <div className="min-w-0 space-y-1">
                  <h2 className="font-bold">{d.title}</h2>
                  {d.description && <p className="line-clamp-2 text-sm text-muted">{d.description}</p>}
                  <p className="text-sm">
                    <span className="text-brand">{formatNumber(d.dueCount)} مرور</span> · {formatNumber(d.newCount)} جدید · {formatNumber(d.cardCount)} کارت
                  </p>
                  {d.owned && <span className="inline-block rounded bg-brand/10 px-1.5 text-xs text-brand">خریداری‌شده</span>}
                  {locked && <span className="inline-block text-xs text-muted">🔒 نیاز به اشتراک</span>}
                </div>
              </Card>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
