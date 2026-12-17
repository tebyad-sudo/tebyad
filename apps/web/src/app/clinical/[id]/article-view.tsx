"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { Card } from "@/components/ui";

interface Article {
  id: string;
  title: string;
  summary: string | null;
  sections: { heading: string; html: string }[];
}

export function ArticleView({ id }: { id: string }) {
  const [article, setArticle] = useState<Article | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    api<Article>(`/clinical/articles/${id}`).then(setArticle, (e: unknown) =>
      setError(e instanceof ApiError ? e : new ApiError(0, "NETWORK", "ارتباط با سرور برقرار نشد")),
    );
  }, [id]);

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
    <article className="space-y-4">
      <h1 className="text-2xl font-bold">{article.title}</h1>
      {article.summary && <p className="text-muted">{article.summary}</p>}
      {article.sections.map((s, i) => (
        <Card key={i} className="prose-fa">
          <h2>{s.heading}</h2>
          {/* Section HTML is produced by the admin Word importer and MUST be sanitized
              server-side at import time (see docs/tasks). */}
          <div dangerouslySetInnerHTML={{ __html: s.html }} />
        </Card>
      ))}
    </article>
  );
}
