"use client";

import { toEnglishDigits } from "@tebyad/shared";
import { useState } from "react";
import { api } from "@/lib/api";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorCard, ErrorText, Input, Loading } from "@/components/ui";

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
  if (s.error) return <ErrorCard error={s.error} />;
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
        json: {
          trialDays: Number(toEnglishDigits(v.trialDays || "0")),
          legacyUsersGetTrial: legacyTrial ?? s.data!.legacyUsersGetTrial,
          profileGiftRial: toRial(v.gift || "0"),
          walletTopupMinRial: toRial(v.min || "0"),
          walletTopupMaxRial: v.max?.trim() ? toRial(v.max) : null,
        },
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

interface FunnelSettings {
  renewalReminderDays: number;
  renewalDiscountDaysBefore: number;
  renewalDiscountPercent: number;
  winbackDaysAfter: number;
  winbackDiscountPercent: number;
  renewalCodeValidDays: number;
  expiryGraceHours: number;
  examsFreeToTake: boolean;
  examExplanationRequiresSubscription: boolean;
  supportNewTicketSms: boolean;
  assistantDailyLimitFree: number;
  assistantDailyLimitSubscriber: number;
  examPassPercent: number;
}

const FUNNEL_FIELDS: { key: keyof FunnelSettings; label: string }[] = [
  { key: "renewalReminderDays", label: "یادآوری پایان اشتراک (چند روز قبل، ۰ = خاموش)" },
  { key: "renewalDiscountDaysBefore", label: "کد تخفیف تمدید (چند روز قبل از پایان)" },
  { key: "renewalDiscountPercent", label: "درصد تخفیف تمدید (۰ = خاموش)" },
  { key: "winbackDaysAfter", label: "کد بازگشت (چند روز بعد از پایان)" },
  { key: "winbackDiscountPercent", label: "درصد تخفیف بازگشت (۰ = خاموش)" },
  { key: "renewalCodeValidDays", label: "اعتبار کدهای خودکار (روز)" },
  { key: "expiryGraceHours", label: "فرجه بعد از پایان برای کاربر داخل اپ (ساعت، ۰ = خاموش)" },
  { key: "assistantDailyLimitFree", label: "دستیار هوشمند: پرسش روزانه بدون اشتراک (۰ = فقط مشترک‌ها)" },
  { key: "assistantDailyLimitSubscriber", label: "دستیار هوشمند: پرسش روزانه مشترک‌ها" },
  { key: "examPassPercent", label: "حد قبولی پیش‌فرض آزمون (درصد از کل نمره، ۰ = بدون نشان قبولی)" },
];

/** Renewal funnel (PAY-02) and exam paywall (EXAM-01) switches, with the funnel's results. */
export function RenewalSettingsAdmin() {
  const s = useApi<Settings & FunnelSettings>("/admin/settings");
  const stats = useApi<{ days: number; renewal: { issued: number; redeemed: number }; winback: { issued: number; redeemed: number } }>("/admin/renewal-funnel?days=30");
  const [form, setForm] = useState<Partial<Record<keyof FunnelSettings, string | boolean>>>({});
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  if (s.error) return <ErrorCard error={s.error} />;
  if (!s.data) return <Loading />;
  const val = (k: keyof FunnelSettings) => form[k] ?? (typeof s.data![k] === "boolean" ? s.data![k] : String(s.data![k]));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setMsg("");
    const body: Record<string, number | boolean> = {};
    for (const [k, v] of Object.entries(form)) body[k] = typeof v === "boolean" ? v : Number(toEnglishDigits(v || "0"));
    try {
      await api("/admin/settings", { method: "PUT", json: body });
      setMsg("ذخیره شد");
      setForm({});
      s.reload();
    } catch (err) {
      setError(toApiError(err).message);
    }
  };

  return (
    <Card className="space-y-4">
      <h2 className="font-bold">تمدید اشتراک، آزمون رایگان و هشدارها</h2>
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
        {FUNNEL_FIELDS.map((f) => (
          <Input key={f.key} label={f.label} inputMode="numeric" value={val(f.key) as string} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
        ))}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={val("examsFreeToTake") as boolean} onChange={(e) => setForm({ ...form, examsFreeToTake: e.target.checked })} />
          شرکت در آزمون برای همه رایگان باشد
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={val("examExplanationRequiresSubscription") as boolean} onChange={(e) => setForm({ ...form, examExplanationRequiresSubscription: e.target.checked })} />
          پاسخ تشریحی فقط برای مشترکان
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={val("supportNewTicketSms") as boolean} onChange={(e) => setForm({ ...form, supportNewTicketSms: e.target.checked })} />
          پیامک آنی به پشتیبان‌ها برای هر تیکت جدید
        </label>
        <div className="flex items-end">
          <Button type="submit">ذخیره</Button>
        </div>
      </form>
      {msg && <p className="text-sm text-success">{msg}</p>}
      {error && <ErrorText>{error}</ErrorText>}
      {stats.data && (
        <p className="text-sm text-muted">
          ۳۰ روز اخیر: کد تمدید {stats.data.renewal.issued.toLocaleString("fa-IR")} صادر، {stats.data.renewal.redeemed.toLocaleString("fa-IR")} استفاده؛ کد بازگشت{" "}
          {stats.data.winback.issued.toLocaleString("fa-IR")} صادر، {stats.data.winback.redeemed.toLocaleString("fa-IR")} استفاده.
        </p>
      )}
    </Card>
  );
}
