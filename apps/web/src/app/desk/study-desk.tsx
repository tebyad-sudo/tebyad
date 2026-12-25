"use client";

import Link from "next/link";
import { formatNumber } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Card, ErrorCard, Loading } from "@/components/ui";

interface Desk {
  bookmarks: { articleId: string; title: string }[];
  courses: { courseId: string; slug: string; title: string; videos: number; completed: number; lastVideoTitle: string | null }[];
  flashcards: { deckId: string; title: string; due: number; studiedPercent: number; masteredPercent: number }[];
  exams: { attemptId: string; title: string | null; answered: number; total: number }[];
}

function Bar({ value, label }: { value: number; label: string }) {
  return (
    <div className="space-y-0.5">
      <div className="flex justify-between text-xs text-muted">
        <span>{label}</span>
        <span>{formatNumber(value)}٪</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-border" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="h-full bg-accent" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

/**
 * «میز مطالعه» (reference spec §7.2): bookmarked clinical content on top, then three
 * "continue" groups: courses being watched, flashcards on the desk, unfinished exams.
 */
export function StudyDesk() {
  const d = useApi<Desk>("/me/desk");
  if (d.error) return <ErrorCard error={d.error} />;
  if (!d.data) return <Loading />;
  const { bookmarks, courses, flashcards, exams } = d.data;
  const due = flashcards.reduce((n, f) => n + f.due, 0);
  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">میز مطالعه</h1>

      <section className="space-y-2">
        <h2 className="font-bold">نشان‌شده‌های دستیار بالینی</h2>
        {bookmarks.length === 0 ? (
          <p className="text-sm text-muted">هنوز مطلبی را نشان نکرده‌اید. در صفحه هر مطلب، دکمه نشان را بزنید.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {bookmarks.map((b) => (
              <Link key={b.articleId} href={`/clinical/${b.articleId}`} className="rounded-xl border border-border px-3 py-2 text-sm">
                {b.title}
              </Link>
            ))}
          </div>
        )}
      </section>

      <div className="grid gap-3 sm:grid-cols-3">
        <a href="#courses" className="rounded-xl bg-brand px-4 py-3 text-center text-brand-contrast">
          ادامه دوره‌ها ({formatNumber(courses.length)})
        </a>
        <Link href="/flashcards/desk/study" className="rounded-xl bg-brand px-4 py-3 text-center text-brand-contrast">
          ادامه فلش‌کارت‌ها ({formatNumber(due)} کارت امروز)
        </Link>
        <a href="#exams" className="rounded-xl bg-brand px-4 py-3 text-center text-brand-contrast">
          ادامه آزمون‌ها ({formatNumber(exams.length)})
        </a>
      </div>

      <section id="courses" className="space-y-2">
        <h2 className="font-bold">دوره‌های در حال مشاهده</h2>
        {courses.length === 0 && <p className="text-sm text-muted">دوره نیمه‌تمامی ندارید.</p>}
        {courses.map((c) => (
          <Card key={c.courseId} className="space-y-2">
            <div className="flex items-center gap-2">
              <h3 className="font-bold">{c.title}</h3>
              <Link href={`/courses/${c.slug}`} className="ms-auto text-sm text-brand">
                ادامه
              </Link>
            </div>
            {c.lastVideoTitle && <p className="text-xs text-muted">آخرین ویدیو: {c.lastVideoTitle}</p>}
            <Bar value={c.videos ? Math.round((c.completed / c.videos) * 100) : 0} label={`${formatNumber(c.completed)} از ${formatNumber(c.videos)} ویدیو`} />
          </Card>
        ))}
      </section>

      <section className="space-y-2">
        <div className="flex items-center">
          <h2 className="font-bold">فلش‌کارت‌های میز</h2>
          <Link href="/flashcards/desk" className="ms-auto text-sm text-brand">
            مدیریت میز
          </Link>
        </div>
        {flashcards.length === 0 && (
          <p className="text-sm text-muted">
            بسته‌ای روی میز ندارید. از <Link href="/flashcards" className="text-brand">فلش‌کارت‌ها</Link> اضافه کنید.
          </p>
        )}
        {flashcards.map((f) => (
          <Card key={f.deckId} className="space-y-2">
            <div className="flex items-center gap-2">
              <h3 className="font-bold">{f.title}</h3>
              <span className="ms-auto text-xs text-muted">{formatNumber(f.due)} کارت برای امروز</span>
            </div>
            <Bar value={f.studiedPercent} label="یک‌بار مطالعه‌شده" />
            <Bar value={f.masteredPercent} label="تثبیت‌شده" />
          </Card>
        ))}
      </section>

      <section id="exams" className="space-y-2">
        <h2 className="font-bold">آزمون‌های در حال شرکت</h2>
        {exams.length === 0 && <p className="text-sm text-muted">آزمون نیمه‌تمامی ندارید.</p>}
        {exams.map((e) => (
          <Card key={e.attemptId} className="flex flex-wrap items-center gap-2">
            <span className="font-bold">{e.title ?? "آزمون ساخته‌شده"}</span>
            <span className="text-xs text-muted">
              {formatNumber(e.answered)} از {formatNumber(e.total)} پاسخ
            </span>
            <Link href={`/exams/attempt/${e.attemptId}`} className="ms-auto text-sm text-brand">
              ادامه
            </Link>
          </Card>
        ))}
      </section>
    </div>
  );
}
