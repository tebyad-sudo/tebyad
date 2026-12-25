"use client";

import { normalizePersian } from "@tebyad/shared";
import Link from "next/link";
import { useState } from "react";
import { api, type Profile } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Card, ErrorCard, Input, Loading } from "@/components/ui";
import { DeckProgress } from "./progress";

export interface Deck {
  id: string;
  title: string;
  description: string | null;
  coverUrl: string | null;
  cardCount: number;
  dueCount: number;
  newCount: number;
  /** Bought outright (previous system): open even without a subscription. */
  owned: boolean;
  canUse: boolean;
  groupIds: string[];
  studiedCount: number;
  masteredCount: number;
  chapterCount: number;
  source: string | null;
  onDesk: boolean;
}
interface Group { id: string; title: string; coverUrl: string | null; deckIds: string[] }

const ALL = "all";
const OTHER = "other";

export function DeckList() {
  const decks = useApi<Deck[]>("/flashcards/decks");
  const groups = useApi<Group[]>("/flashcards/groups");
  const me = useApi<Profile>("/me");
  const [shelf, setShelf] = useState<string>(ALL);
  const [q, setQ] = useState("");

  async function toggleDesk(d: Deck) {
    await api(`/flashcards/desk/${d.id}`, { method: d.onDesk ? "DELETE" : "PUT" });
    decks.reload();
  }

  if (decks.error) return <ErrorCard error={decks.error} />;
  if (!decks.data) return <Loading />;
  const active = me.data?.access.active ?? true;
  const deskDue = decks.data.filter((d) => d.onDesk).reduce((n, d) => n + d.dueCount, 0);
  const shelves = (groups.data ?? []).filter((g) => g.deckIds.length > 0);
  const hasOther = decks.data.some((d) => d.groupIds.length === 0);

  let shown = decks.data;
  const needle = normalizePersian(q.trim());
  if (needle) shown = decks.data.filter((d) => normalizePersian(`${d.title} ${d.description ?? ""} ${d.source ?? ""}`).includes(needle));
  else if (shelf === OTHER) shown = decks.data.filter((d) => d.groupIds.length === 0);
  else if (shelf !== ALL) {
    const order = shelves.find((g) => g.id === shelf)?.deckIds ?? [];
    const byId = new Map(decks.data.map((d) => [d.id, d]));
    shown = order.map((id) => byId.get(id)).filter((d): d is Deck => !!d);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold">فلش‌کارت</h1>
        <Link href="/flashcards/desk" className="rounded-xl border border-brand px-3 py-1.5 text-sm text-brand">
          میز مطالعه ({formatNumber(decks.data.filter((d) => d.onDesk).length)})
        </Link>
      </div>
      <Input label="جستجو در فلش‌کارت‌ها" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="نام بسته، منبع یا موضوع" />
      {deskDue > 0 && (
        <Card className="flex flex-wrap items-center gap-3">
          <span className="text-sm">{formatNumber(deskDue)} کارت از میز مطالعه برای امروز مانده است.</span>
          <Link href="/flashcards/desk/study" className="ms-auto text-brand">
            ادامه مرور
          </Link>
        </Card>
      )}
      {decks.data.length === 0 && <p className="text-muted">هنوز دسته کارتی منتشر نشده است.</p>}
      {needle && shown.length === 0 && <p className="text-muted">بسته‌ای با این عبارت پیدا نشد.</p>}

      {shelves.length > 0 && !needle && (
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
          const locked = !active && !d.owned && !d.canUse;
          return (
            <Card key={d.id} className={`flex h-full flex-col gap-3 ${locked ? "opacity-70" : ""}`}>
              <Link href={`/flashcards/${d.id}`} className="flex gap-3 hover:text-brand">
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
                    {d.chapterCount > 1 ? ` · ${formatNumber(d.chapterCount)} فصل` : ""}
                  </p>
                  {d.source && <p className="text-xs text-muted">منبع: {d.source}</p>}
                  {d.owned && <span className="inline-block rounded bg-brand/10 px-1.5 text-xs text-brand">خریداری‌شده</span>}
                  {locked && <span className="inline-block text-xs text-muted">🔒 نیاز به اشتراک</span>}
                </div>
              </Link>
              <DeckProgress total={d.cardCount} studied={d.studiedCount} mastered={d.masteredCount} />
              <button
                onClick={() => void toggleDesk(d)}
                aria-pressed={d.onDesk}
                className={`mt-auto rounded-xl border px-3 py-1.5 text-sm ${d.onDesk ? "border-border text-muted" : "border-brand text-brand"}`}
              >
                {d.onDesk ? "✓ در میز مطالعه" : "افزودن به میز مطالعه"}
              </button>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
