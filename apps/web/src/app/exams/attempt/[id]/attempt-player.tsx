"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorCard, ErrorText, Html, Loading, SecondaryButton } from "@/components/ui";

interface Overview {
  id: string;
  currentPosition: number;
  elapsedSeconds: number;
  timeLimitSeconds: number | null;
  submittedAt: string | null;
  report: Report | null;
  items: { position: number; answered: boolean; revealed: boolean; isCorrect: boolean | null }[];
}
interface Question {
  position: number;
  questionId: string;
  stemHtml: string;
  year: number | null;
  lesson: string | null;
  topic: string | null;
  percentCorrect: number | null;
  options: { id: string; bodyHtml: string }[];
  selectedOptionId: string | null;
  revealed: boolean;
  correctOptionId: string | null;
  isCorrect: boolean | null;
  /** Share of users per option, shown with the answer; null = not enough data. */
  optionPercents: { optionId: string; percent: number }[] | null;
  explanationHtml: string | null;
  explanationMedia: { imageUrl: string | null; audioUrl: string | null; videoUrl: string | null } | null;
  /** EXAM-01: explanation exists but is for subscribers. */
  explanationLocked: boolean;
}
interface Report {
  total: number;
  correct: number;
  wrong: number;
  unanswered: number;
  negativePoints: number;
  score: number;
  maxScore: number;
  percentCorrect: number;
  passed: boolean | null;
  byLesson: { lessonId: string | null; lessonTitle: string | null; total: number; correct: number; wrong: number; percentCorrect: number }[];
}

const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

