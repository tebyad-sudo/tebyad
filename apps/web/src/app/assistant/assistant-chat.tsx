"use client";

import Link from "next/link";
import type React from "react";
import { useState } from "react";
import { api } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorCard, ErrorText, Loading, SecondaryButton, Textarea } from "@/components/ui";

interface Status { enabled: boolean; profileCompleted: boolean; subscriptionActive: boolean; dailyLimit: number; usedToday: number }
interface Answer {
  id: string;
  answer: string;
  grounded: boolean;
  sources: { n: number; articleId: string; title: string; heading: string | null }[];
  disclaimer: string;
}

/**
 * AI assistant (DEC-024/025, TASK-012): answers only from Tebyad content, with numbered
 * sources linking to the articles. Personal data is removed on the server before the LLM call.
 */
export function AssistantChat() {
  const status = useApi<Status>("/assistant/status");
  const [question, setQuestion] = useState("");
  const [answers, setAnswers] = useState<(Answer & { question: string; rated?: boolean })[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (status.error) return <ErrorCard error={status.error} />;
  if (!status.data) return <Loading />;
  const s = status.data;
  if (!s.enabled) return <Card>دستیار هوشمند به‌زودی فعال می‌شود.</Card>;
  if (!s.subscriptionActive)
    return (
      <Card className="space-y-2">
        <p>برای استفاده از دستیار هوشمند اشتراک فعال لازم است.</p>
        <Link href="/plans" className="text-brand">مشاهده اشتراک‌ها</Link>
      </Card>
    );
  if (!s.profileCompleted)
    return (
      <Card className="space-y-2">
        <p>برای استفاده از دستیار هوشمند ابتدا پروفایل خود را کامل کنید.</p>
        <Link href="/account" className="text-brand">تکمیل پروفایل</Link>
      </Card>
    );

  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const a = await api<Answer>("/assistant/ask", { method: "POST", json: { question } });
      setAnswers((list) => [{ ...a, question }, ...list]);
      setQuestion("");
      status.reload();
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const rate = async (id: string, helpful: boolean) => {
    await api(`/assistant/queries/${id}/feedback`, { method: "POST", json: { helpful } }).catch(() => undefined);
    setAnswers((list) => list.map((a) => (a.id === id ? { ...a, rated: true } : a)));
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <h1 className="text-xl font-bold">دستیار هوشمند</h1>
        <p className="text-sm text-muted">
          پاسخ‌ها فقط از محتوای طبیاد و با ذکر منبع است. نام و شماره تماس را در پرسش ننویسید. امروز {formatNumber(s.usedToday)} از{" "}
          {formatNumber(s.dailyLimit)} پرسش.
        </p>
        <form onSubmit={ask} className="space-y-3">
          <Textarea label="پرسش شما" rows={3} maxLength={1000} value={question} onChange={(e) => setQuestion(e.target.value)} />
          <ErrorText>{error}</ErrorText>
          <Button disabled={busy || question.trim().length < 5}>{busy ? "در حال یافتن پاسخ…" : "بپرس"}</Button>
        </form>
      </Card>
      {answers.map((a) => (
        <Card key={a.id} className="space-y-3">
          <p className="text-sm text-muted">{a.question}</p>
          <p className="whitespace-pre-line leading-8">{a.answer}</p>
          {a.sources.length > 0 && (
            <ol className="space-y-1 text-sm">
              {a.sources.map((src) => (
                <li key={src.n}>
                  [{formatNumber(src.n)}]{" "}
                  <Link href={`/clinical/${src.articleId}`} className="text-brand">
                    {src.title}
                    {src.heading ? ` — ${src.heading}` : ""}
                  </Link>
                </li>
              ))}
            </ol>
          )}
          <p className="text-xs text-muted">{a.disclaimer}</p>
          {!a.rated ? (
            <div className="flex gap-2">
              <SecondaryButton onClick={() => rate(a.id, true)}>مفید بود</SecondaryButton>
              <SecondaryButton onClick={() => rate(a.id, false)}>مفید نبود</SecondaryButton>
            </div>
          ) : (
            <p className="text-xs text-success">ممنون از بازخورد شما</p>
          )}
        </Card>
      ))}
    </div>
  );
}
