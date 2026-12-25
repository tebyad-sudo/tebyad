"use client";

import Link from "next/link";
import { api } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Card, ErrorCard, Loading } from "@/components/ui";
import type { Deck } from "../deck-list";
import { DeckProgress } from "../progress";

/** «میز مطالعه»: chosen decks with both progress bars and one interleaved session. */
export function DeskView() {
  const desk = useApi<Deck[]>("/flashcards/desk");
  if (desk.error) return <ErrorCard error={desk.error} />;
  if (!desk.data) return <Loading />;
  const decks = desk.data;
  const due = decks.reduce((n, d) => n + (d.canUse ? d.dueCount : 0), 0);
  const fresh = decks.reduce((n, d) => n + (d.canUse ? d.newCount : 0), 0);

  async function remove(id: string) {
    await api(`/flashcards/desk/${id}`, { method: "DELETE" });
    desk.reload();
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">میز مطالعه</h1>
      {decks.length === 0 ? (
        <Card className="space-y-2 text-center">
          <p>هنوز دسته‌ای به میز مطالعه اضافه نکرده‌اید.</p>
          <Link href="/flashcards" className="text-brand">انتخاب دسته از فلش‌کارت‌ها</Link>
        </Card>
      ) : (
        <>
          <Card className="flex items-center justify-between gap-3">
            <p className="text-sm">
              <span className="font-bold text-brand">{formatNumber(due)}</span> کارت برای مرور · {formatNumber(fresh)} کارت جدید
            </p>
            <Link href="/flashcards/desk/study" className="rounded-xl bg-brand px-4 py-2 text-brand-contrast">
              شروع مطالعه
            </Link>
          </Card>
          <p className="text-xs text-muted">کارت‌های همه دسته‌ها درهم نمایش داده می‌شوند، نه درس‌به‌درس.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {decks.map((d) => (
              <Card key={d.id} className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-bold">{d.title}</h2>
                    <p className="text-xs text-muted">
                      {formatNumber(d.dueCount)} مرور · {formatNumber(d.newCount)} جدید · {formatNumber(d.cardCount)} کارت
                    </p>
                    {!d.canUse && <p className="text-xs text-muted">🔒 نیاز به اشتراک؛ در مطالعه نمی‌آید</p>}
                  </div>
                  <button onClick={() => void remove(d.id)} className="text-xs text-muted hover:text-danger">
                    برداشتن
                  </button>
                </div>
                <DeckProgress total={d.cardCount} studied={d.studiedCount} mastered={d.masteredCount} />
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
