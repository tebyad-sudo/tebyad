"use client";

import { useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorCard, ErrorText, Loading, SecondaryButton, Textarea } from "./ui";

interface Thread { id: string; subject: string; status: string; messages: { id: string; body: string; isStaff: boolean; createdAt: string }[] }

/** One conversation; used by the user (`/support/tickets`) and by staff (`/admin/support/tickets`). */
export function TicketThread({ id, base, staff = false }: { id: string; base: string; staff?: boolean }) {
  const t = useApi<Thread>(`${base}/${id}`);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function send(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api(`${base}/${id}/messages`, { method: "POST", json: { body: text } });
      setText("");
      t.reload();
    } catch (err) {
      setError(toApiError(err).message);
    }
  }

  async function close() {
    try {
      if (staff) await api(`${base}/${id}`, { method: "PUT", json: { status: "closed" } });
      else await api(`${base}/${id}/close`, { method: "POST" });
      t.reload();
    } catch (err) {
      setError(toApiError(err).message);
    }
  }

  if (t.error) return <ErrorCard error={t.error} />;
  if (!t.data) return <Loading />;
  const mine = (isStaff: boolean) => (staff ? isStaff : !isStaff);
  return (
    <div className="space-y-3">
      <h1 className="text-lg font-bold">{t.data.subject}</h1>
      {t.data.messages.map((m) => (
        <Card key={m.id} className={`space-y-1 ${mine(m.isStaff) ? "ms-8" : "me-8 border-brand"}`}>
          <p className="text-xs text-muted">
            {m.isStaff ? "پشتیبانی" : "کاربر"} · {formatDateTime(m.createdAt)}
          </p>
          <p className="whitespace-pre-wrap">{m.body}</p>
        </Card>
      ))}
      {t.data.status !== "closed" || staff ? (
        <form onSubmit={send} className="space-y-2">
          <Textarea label="پاسخ" rows={3} value={text} onChange={(e) => setText(e.target.value)} required minLength={2} />
          <ErrorText>{error}</ErrorText>
          <div className="flex gap-2">
            <Button type="submit">ارسال</Button>
            {t.data.status !== "closed" && <SecondaryButton type="button" onClick={() => void close()}>بستن تیکت</SecondaryButton>}
          </div>
        </form>
      ) : (
        <p className="text-sm text-muted">این تیکت بسته شده است.</p>
      )}
    </div>
  );
}
