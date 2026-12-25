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

      <CategoryBrowser
        roots={categories}
        selected={categoryId}
        onSelect={(id) => {
          setCategoryId(id);
          setItems(null);
        }}
      />
    </div>
  );
}

interface ArticleRow { id: string; title: string; summary: string | null }

function findPath(nodes: CategoryNode[], id: string, path: CategoryNode[] = []): CategoryNode[] | null {
  for (const n of nodes) {
    if (n.id === id) return [...path, n];
    const p = findPath(n.children, id, [...path, n]);
    if (p) return p;
  }
  return null;
}

/**
 * Main sections as tiles (reference §5.2: orders and prescriptions, drugs, …),
 * then subcategories (e.g. order specialties) and the articles of the chosen
 * branch, most viewed first. Calculators are their own module.
 */
function CategoryBrowser({ roots, selected, onSelect }: { roots: CategoryNode[]; selected: string; onSelect: (id: string) => void }) {
  const [list, setList] = useState<{ categoryId: string; items: ArticleRow[]; total: number; page: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const path = selected ? (findPath(roots, selected) ?? []) : [];
  const current = path.at(-1);

  useEffect(() => {
    if (!selected) return;
    let off = false;
    api<{ items: ArticleRow[]; total: number; page: number }>(`/clinical/categories/${selected}/articles?page=1`).then(
      (r) => !off && setList({ categoryId: selected, ...r }),
      () => !off && setLoadError("فهرست مطالب بارگذاری نشد"),
    );
    return () => {
      off = true;
    };
  }, [selected]);

  const more = async () => {
    if (!list) return;
    const r = await api<{ items: ArticleRow[]; total: number; page: number }>(`/clinical/categories/${list.categoryId}/articles?page=${list.page + 1}`);
    setList({ ...list, items: [...list.items, ...r.items], page: r.page });
  };

  if (!current) {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {roots.map((c) => (
          <button key={c.id} onClick={() => onSelect(c.id)} className="rounded-2xl border border-border bg-surface p-4 text-start font-bold hover:border-brand">
            {c.title}
          </button>
        ))}
        <Link href="/calculators" className="rounded-2xl border border-border bg-surface p-4 font-bold hover:border-brand">
          ماشین‌حساب‌های پزشکی
        </Link>
      </div>
    );
  }

  const shown = list && list.categoryId === selected ? list : null;
  return (
    <Card className="space-y-3">
      <nav aria-label="مسیر دسته" className="flex flex-wrap items-center gap-1 text-sm">
        <button onClick={() => onSelect("")} className="text-brand">همه بخش‌ها</button>
        {path.map((p) => (
          <span key={p.id} className="flex items-center gap-1">
            <span className="text-muted">/</span>
            <button onClick={() => onSelect(p.id)} className={p.id === selected ? "font-bold" : "text-brand"}>
              {p.title}
            </button>
          </span>
        ))}
      </nav>
      {current.children.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {current.children.map((c) => (
            <button key={c.id} onClick={() => onSelect(c.id)} className="rounded-full border border-border px-3 py-1 text-sm hover:border-brand">
              {c.title}
            </button>
          ))}
        </div>
      )}
      <ErrorText>{loadError}</ErrorText>
      {!shown ? (
        <p className="text-sm text-muted">در حال بارگذاری…</p>
      ) : shown.items.length === 0 ? (
        <p className="text-sm text-muted">هنوز مطلبی در این بخش نیست.</p>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {shown.items.map((it) => (
              <li key={it.id} className="py-2.5">
                <Link href={`/clinical/${it.id}`} className="font-medium text-brand">
                  {it.title}
                </Link>
                {it.summary && <p className="mt-0.5 line-clamp-2 text-sm text-muted">{it.summary}</p>}
              </li>
            ))}
          </ul>
          {shown.items.length < shown.total && (
            <button onClick={() => void more()} className="w-full rounded-xl border border-border py-2 text-sm">
              بیشتر ({shown.total - shown.items.length})
            </button>
          )}
        </>
      )}
    </Card>
  );
}
