"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ProductCard } from "@/components/product-card";
import { ErrorText, Loading, SecondaryButton } from "@/components/ui";
import { api } from "@/lib/api";
import { LIBRARY_TABS, type OwnedProduct, type ProductCard as Card, type ProductKind } from "@/lib/catalog";
import { formatDateTime } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";

type Tab = ProductKind | "mine";
const isTab = (v: string | null): v is Tab => v === "mine" || LIBRARY_TABS.some((t) => t.kind === v);

/** The shop window for every product kind, plus «مال من» (owned products). */
export function LibraryView() {
  const params = useSearchParams();
  const router = useRouter();
  const raw = params.get("kind");
  const tab: Tab = isTab(raw) ? raw : "course";
  const select = (t: Tab) => router.replace(`/library?kind=${t}`, { scroll: false });

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">کتابخانه</h1>
      <div role="tablist" className="flex flex-wrap gap-2">
        {[...LIBRARY_TABS.map((t) => ({ key: t.kind as Tab, label: t.label })), { key: "mine" as Tab, label: "مال من" }].map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => select(t.key)}
            className={`rounded-xl border px-3 py-1.5 text-sm ${tab === t.key ? "border-brand bg-brand text-brand-contrast" : "border-border"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "mine" ? <Mine /> : <KindList key={tab} kind={tab} />}
    </div>
  );
}

function KindList({ kind }: { kind: ProductKind }) {
  const [items, setItems] = useState<Card[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load(after: string | null) {
    setBusy(true);
    try {
      const page = await api<{ items: Card[]; nextCursor: string | null }>(`/catalog/${kind}?limit=20${after ? `&cursor=${after}` : ""}`);
      setItems((prev) => [...(after ? (prev ?? []) : []), ...page.items]);
      setCursor(page.nextCursor);
    } catch (e) {
      setError(toApiError(e).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    api<{ items: Card[]; nextCursor: string | null }>(`/catalog/${kind}?limit=20`).then(
      (page) => {
        if (cancelled) return;
        setItems(page.items);
        setCursor(page.nextCursor);
      },
      (e: unknown) => !cancelled && setError(toApiError(e).message),
    );
    return () => {
      cancelled = true;
    };
  }, [kind]);

  if (error) return <ErrorText>{error}</ErrorText>;
  if (!items) return <Loading />;
  if (items.length === 0) return <p className="text-muted">هنوز موردی منتشر نشده است.</p>;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {items.map((p) => (
          <ProductCard key={p.id} p={p} />
        ))}
      </div>
      {cursor && (
        <SecondaryButton disabled={busy} onClick={() => void load(cursor)}>
          {busy ? "در حال بارگذاری…" : "موارد بیشتر"}
        </SecondaryButton>
      )}
    </div>
  );
}

function Mine() {
  const mine = useApi<OwnedProduct[]>("/catalog/mine");
  if (mine.error?.status === 401)
    return (
      <p>
        برای دیدن خریدهایتان{" "}
        <Link href="/login" className="text-brand">
          وارد شوید
        </Link>
        .
      </p>
    );
  if (mine.error) return <ErrorText>{mine.error.message}</ErrorText>;
  if (!mine.data) return <Loading />;
  if (mine.data.length === 0) return <p className="text-muted">هنوز محصولی نخریده‌اید. محتوای اشتراکی با اشتراک فعال باز است.</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {mine.data.map((p) => (
        <div key={p.id} className="space-y-1">
          <ProductCard p={p} />
          <p className="px-2 text-xs text-muted">{p.endsAt === null ? "دسترسی دائمی" : p.active ? `دسترسی تا ${formatDateTime(p.endsAt)}` : "دسترسی تمام شده؛ می‌توانید تمدید کنید"}</p>
        </div>
      ))}
    </div>
  );
}
