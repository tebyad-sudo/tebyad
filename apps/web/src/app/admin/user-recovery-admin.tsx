"use client";

import { toEnglishDigits } from "@tebyad/shared";
import { useState } from "react";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { toApiError } from "@/lib/use-api";
import { Button, Card, ErrorText, Input, SecondaryButton } from "@/components/ui";

interface Found { id: string; code: string; mobile: string; firstName: string | null; lastName: string | null; status: string; createdAt: string }

/**
 * Account recovery with the unique code (reference spec PAY-01): a user who lost the old
 * number gives the code from their profile; support moves the account to the new number.
 */
export function UserRecoveryAdmin() {
  const [code, setCode] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [mobile, setMobile] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function find() {
    setMsg(null);
    setFound(null);
    try {
      setFound(await api<Found>(`/admin/users/by-code/${encodeURIComponent(toEnglishDigits(code.trim()))}`));
    } catch (e) {
      setMsg({ ok: false, text: toApiError(e).message });
    }
  }

  async function move() {
    if (!found) return;
    try {
      await api(`/admin/users/${found.id}/mobile`, { method: "POST", json: { mobile: toEnglishDigits(mobile.trim()) } });
      setMsg({ ok: true, text: "حساب به شماره جدید منتقل شد. کاربر با شماره جدید وارد شود." });
      setFound({ ...found, mobile: toEnglishDigits(mobile.trim()) });
      setMobile("");
    } catch (e) {
      setMsg({ ok: false, text: toApiError(e).message });
    }
  }

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">بازیابی حساب با کد یکتا</h2>
      <p className="text-sm text-muted">کد یکتا در صفحه پروفایل کاربر نوشته شده است (مثل TB-1A2B-3C4D-5E6F).</p>
      <div className="flex flex-wrap items-end gap-2">
        <Input label="کد یکتا" value={code} onChange={(e) => setCode(e.target.value)} dir="ltr" />
        <SecondaryButton onClick={() => void find()} disabled={code.trim().length < 12}>
          جستجو
        </SecondaryButton>
      </div>
      {found && (
        <div className="space-y-2 rounded-xl border border-border p-3 text-sm">
          <p>
            {[found.firstName, found.lastName].filter(Boolean).join(" ") || "بدون نام"} · <span dir="ltr">{found.mobile}</span> · عضو از {formatDateTime(found.createdAt)}
            {found.status !== "active" && " · غیرفعال"}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <Input label="شماره جدید" value={mobile} onChange={(e) => setMobile(e.target.value)} dir="ltr" inputMode="tel" />
            <Button onClick={() => void move()} disabled={mobile.trim().length < 10}>
              انتقال حساب
            </Button>
          </div>
        </div>
      )}
      {msg && (msg.ok ? <p className="text-sm text-success">{msg.text}</p> : <ErrorText>{msg.text}</ErrorText>)}
    </Card>
  );
}
