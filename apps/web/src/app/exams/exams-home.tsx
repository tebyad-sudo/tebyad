"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { formatDateTime, formatNumber } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorCard, ErrorText, Input, Loading, Select } from "@/components/ui";

interface Exam { id: string; title: string; source: "national" | "authored"; year: number | null; questionCount: number }
interface Builder { lessons: { id: string; title: string }[]; years: number[] }
interface AttemptRow { id: string; kind: string; examTitle: string | null; submittedAt: string | null; startedAt: string; score: number | null }

export function ExamsHome() {
  const router = useRouter();
  const exams = useApi<Exam[]>("/exams");
  const builder = useApi<Builder>("/exams/builder-options");
  const attempts = useApi<AttemptRow[]>("/exam-attempts");
  const [lessonIds, setLessonIds] = useState<string[]>([]);
  const [year, setYear] = useState("");
  const [count, setCount] = useState("20");
  const [minutes, setMinutes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start(body: unknown) {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ id: string }>("/exam-attempts", { method: "POST", json: body });
      router.push(`/exams/attempt/${res.id}`);
    } catch (e) {
      setError(toApiError(e).message);
      setBusy(false);
    }
  }

  function build(e: FormEvent) {
    e.preventDefault();
    void start({
      kind: "custom",
      lessonIds: lessonIds.length ? lessonIds : undefined,
      years: year ? [Number(year)] : undefined,
      count: Number(count),
      timeLimitMinutes: minutes ? Number(minutes) : undefined,
    });
  }

  if (exams.error) return <ErrorCard error={exams.error} />;
  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">بانک آزمون</h1>
      <ErrorText>{error}</ErrorText>

      <section className="space-y-3">
        <h2 className="font-bold">آزمون‌ها</h2>
        {!exams.data ? (
          <Loading />
        ) : exams.data.length === 0 ? (
          <p className="text-muted">هنوز آزمونی منتشر نشده است.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {exams.data.map((x) => (
              <Card key={x.id} className="space-y-2">
                <h3 className="font-bold">{x.title}</h3>
                <p className="text-sm text-muted">
                  {x.source === "national" ? "کشوری" : "تألیفی"}
                  {x.year ? ` · ${formatNumber(x.year)}` : ""} · {formatNumber(x.questionCount)} سؤال
                </p>
                <Button disabled={busy} onClick={() => void start({ kind: "exam", examId: x.id })}>
                  شروع
                </Button>
              </Card>
            ))}
          </div>
        )}
      </section>

      <Card>
        <form onSubmit={build} className="space-y-3">
          <h2 className="font-bold">آزمون‌ساز</h2>
          {builder.data && builder.data.lessons.length > 0 && (
            <fieldset className="space-y-1.5">
              <legend className="text-sm text-muted">درس‌ها (خالی = همه)</legend>
              <div className="flex flex-wrap gap-2">
                {builder.data.lessons.map((l) => {
                  const on = lessonIds.includes(l.id);
                  return (
                    <button
                      type="button"
                      key={l.id}
                      aria-pressed={on}
                      onClick={() => setLessonIds(on ? lessonIds.filter((x) => x !== l.id) : [...lessonIds, l.id])}
                      className={`rounded-full border px-3 py-1 text-sm ${on ? "border-brand bg-brand text-brand-contrast" : "border-border"}`}
                    >
                      {l.title}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <Select label="سال" value={year} onChange={(e) => setYear(e.target.value)}>
              <option value="">همه سال‌ها</option>
              {builder.data?.years.map((y) => (
                <option key={y} value={y}>
                  {formatNumber(y)}
                </option>
              ))}
            </Select>
            <Input label="تعداد سؤال" type="number" min={1} max={300} value={count} onChange={(e) => setCount(e.target.value)} required />
            <Input label="زمان (دقیقه، اختیاری)" type="number" min={1} max={600} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </div>
          <Button type="submit" disabled={busy}>
            ساخت آزمون
          </Button>
        </form>
      </Card>

      <section className="space-y-3">
        <h2 className="font-bold">آزمون‌های من</h2>
        {attempts.data?.length ? (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
            {attempts.data.map((a) => (
              <li key={a.id}>
                <Link href={`/exams/attempt/${a.id}`} className="flex items-center gap-3 p-3 text-sm hover:bg-background">
                  <span className="font-medium">{a.examTitle ?? "آزمون ساخته‌شده"}</span>
                  <span className="ms-auto text-muted">{a.submittedAt ? `نمره ${formatNumber(a.score ?? 0)}` : "ادامه"}</span>
                  <span className="text-xs text-muted">{formatDateTime(a.startedAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">هنوز آزمونی نداده‌اید.</p>
        )}
      </section>
    </div>
  );
}
