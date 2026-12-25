"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { isolateLatinLines } from "@tebyad/shared";
import { api, ApiError } from "@/lib/api";
import { Card, SecondaryButton } from "@/components/ui";
import { ProtectedContent } from "@/components/protected-content";

interface Article {
  id: string;
  title: string;
  summary: string | null;
  sections: { heading: string; html: string }[];
  coverPath: string | null;
  gallery: string[];
  media: { type: "audio" | "video"; url: string } | null;
}

export function ArticleView({ id }: { id: string }) {
  const [article, setArticle] = useState<Article | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [saved, setSaved] = useState<boolean | null>(null);

  useEffect(() => {
    api<Article>(`/clinical/articles/${id}`).then(setArticle, (e: unknown) =>
      setError(e instanceof ApiError ? e : new ApiError(0, "NETWORK", "ارتباط با سرور برقرار نشد")),
    );
    api<{ articleId: string }[]>("/me/bookmarks").then(
      (list) => setSaved(list.some((b) => b.articleId === id)),
      () => setSaved(null),
    );
  }, [id]);

  const toggleSaved = async () => {
    const next = !saved;
    await api(`/me/bookmarks/${id}`, { method: next ? "PUT" : "DELETE" }).then(() => setSaved(next), () => undefined);
  };

  if (error) {
    return (
      <Card className="space-y-3">
        <p>{error.message}</p>
        {error.status === 401 && <Link href="/login" className="text-brand">ورود</Link>}
        {error.status === 402 && <Link href="/plans" className="text-brand">مشاهده اشتراک‌ها</Link>}
      </Card>
    );
  }
  if (!article) return <p className="text-muted">در حال بارگذاری…</p>;

  return (
    <ProtectedContent>
      <article className="space-y-4">
        {article.coverPath && (
          // Public cover from our API (content-hash name); next/image adds nothing here.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={article.coverPath} alt="" className="max-h-64 w-full rounded-xl object-cover" />
        )}
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-2xl font-bold">{article.title}</h1>
          {saved !== null && (
            <SecondaryButton onClick={toggleSaved} aria-pressed={saved} className="shrink-0 text-sm">
              {saved ? "نشان شده" : "نشان کردن"}
            </SecondaryButton>
          )}
        </div>
        {article.summary && <p className="text-muted">{article.summary}</p>}
        {article.media && (
          <Card className="space-y-2">
            <h2 className="font-bold">{article.media.type === "audio" ? "توضیح صوتی" : "توضیح ویدیویی"}</h2>
            {article.media.type === "audio" ? (
              <audio controls preload="none" src={article.media.url} className="w-full" controlsList="nodownload" />
            ) : (
              <video controls preload="none" src={article.media.url} className="w-full rounded-lg" controlsList="nodownload" />
            )}
          </Card>
        )}
        {article.sections.map((s, i) => (
          <Card key={i} className="prose-fa">
            <h2>{s.heading}</h2>
            {/* Section HTML is sanitized on the server when saved (sanitizeRichHtml). */}
            <div dangerouslySetInnerHTML={{ __html: isolateLatinLines(s.html) }} />
          </Card>
        ))}
        {article.gallery.length > 0 && (
          <Card>
            <h2 className="mb-2 font-bold">تصاویر</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {article.gallery.map((g) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={g} src={g} alt="" loading="lazy" className="aspect-square w-full rounded-lg object-cover" />
              ))}
            </div>
          </Card>
        )}
      </article>
    </ProtectedContent>
  );
}
