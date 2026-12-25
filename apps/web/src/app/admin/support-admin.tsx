"use client";

import Link from "next/link";
import { useState } from "react";
import { formatDateTime } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Card, Loading, Select } from "@/components/ui";

interface Ticket { id: string; subject: string; status: string; mobile: string; updatedAt: string }

export function SupportAdmin() {
  const [status, setStatus] = useState("waiting_staff");
  const tickets = useApi<Ticket[]>(`/admin/support/tickets?status=${status}`);
  return (
    <Card className="space-y-3">
      <div className="max-w-xs">
        <Select label="وضعیت" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="waiting_staff">در انتظار پاسخ</option>
          <option value="waiting_user">پاسخ داده شده</option>
          <option value="closed">بسته</option>
        </Select>
      </div>
      {!tickets.data ? (
        <Loading />
      ) : (
        <ul className="divide-y divide-border">
          {tickets.data.map((t) => (
            <li key={t.id}>
              <Link href={`/admin/tickets/${t.id}`} className="flex gap-3 py-2 text-sm hover:text-brand">
                <span>{t.subject}</span>
                <span className="text-muted" dir="ltr">{t.mobile}</span>
                <span className="ms-auto text-xs text-muted">{formatDateTime(t.updatedAt)}</span>
              </Link>
            </li>
          ))}
          {tickets.data.length === 0 && <li className="py-2 text-sm text-muted">تیکتی نیست.</li>}
        </ul>
      )}
    </Card>
  );
}
