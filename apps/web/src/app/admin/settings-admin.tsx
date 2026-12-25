"use client";

import { toEnglishDigits } from "@tebyad/shared";
import { useState } from "react";
import { api } from "@/lib/api";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorText, Input, Loading } from "@/components/ui";

interface Settings {
  trialDays: number;
  legacyUsersGetTrial: boolean;
  profileGiftRial: string;
  walletTopupMinRial: string;
  walletTopupMaxRial: string | null;
}

const toToman = (rial: string | null) => (rial === null ? "" : (BigInt(rial) / 10n).toString());
const toRial = (toman: string) => (BigInt(toEnglishDigits(toman).replace(/[^\d]/g, "") || "0") * 10n).toString();

/** Business values the owner changes without a deploy (DEC-070). Super admin only. */
export function SettingsAdmin() {
  const s = useApi<Settings>("/admin/settings");
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [legacyTrial, setLegacyTrial] = useState<boolean | null>(null);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  if (!s.data) return <Loading />;
  const v = form ?? {
    trialDays: String(s.data.trialDays),
    gift: toToman(s.data.profileGiftRial),
    min: toToman(s.data.walletTopupMinRial),
    max: toToman(s.data.walletTopupMaxRial),
  };
  const set = (k: string, val: string) => setForm({ ...v, [k]: val });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setMsg("");
    try {
      await api("/admin/settings", {
        method: "PUT",
        body: JSON.stringify({
          trialDays: Number(toEnglishDigits(v.trialDays || "0")),
          legacyUsersGetTrial: legacyTrial ?? s.data!.legacyUsersGetTrial,
          profileGiftRial: toRial(v.gift || "0"),
          walletTopupMinRial: toRial(v.min || "0"),
          walletTopupMaxRial: v.max?.trim() ? toRial(v.max) : null,
        }),
      });
      setMsg("ذخیره شد");
      setForm(null);
      s.reload();
    } catch (err) {
      setError(toApiError(err).message);
    }
  };

  return (
    <Card className="space-y-4">
      <h2 className="font-bold">تنظیمات کسب‌وکار</h2>
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
        <Input label="دوره آزمایشی کاربران جدید (روز، ۰ = ندارد)" inputMode="numeric" value={v.trialDays} onChange={(e) => set("trialDays", e.target.value)} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={legacyTrial ?? s.data.legacyUsersGetTrial} onChange={(e) => setLegacyTrial(e.target.checked)} />
          کاربران سامانه قبلی هم دوره آزمایشی بگیرند
        </label>
        <Input label="هدیه تکمیل پروفایل (تومان، ۰ = خاموش)" inputMode="numeric" value={v.gift} onChange={(e) => set("gift", e.target.value)} />
        <Input label="حداقل شارژ کیف پول (تومان)" inputMode="numeric" value={v.min} onChange={(e) => set("min", e.target.value)} />
        <Input label="حداکثر شارژ کیف پول (تومان، خالی = بدون سقف)" inputMode="numeric" value={v.max} onChange={(e) => set("max", e.target.value)} />
        <div className="flex items-end">
          <Button type="submit">ذخیره</Button>
        </div>
      </form>
      {msg && <p className="text-sm text-success">{msg}</p>}
      {error && <ErrorText>{error}</ErrorText>}
    </Card>
  );
}
