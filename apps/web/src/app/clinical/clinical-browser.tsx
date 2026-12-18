"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, type CategoryNode, type SearchItem } from "@/lib/api";
import { Button, Card, ErrorText } from "@/components/ui";

function flatten(nodes: CategoryNode[], depth = 0): { node: CategoryNode; depth: number }[] {
  return nodes.flatMap((n) => [{ node: n, depth }, ...flatten(n.children, depth + 1)]);
}

/** The user's saved articles (hidden when logged out or empty). */
function Bookmarks() {
  const [list, setList] = useState<{ articleId: string; title: string }[]>([]);
  useEffect(() => {
    api<{ articleId: string; title: string }[]>("/me/bookmarks").then(setList, () => setList([]));
  }, []);
  if (list.length === 0) return null;
  return (
    <Card>
      <h2 className="mb-2 font-bold">نشان‌شده‌ها</h2>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {list.map((b) => (
          <li key={b.articleId}>
            <Link href={`/clinical/${b.articleId}`} className="text-brand">
              {b.title}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Category tree + search, global or inside one category (DEC-020, DEC-021). */
export function ClinicalBrowser() {
  const [categories, setCategories] = useState<CategoryNode[]>([]);
  const [categoryId, setCategoryId] = useState<string>("");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<SearchItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<CategoryNode[]>("/clinical/categories").then(setCategories, () => setError("دسته‌بندی‌ها بارگذاری نشد"));
  }, []);

  const search = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ q });
      if (categoryId) params.set("categoryId", categoryId);
      const r = await api<{ items: SearchItem[] }>(`/clinical/search?${params}`);
      setItems(r.items);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "جستجو انجام نشد");
    } finally {
      setBusy(false);
    }
  };

  const flat = flatten(categories);

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold">دستیار بالینی</h1>
      <nav className="flex flex-wrap gap-3 text-sm">
        <Link href="/assistant" className="text-brand">دستیار هوشمند</Link>
        <Link href="/calculators" className="text-brand">ماشین‌حساب‌ها</Link>
        <Link href="/offline" className="text-brand">کتابخانه آفلاین</Link>
      </nav>
      <Bookmarks />
      <form onSubmit={search} className="flex flex-col gap-2 sm:flex-row">
        <input
          className="flex-1 rounded-xl border border-border bg-surface px-3 py-2.5 outline-none focus:border-brand"
          placeholder="جستجو در مطالب بالینی…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="عبارت جستجو"
        />
        <select
          className="rounded-xl border border-border bg-surface px-3 py-2.5"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          aria-label="محدوده جستجو"
        >
          <option value="">همه بخش‌ها</option>
          {flat.map(({ node, depth }) => (
            <option key={node.id} value={node.id}>
              {"— ".repeat(depth) + node.title}
            </option>
          ))}
        </select>
        <Button type="submit" disabled={busy || q.trim().length < 2}>
          جستجو
        </Button>
      </form>
      <ErrorText>{error}</ErrorText>

      {items && (
        <Card>
          {items.length === 0 ? (
            <p className="text-muted">نتیجه‌ای پیدا نشد.</p>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((it) => (
                <li key={it.id} className="py-3">
                  <Link href={`/clinical/${it.id}`} className="font-medium text-brand">
                    {it.title}
                  </Link>
                  {it.summary && <p className="mt-1 text-sm text-muted">{it.summary}</p>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card>
        <h2 className="mb-3 font-bold">دسته‌بندی‌ها</h2>
        <ul className="space-y-1">
          {flat.map(({ node, depth }) => (
            <li key={node.id} style={{ paddingInlineStart: `${depth * 1.25}rem` }} className="text-sm">
              {node.title}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
