"use client";

import Link from "next/link";
import { useApi } from "@/lib/use-api";
import { Card, ErrorCard, Loading } from "@/components/ui";

interface Course { id: string; slug: string; title: string; description: string | null; coverUrl: string | null }

export function CourseList() {
  const courses = useApi<Course[]>("/courses");
  if (courses.error) return <ErrorCard error={courses.error} />;
  if (!courses.data) return <Loading />;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">دوره‌های ویدیویی</h1>
      {courses.data.length === 0 && <p className="text-muted">هنوز دوره‌ای منتشر نشده است.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {courses.data.map((c) => (
          <Link key={c.id} href={`/courses/${c.slug}`}>
            <Card className="flex h-full items-center gap-3 hover:border-brand">
              {c.coverUrl && (
                // Cover from our own logged-in media route.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={c.coverUrl} alt="" loading="lazy" className="h-16 w-16 shrink-0 rounded object-cover" />
              )}
              <h2 className="font-bold">{c.title}</h2>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
