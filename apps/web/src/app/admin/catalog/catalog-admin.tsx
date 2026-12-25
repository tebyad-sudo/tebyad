"use client";

import { useState } from "react";
import { formatTomanFromRial } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Button, Card, ErrorCard, Input, Loading, SecondaryButton } from "@/components/ui";
import { ProductEditor } from "./product-editor";
import { type AdminProduct, type Kind, KINDS, kindLabel, modeLabel } from "./types";

/**
 * Catalog admin (DEC-066): define, edit, remove and restore courses, Tebtube
 * channels, podcasts, books and flashcard decks, each free, subscription-only,
 * sold separately or both, with optional timed sale and access length.
 */
export function CatalogAdmin() {
  const [kind, setKind] = useState<Kind>("course");
  const [q, setQ] = useState("");
  const [deleted, setDeleted] = useState(false);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const list = useApi<AdminProduct[]>(`/admin/catalog/products?kind=${kind}&deleted=${deleted ? 1 : 0}${q ? `&q=${encodeURIComponent(q)}` : ""}`);

  if (editing) {
    return (
      <ProductEditor
        id={editing === "new" ? null : editing}
        kind={kind}
        onDone={() => {
          setEditing(null);
          list.reload();
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div role="tablist" className="flex flex-wrap gap-2">
        {KINDS.map((k) => (
          <button
            key={k.key}
            role="tab"
            aria-selected={kind === k.key}
            onClick={() => setKind(k.key)}
            className={`rounded-xl border px-3 py-1.5 text-sm ${kind === k.key ? "border-brand bg-brand text-brand-contrast" : "border-border"}`}
          >
            {k.label}
          </button>
        ))}
      </div>
      <Card className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-48 flex-1">
            <Input label="جستجو در عنوان یا نشانی" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={deleted} onChange={(e) => setDeleted(e.target.checked)} />
            حذف‌شده‌ها
          </label>
          {kind !== "flashcard_deck" && <Button onClick={() => setEditing("new")}>{`${kindLabel(kind)} جدید`}</Button>}
        </div>
        {kind === "flashcard_deck" && <p className="text-sm text-muted">دسته‌های فلش‌کارت با «ورود فایل Anki» در بخش محتوا ساخته می‌شوند و این‌جا قیمت و دسترسی‌شان را تنظیم می‌کنید.</p>}
        {list.error && <ErrorCard error={list.error} />}
        {!list.data && !list.error && <Loading />}
        {list.data?.length === 0 && <p className="text-muted">موردی نیست.</p>}
        <ul className="divide-y divide-border">
          {list.data?.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="flex items-center gap-3">
                {p.coverPath ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.coverPath} alt="" className="size-10 rounded-lg object-cover" />
                ) : (
                  <div className="size-10 rounded-lg bg-border" />
                )}
                <div>
                  <p className="font-medium">{p.title}</p>
                  <p className="text-xs text-muted">
                    {modeLabel(p.accessMode)}
                    {p.priceRial && ` · ${formatTomanFromRial(p.priceRial)}`}
                    {p.salePriceRial && ` · تخفیف ${formatTomanFromRial(p.salePriceRial)}`}
                    {p.accessDays && ` · ${p.accessDays} روزه`}
                    {!p.isPublished && " · منتشرنشده"}
                  </p>
                </div>
              </div>
              <SecondaryButton onClick={() => setEditing(p.id)}>ویرایش</SecondaryButton>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