export function AttemptPlayer({ id }: { id: string }) {
  const overview = useApi<Overview>(`/exam-attempts/${id}`);
  const [position, setPosition] = useState<number | null>(null);
  const pos = position ?? overview.data?.currentPosition ?? 0;
  const question = useApi<Question>(overview.data ? `/exam-attempts/${id}/questions/${pos}` : null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  /** After the exam: going through the answers instead of the report. */
  const [reviewing, setReviewing] = useState(false);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const elapsedRef = useRef(0);
  const finished = Boolean(report ?? overview.data?.submittedAt);
  const seconds = elapsed ?? overview.data?.elapsedSeconds ?? 0;
  const limit = overview.data?.timeLimitSeconds ?? null;
  useEffect(() => {
    elapsedRef.current = seconds;
  }, [seconds]);

  const submit = useCallback(async () => {
    try {
      setReport(await api<Report>(`/exam-attempts/${id}/submit`, { method: "POST" }));
    } catch (e) {
      setError(toApiError(e).message);
    }
  }, [id]);

  // Local timer (auto-submit at the time limit); progress is saved every 15 s so another device can resume.
  useEffect(() => {
    if (!overview.data || finished) return;
    const base = overview.data.elapsedSeconds;
    const t = setInterval(() => {
      setElapsed((e) => (e ?? base) + 1);
      if (limit && elapsedRef.current + 1 >= limit) void submit();
    }, 1000);
    const s = setInterval(() => {
      void api(`/exam-attempts/${id}/progress`, { method: "POST", json: { currentPosition: pos, elapsedSeconds: elapsedRef.current } }).catch(() => undefined);
    }, 15_000);
    return () => {
      clearInterval(t);
      clearInterval(s);
    };
  }, [overview.data, finished, id, pos, limit, submit]);

  async function answer(reveal: boolean) {
    const q = question.data;
    if (!q || !selected) return;
    setError(null);
    try {
      await api(`/exam-attempts/${id}/answers`, { method: "POST", json: { questionId: q.questionId, optionId: selected, reveal } });
      question.reload();
      overview.reload();
    } catch (e) {
      setError(toApiError(e).message);
    }
  }

  function go(p: number) {
    setPosition(p);
    setSelected(null);
  }

  if (overview.error) return <ErrorCard error={overview.error} />;
  if (!overview.data) return <Loading />;
  const shownReport = report ?? overview.data.report;
  const items = overview.data.items;
  const q = question.data;
  const choice = selected ?? q?.selectedOptionId ?? null;

  if (shownReport && finished && !reviewing) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-bold">کارنامه آزمون</h1>
        <Card className="grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
          <Stat label="نمره" value={`${formatNumber(shownReport.score)} از ${formatNumber(shownReport.maxScore)}`} />
          <Stat label="درصد صحیح" value={`${formatNumber(shownReport.percentCorrect)}٪`} />
          <Stat label="صحیح / غلط" value={`${formatNumber(shownReport.correct)} / ${formatNumber(shownReport.wrong)}`} />
          <Stat label="نزده" value={formatNumber(shownReport.unanswered)} />
        </Card>
        {shownReport.passed !== null && (
          <p className={`text-center font-bold ${shownReport.passed ? "text-brand" : "text-danger"}`}>{shownReport.passed ? "قبول" : "زیر حد نصاب"}</p>
        )}
        <Card>
          <h2 className="mb-2 font-bold">به تفکیک درس</h2>
          <table className="w-full text-sm">
            <thead className="text-muted">
              <tr>
                <th className="text-start">درس</th>
                <th>سؤال</th>
                <th>صحیح</th>
                <th>درصد</th>
              </tr>
            </thead>
            <tbody>
              {shownReport.byLesson.map((l) => (
                <tr key={l.lessonId ?? "none"} className="border-t border-border text-center">
                  <td className="py-1.5 text-start">{l.lessonTitle ?? "بدون درس"}</td>
                  <td>{formatNumber(l.total)}</td>
                  <td>{formatNumber(l.correct)}</td>
                  <td>{formatNumber(l.percentCorrect)}٪</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <div className="flex gap-2">
          <SecondaryButton onClick={() => { setReviewing(true); overview.reload(); question.reload(); go(0); }}>مرور پاسخ‌ها</SecondaryButton>
          <Link href="/exams" className="rounded-xl border border-border px-4 py-2.5">بازگشت</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className="font-bold">
          سؤال {formatNumber(pos + 1)} از {formatNumber(items.length)}
        </span>
        <span className="ms-auto tabular-nums text-muted" aria-label="زمان">
          {clock(limit ? Math.max(0, limit - seconds) : seconds)}
        </span>
        {!finished && <Button onClick={() => void submit()}>پایان آزمون</Button>}
        {finished && <SecondaryButton onClick={() => setReviewing(false)}>کارنامه</SecondaryButton>}
      </div>
      <ErrorText>{error}</ErrorText>
      {!q ? (
        <Loading />
      ) : (
        <Card className="space-y-4">
          <p className="text-xs text-muted">
            {[q.lesson, q.topic].filter(Boolean).join(" · ")}
            {q.year ? ` · ${formatNumber(q.year)}` : ""}
            {q.percentCorrect !== null ? ` · ${formatNumber(q.percentCorrect)}٪ کاربران درست پاسخ داده‌اند` : ""}
          </p>
          <Html html={q.stemHtml} />
          <ol className="space-y-2">
            {q.options.map((o, i) => {
              const isCorrect = q.revealed && o.id === q.correctOptionId;
              const isWrongPick = q.revealed && o.id === q.selectedOptionId && o.id !== q.correctOptionId;
              return (
                <li key={o.id}>
                  <button
                    type="button"
                    disabled={q.revealed}
                    onClick={() => setSelected(o.id)}
                    className={`flex w-full items-start gap-2 rounded-xl border p-3 text-start ${
                      isCorrect ? "border-brand bg-brand/10" : isWrongPick ? "border-danger bg-danger/10" : choice === o.id ? "border-brand" : "border-border"
                    }`}
                  >
                    <span className="text-muted">{formatNumber(i + 1)})</span>
                    <Html html={o.bodyHtml} className="flex-1" />
                    {q.revealed && q.optionPercents && (
                      <span className="shrink-0 text-xs text-muted" title="درصد کاربرانی که این گزینه را زده‌اند">
                        {formatNumber(q.optionPercents.find((p) => p.optionId === o.id)?.percent ?? 0)}٪
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
          {!q.revealed && (
            <div className="flex flex-wrap gap-2">
              <Button disabled={!choice} onClick={() => void answer(true)}>ثبت و مشاهده پاسخ</Button>
              <SecondaryButton disabled={!choice} onClick={() => void answer(false)}>فقط ثبت</SecondaryButton>
            </div>
          )}
          {q.revealed && (q.explanationHtml || q.explanationMedia) && (
            <div className="space-y-3 rounded-xl bg-background p-3">
              <p className="text-sm font-bold">پاسخ تشریحی</p>
              {q.explanationHtml && <Html html={q.explanationHtml} />}
              {q.explanationMedia?.imageUrl && (
                // Access-checked API image; next/image adds nothing here.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={q.explanationMedia.imageUrl} alt="تصویر پاسخ تشریحی" className="max-h-80 rounded-lg" />
              )}
              {q.explanationMedia?.audioUrl && <audio controls preload="none" src={q.explanationMedia.audioUrl} className="w-full" controlsList="nodownload" aria-label="توضیح صوتی" />}
              {q.explanationMedia?.videoUrl && <video controls preload="none" src={q.explanationMedia.videoUrl} className="w-full rounded-lg" controlsList="nodownload" />}
            </div>
          )}
          {q.revealed && q.explanationLocked && (
            <div className="space-y-2 rounded-xl border border-brand/40 bg-brand/5 p-3 text-center">
              <p className="text-sm">🔒 پاسخ تشریحی (متن، تصویر، صوت و ویدیو) برای مشترکان است.</p>
              <Link href="/plans" className="inline-block rounded-xl bg-brand px-4 py-2 text-sm text-brand-contrast">
                خرید اشتراک برای مشاهده پاسخ تشریحی
              </Link>
            </div>
          )}
        </Card>
      )}
      <div className="flex gap-2">
        <SecondaryButton disabled={pos === 0} onClick={() => go(pos - 1)}>قبلی</SecondaryButton>
        <SecondaryButton disabled={pos >= items.length - 1} onClick={() => go(pos + 1)}>بعدی</SecondaryButton>
      </div>
      <nav aria-label="فهرست سؤال‌ها" className="flex flex-wrap gap-1.5">
        {items.map((it) => (
          <button
            key={it.position}
            onClick={() => go(it.position)}
            className={`h-9 w-9 rounded-lg border text-sm ${it.position === pos ? "border-brand" : "border-border"} ${
              it.isCorrect === true ? "bg-brand/15" : it.isCorrect === false ? "bg-danger/15" : it.answered ? "bg-muted/15" : ""
            }`}
          >
            {formatNumber(it.position + 1)}
          </button>
        ))}
      </nav>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted">{label}</p>
      <p className="font-bold">{value}</p>
    </div>
  );
}
