"use client";

import Link from "next/link";
import { useApi } from "@/lib/use-api";
import { Card, ErrorCard, Loading } from "@/components/ui";

interface Course { id: string; slug: string; title: string; description: string | null }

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
            <Card className="h-full hover:border-brand">
              <h2 className="font-bold">{c.title}</h2>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
