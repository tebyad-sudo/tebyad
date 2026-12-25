"use client";

import { useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorText, Input, Select } from "@/components/ui";
import { upload } from "./upload";

interface Row { id: string; title: string; status: string }
interface Detail { id: string; title: string; coverPath: string | null; gallery: string[]; mediaType: string | null; mediaKey: string | null; mediaUrl: string | null }

/** Cover, gallery and explanation audio/video of a clinical article (reference §4.2). */
export function ClinicalMediaAdmin() {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [article, setArticle] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linkType, setLinkType] = useState<"audio" | "video">("video");
  const [linkUrl, setLinkUrl] = useState("");

  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: unknown) => setError(toApiError(e).message));
  const load = (id: string) => run(api<Detail>(`/admin/clinical/articles/${id}`).then(setArticle));

  async function find(e: FormEvent) {
    e.preventDefault();
    await run(api<{ items: Row[] }>(`/admin/clinical/articles?q=${encodeURIComponent(q)}&pageSize=10`).then((r) => setRows(r.items)));
  }

  function send(kind: "cover" | "gallery" | "audio") {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      void run(upload(`/admin/clinical/articles/${article!.id}/${kind}`, form).then(() => load(article!.id)));
      e.currentTarget.reset();
    };
  }

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">تصویر و صوت/ویدیوی مطالب بالینی</h2>
      <form onSubmit={find} className="flex gap-2">
        <Input label="جستجوی عنوان" value={q} onChange={(e) => setQ(e.target.value)} className="flex-1" />
        <Button type="submit" className="self-end">یافتن</Button>
      </form>
      {rows && (
        <ul className="text-sm">
          {rows.map((r) => (
            <li key={r.id}>
              <button onClick={() => void load(r.id)} className="text-brand">{r.title}</button> <span className="text-muted">({r.status})</span>
            </li>
          ))}
          {rows.length === 0 && <li className="text-muted">چیزی پیدا نشد.</li>}
        </ul>
      )}
      <ErrorText>{error}</ErrorText>
      {article && (
        <div className="space-y-3 border-t border-border pt-3">
          <p className="font-bold">{article.title}</p>
          <form onSubmit={send("cover")} className="flex items-center gap-2 text-sm">
            <span>جلد:</span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {article.coverPath && <img src={article.coverPath} alt="" className="h-10 w-10 rounded object-cover" />}
            <input type="file" name="file" accept=".jpg,.jpeg,.png,.webp" required />
            <Button type="submit">بارگذاری</Button>
          </form>
          <form onSubmit={send("gallery")} className="flex flex-wrap items-center gap-2 text-sm">
            <span>گالری ({formatNumber(article.gallery.length)}):</span>
            {article.gallery.map((g) => (
              <span key={g} className="flex items-center gap-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={g} alt="" className="h-10 w-10 rounded object-cover" />
                <button
                  type="button"
                  aria-label="حذف تصویر"
                  className="text-danger"
                  onClick={() => void run(api(`/admin/clinical/articles/${article.id}/gallery`, { method: "PUT", json: { gallery: article.gallery.filter((x) => x !== g) } }).then(() => load(article.id)))}
                >
                  ×
                </button>
              </span>
            ))}
            <input type="file" name="file" accept=".jpg,.jpeg,.png,.webp" required />
            <Button type="submit">افزودن</Button>
          </form>
          <p className="text-sm">
            توضیح صوتی/ویدیویی: {article.mediaType ? `${article.mediaType === "audio" ? "صوت" : "ویدیو"} (${article.mediaKey ? "فایل" : "لینک"})` : "ندارد"}
          </p>
          <form onSubmit={send("audio")} className="flex items-center gap-2 text-sm">
            <span>فایل صوتی:</span>
            <input type="file" name="file" accept=".mp3,.m4a,.ogg" required />
            <Button type="submit">بارگذاری</Button>
          </form>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(api(`/admin/clinical/articles/${article.id}/media`, { method: "PUT", json: { media: { type: linkType, url: linkUrl } } }).then(() => load(article.id)));
            }}
            className="flex flex-wrap items-end gap-2"
          >
            <Select label="نوع" value={linkType} onChange={(e) => setLinkType(e.target.value as "audio" | "video")}>
              <option value="video">ویدیو</option>
              <option value="audio">صوت</option>
            </Select>
            <Input label="لینک https" dir="ltr" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} required className="flex-1" />
            <Button type="submit">ثبت لینک</Button>
            {article.mediaType && (
              <Button type="button" onClick={() => void run(api(`/admin/clinical/articles/${article.id}/media`, { method: "PUT", json: { media: null } }).then(() => load(article.id)))}>
                حذف توضیح
              </Button>
            )}
          </form>
        </div>
      )}
    </Card>
  );
}

/** «خلأ محتوایی»: what users searched for and did not find (CLIN-01). */
export function SearchGaps() {
  const [days, setDays] = useState(30);
  const gaps = useApi<{ query: string; count: number; users: number; lastAt: string }[]>(`/admin/clinical/search-gaps?days=${days}`);
  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold">جستجوهای بی‌نتیجه</h2>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="rounded-lg border border-border bg-surface px-2 py-1 text-sm" aria-label="بازه">
          <option value={7}>۷ روز</option>
          <option value={30}>۳۰ روز</option>
          <option value={90}>۹۰ روز</option>
        </select>
      </div>
      {gaps.error && <ErrorText>{gaps.error.message}</ErrorText>}
      {gaps.data && gaps.data.length === 0 && <p className="text-sm text-muted">جستجوی بی‌نتیجه‌ای ثبت نشده است.</p>}
      {gaps.data && gaps.data.length > 0 && (
        <table className="w-full text-sm">
          <thead className="text-muted">
            <tr>
              <th className="text-start font-normal">عبارت</th>
              <th className="text-start font-normal">تعداد</th>
              <th className="text-start font-normal">کاربر</th>
            </tr>
          </thead>
          <tbody>
            {gaps.data.map((g) => (
              <tr key={g.query} className="border-t border-border">
                <td className="py-1">{g.query}</td>
                <td>{formatNumber(g.count)}</td>
                <td>{formatNumber(g.users)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
