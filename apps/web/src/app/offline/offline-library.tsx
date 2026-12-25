"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import type { CategoryNode } from "@/lib/api";
import { formatDateTime, formatNumber } from "@/lib/format";
import {
  offlineArticle,
  offlineArticlesIn,
  type OfflineCalculator,
  offlineCalculators,
  offlineCategories,
  type OfflineArticle,
  offlineStatus,
  type OfflineStatus,
  searchOffline,
  syncOffline,
} from "@/lib/offline-db";
import { toApiError } from "@/lib/use-api";
import { Button, Card, ErrorText, Html, Input, Loading } from "@/components/ui";
import { ProtectedContent } from "@/components/protected-content";
import { CalculatorForm } from "@/components/calculator-form";

const LOCK_TEXT: Record<NonNullable<OfflineStatus["lock"]>, string> = {
  never_synced: "هنوز مطلبی روی این دستگاه ذخیره نشده است. با اتصال به اینترنت، دکمه «دریافت مطالب» را بزنید.",
  subscription_ended: "اشتراک شما تمام شده است. برای استفاده آفلاین، اشتراک را تمدید و دوباره همگام‌سازی کنید.",
  sync_too_old: "مدت زیادی همگام‌سازی نشده است. برای ادامه استفاده آفلاین، یک بار با اینترنت همگام‌سازی کنید.",
};

/**
 * Same-page navigation without a server round trip (works offline):
 * Next.js syncs useSearchParams with window.history.pushState.
 */
const openLocally = (id: string | null) => (e: React.MouseEvent) => {
  e.preventDefault();
  window.history.pushState(null, "", id ? `/offline?id=${id}` : "/offline");
};

function ArticleView({ id }: { id: string }) {
  const [a, setA] = useState<OfflineArticle | null | undefined>(undefined);
  useEffect(() => {
    let off = false;
    void offlineArticle(id).then((x) => !off && setA(x ?? null));
    return () => {
      off = true;
    };
  }, [id]);
  if (a === undefined) return <Loading />;
  if (a === null) return <Card>این مطلب روی دستگاه ذخیره نشده است.</Card>;
  return (
    <article className="space-y-4">
      <Link href="/offline" onClick={openLocally(null)} className="text-sm text-brand">
        بازگشت به کتابخانه
      </Link>
      <ProtectedContent className="space-y-4">
        <h1 className="text-xl font-bold">{a.title}</h1>
        {a.summary && <p className="text-muted">{a.summary}</p>}
        {a.sections.map((s, i) => (
          <section key={i} className="space-y-2">
            <h2 className="font-bold">{s.heading}</h2>
            <Html html={s.html} />
          </section>
        ))}
      </ProtectedContent>
    </article>
  );
}

function CategoryList({ nodes, depth = 0, onPick }: { nodes: CategoryNode[]; depth?: number; onPick: (c: CategoryNode) => void }) {
  return (
    <ul className={depth ? "ms-4 border-s border-border ps-3" : "space-y-1"}>
      {nodes.map((n) => (
        <li key={n.id}>
          <button className="py-1 text-start hover:text-brand" onClick={() => onPick(n)}>
            {n.title}
          </button>
          {n.children.length > 0 && <CategoryList nodes={n.children} depth={depth + 1} onPick={onPick} />}
        </li>
      ))}
    </ul>
  );
}

export function OfflineLibrary() {
  const params = useSearchParams();
  const articleId = params.get("id");
  const [status, setStatus] = useState<OfflineStatus | null>(null);
  const [syncing, setSyncing] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<OfflineArticle[] | null>(null);
  const [cats, setCats] = useState<CategoryNode[]>([]);
  const [online, setOnline] = useState(true);
  const [calcs, setCalcs] = useState<OfflineCalculator[]>([]);
  const [calc, setCalc] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setStatus(await offlineStatus());
    setCats(await offlineCategories());
    setCalcs(await offlineCalculators());
  }, []);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    void offlineStatus().then(setStatus);
    void offlineCategories().then(setCats);
    void offlineCalculators().then(setCalcs);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const sync = async () => {
    setError("");
    setSyncing(0);
    try {
      await syncOffline((n) => setSyncing(n));
    } catch (e) {
      setError(toApiError(e).message);
    } finally {
      setSyncing(null);
      await refresh();
    }
  };

  if (!status) return <Loading />;
  if (articleId && !status.lock) return <ArticleView id={articleId} />;

  return (
    <div className="space-y-4">
      <Card className="space-y-2">
        <h1 className="text-xl font-bold">کتابخانه آفلاین</h1>
        {!online && <p className="text-sm text-danger">اکنون آفلاین هستید.</p>}
        <p className="text-sm text-muted">
          {formatNumber(status.articleCount)} مطلب روی این دستگاه
          {status.lastSyncAt && ` · آخرین همگام‌سازی ${formatDateTime(status.lastSyncAt)}`}
        </p>
        {status.lock && <p className="text-sm">{LOCK_TEXT[status.lock]}</p>}
        <Button disabled={syncing !== null || !online} onClick={sync}>
          {syncing !== null ? `در حال دریافت… ${formatNumber(syncing)}` : status.lastSyncAt ? "به‌روزرسانی مطالب" : "دریافت مطالب"}
        </Button>
        <ErrorText>{error}</ErrorText>
      </Card>

      {!status.lock && (
        <>
          <Card className="space-y-3">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setResults(await searchOffline(q));
              }}
            >
              <Input label="جستجو در مطالب ذخیره‌شده" value={q} onChange={(e) => setQ(e.target.value)} />
            </form>
            {results && (
              <ul className="divide-y divide-border">
                {results.map((a) => (
                  <li key={a.id}>
                    <Link href={`/offline?id=${a.id}`} onClick={openLocally(a.id)} className="block py-2 hover:text-brand">
                      {a.title}
                    </Link>
                  </li>
                ))}
                {results.length === 0 && <li className="py-2 text-sm text-muted">نتیجه‌ای پیدا نشد.</li>}
              </ul>
            )}
          </Card>
          {calcs.length > 0 && (
            <Card className="space-y-2">
              <h2 className="font-bold">ماشین‌حساب‌ها</h2>
              <div className="flex flex-wrap gap-2">
                {calcs.map((c) => (
                  <button key={c.id} onClick={() => setCalc(c.slug)} className="rounded-xl border border-border px-3 py-1.5 text-sm">
                    {c.title}
                  </button>
                ))}
              </div>
            </Card>
          )}
          {calcs
            .filter((c) => c.slug === calc)
            .map((c) => (
              <CalculatorForm key={c.slug} title={c.title} definition={c.definition} />
            ))}
          <Card>
            <h2 className="mb-2 font-bold">دسته‌ها</h2>
            <CategoryList
              nodes={cats}
              onPick={async (c) => {
                setQ(c.title);
                setResults(await offlineArticlesIn(c.id));
              }}
            />
          </Card>
        </>
      )}
    </div>
  );
}
