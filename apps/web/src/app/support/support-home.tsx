"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorCard, ErrorText, Input, Loading, Select, Textarea } from "@/components/ui";

interface Ticket { id: string; subject: string; status: string; updatedAt: string }

export const STATUS_LABEL: Record<string, string> = {
  open: "باز",
  waiting_staff: "در انتظار پشتیبانی",
  waiting_user: "پاسخ داده شد",
  closed: "بسته",
};

export function SupportHome() {
  const tickets = useApi<Ticket[]>("/support/tickets");
  const [form, setForm] = useState({ subject: "", category: "other", body: "" });
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("/support/tickets", { method: "POST", json: form });
      setForm({ subject: "", category: "other", body: "" });
      tickets.reload();
    } catch (err) {
      setError(toApiError(err).message);
    }
  }

  if (tickets.error) return <ErrorCard error={tickets.error} />;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">پشتیبانی</h1>
      <Card>
        <form onSubmit={submit} className="space-y-3">
          <h2 className="font-bold">تیکت جدید</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="موضوع" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} required minLength={3} />
            <Select label="دسته" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              <option value="account">حساب کاربری</option>
              <option value="payment">پرداخت</option>
              <option value="content">محتوا</option>
              <option value="technical">مشکل فنی</option>
              <option value="other">سایر</option>
            </Select>
          </div>
          <Textarea label="متن" rows={4} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} required minLength={2} />
          <ErrorText>{error}</ErrorText>
          <Button type="submit">ارسال</Button>
        </form>
      </Card>
      {!tickets.data ? (
        <Loading />
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
          {tickets.data.map((t) => (
            <li key={t.id}>
              <Link href={`/support/${t.id}`} className="flex items-center gap-3 p-3 text-sm hover:bg-background">
                <span className="font-medium">{t.subject}</span>
                <span className="ms-auto text-muted">{STATUS_LABEL[t.status]}</span>
                <span className="text-xs text-muted">{formatDateTime(t.updatedAt)}</span>
              </Link>
            </li>
          ))}
          {tickets.data.length === 0 && <li className="p-3 text-sm text-muted">تیکتی ندارید.</li>}
        </ul>
      )}
    </div>
  );
}
