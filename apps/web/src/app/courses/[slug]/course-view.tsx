"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorCard, ErrorText, Html, Loading } from "@/components/ui";
import { VideoPlayer } from "./video-player";

interface Course {
  id: string;
  title: string;
  description: string | null;
  hasAccess: boolean;
  chapters: {
    id: string;
    title: string;
    videos: { id: string; title: string; durationSeconds: number | null; isFreePreview: boolean; posterUrl: string | null; completed: boolean; quizzes: { id: string; title: string }[] }[];
    quizzes: { id: string; title: string }[];
  }[];
  certificate: {
    eligible: boolean;
    scorePercent: number;
    allVideosWatched: boolean;
    thresholdPercent: number;
    completedVideos: number;
    totalVideos: number;
    issued: { id: string; serial: string; hasPdf: boolean } | null;
  };
}

export function CourseView({ slug }: { slug: string }) {
  const course = useApi<Course>(`/courses/${slug}`);
  const [videoId, setVideoId] = useState<string | null>(null);
  const [quizId, setQuizId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function issue(courseId: string) {
    setError(null);
    try {
      await api(`/courses/${courseId}/certificate`, { method: "POST" });
      course.reload();
    } catch (e) {
      setError(toApiError(e).message);
    }
  }

  if (course.error) return <ErrorCard error={course.error} />;
  if (!course.data) return <Loading />;
  const c = course.data;
  const cert = c.certificate;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{c.title}</h1>
      {c.description && <Html html={c.description} className="text-sm text-muted" />}
      {!c.hasAccess && <ErrorCard error={{ status: 402, message: "برای تماشای دوره اشتراک فعال لازم است" }} />}
      {videoId && <VideoPlayer key={videoId} videoId={videoId} onProgress={(done) => done && course.reload()} />}
      {quizId && <QuizPanel key={quizId} quizId={quizId} onDone={() => course.reload()} />}

      {c.chapters.map((ch) => (
        <Card key={ch.id} className="space-y-2">
          <h2 className="font-bold">{ch.title}</h2>
          <ul className="space-y-1">
            {ch.videos.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2">
                <button disabled={!c.hasAccess && !v.isFreePreview} onClick={() => { setQuizId(null); setVideoId(v.id); }} className="flex items-center gap-2 text-start hover:text-brand disabled:opacity-50">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {v.posterUrl && <img src={v.posterUrl} alt="" loading="lazy" className="aspect-video w-28 rounded-lg object-cover" />}
                  <span>
                  {v.completed ? "✓ " : "▶ "}
                  {v.title}
                  </span>
                </button>
                {v.isFreePreview && !c.hasAccess && <span className="rounded bg-brand/10 px-1.5 text-xs text-brand">نمونه رایگان</span>}
                {v.durationSeconds && <span className="text-xs text-muted">{formatNumber(Math.ceil(v.durationSeconds / 60))} دقیقه</span>}
                {v.quizzes.map((q) => (
                  <button key={q.id} disabled={!c.hasAccess} onClick={() => setQuizId(q.id)} className="text-xs text-brand">
                    آزمونک: {q.title}
                  </button>
                ))}
              </li>
            ))}
            {ch.quizzes.map((q) => (
              <li key={q.id}>
                <button disabled={!c.hasAccess} onClick={() => { setVideoId(null); setQuizId(q.id); }} className="text-brand">
                  آزمونک پایان فصل: {q.title}
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ))}

      <Card className="space-y-2">
        <h2 className="font-bold">گواهی دوره</h2>
        <p className="text-sm text-muted">
          شرط: امتیاز کل آزمونک‌ها {formatNumber(cert.thresholdPercent)}٪ یا بیشتر و تماشای کامل همه ویدیوها.
        </p>
        <p className="text-sm">
          امتیاز شما: {formatNumber(cert.scorePercent)}٪ · ویدیوهای کامل‌شده: {formatNumber(cert.completedVideos)} از {formatNumber(cert.totalVideos)}
        </p>
        <ErrorText>{error}</ErrorText>
        {cert.issued ? (
          <p className="text-sm">
            شماره گواهی: <span dir="ltr">{cert.issued.serial}</span>
            {cert.issued.hasPdf ? (
              <a href={`/api/certificates/${cert.issued.id}/pdf`} className="ms-3 text-brand">
                دریافت PDF
              </a>
            ) : (
              <button type="button" className="ms-3 text-brand" onClick={() => void issue(c.id)}>
                ساخت فایل PDF
              </button>
            )}
          </p>
        ) : (
          <Button disabled={!cert.eligible} onClick={() => void issue(c.id)}>
            دریافت گواهی
          </Button>
        )}
      </Card>
    </div>
  );
}

interface Quiz { id: string; title: string; maxAttempts: number | null; questions: { id: string; stemHtml: string; options: string[] }[]; attempts: { score: number; maxScore: number }[] }
interface QuizResult { score: number; maxScore: number; review: { correctIndex: number; correct: boolean }[] }

function QuizPanel({ quizId, onDone }: { quizId: string; onDone: () => void }) {
  const quiz = useApi<Quiz>(`/quizzes/${quizId}`);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [result, setResult] = useState<QuizResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(q: Quiz) {
    try {
      setResult(await api<QuizResult>(`/quizzes/${quizId}/attempts`, { method: "POST", json: { answers: q.questions.map((_x, i) => answers[i] ?? null) } }));
      onDone();
    } catch (e) {
      setError(toApiError(e).message);
    }
  }

  if (quiz.error) return <ErrorCard error={quiz.error} />;
  if (!quiz.data) return <Loading />;
  const q = quiz.data;
  return (
    <Card className="space-y-3">
      <h2 className="font-bold">{q.title}</h2>
      {q.maxAttempts !== null && (
        <p className="text-sm text-muted">
          دفعات مجاز: {formatNumber(q.maxAttempts)} · استفاده‌شده: {formatNumber(q.attempts.length + (result ? 1 : 0))}
        </p>
      )}
      {q.questions.map((qq, i) => (
        <fieldset key={qq.id} className="space-y-1">
          <legend>
            <Html html={qq.stemHtml} />
          </legend>
          {qq.options.map((o, j) => {
            const correct = result && result.review[i]!.correctIndex === j;
            return (
              <label key={j} className={`flex items-center gap-2 rounded-lg p-1.5 ${correct ? "bg-brand/10" : ""}`}>
                <input type="radio" name={qq.id} disabled={Boolean(result)} checked={answers[i] === j} onChange={() => setAnswers({ ...answers, [i]: j })} />
                {o}
              </label>
            );
          })}
        </fieldset>
      ))}
      <ErrorText>{error}</ErrorText>
      {result ? (
        <div className="flex items-center gap-3">
          <p className="font-bold">
            امتیاز: {formatNumber(result.score)} از {formatNumber(result.maxScore)}
          </p>
          <Button onClick={() => { setResult(null); setAnswers({}); }}>تلاش دوباره</Button>
        </div>
      ) : (
        <Button onClick={() => void submit(q)}>ثبت پاسخ‌ها</Button>
      )}
    </Card>
  );
}
