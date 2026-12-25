"use client";

import { toEnglishDigits } from "@tebyad/shared";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { formatNumber, formatTomanFromRial } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorCard, ErrorText, Input, Loading, Select } from "@/components/ui";

type Tier = "super_loyal" | "loyal" | "normal" | "disloyal";
const TIERS: { key: Tier; label: string; rule: string }[] = [
  { key: "super_loyal", label: "فوق وفادار", rule: "دست‌کم یک سال اشتراک پولی و فعال در هر ۱۲ ماه اخیر" },
  { key: "loyal", label: "وفادار", rule: "دو دوره خریده، یا ۶ ماه اشتراک و یک دوره" },
  { key: "normal", label: "عادی", rule: "یک دوره یا یک ماه اشتراک" },
  { key: "disloyal", label: "بی‌وفا", rule: "هیچ پرداختی نداشته" },
];

interface Row { userId: string; mobile: string; name: string; tier: Tier; paidSubscriptionDays: number; paidProducts: number; activeMonths12: number }

/**
 * Loyalty tiers (reference spec §8.1, DEC-079): panel only, never shown to users.
 * Marketing manager and super admin; every export with mobiles is recorded in the audit log.
 */
export function LoyaltyAdmin() {
  const sum = useApi<Record<Tier, number>>("/admin/loyalty/summary");
  const [tier, setTier] = useState<Tier>("super_loyal");
  const [page, setPage] = useState(1);
  const list = useApi<{ items: Row[] }>(`/admin/loyalty/users?tier=${tier}&page=${page}&pageSize=50`);
  if (sum.error) return <ErrorCard error={sum.error} />;
  return (
    <Card className="space-y-4">
      <h2 className="font-bold">سطح وفاداری مشتری‌ها</h2>
      {!sum.data ? (
        <Loading />
      ) : (
        <div className="grid gap-3 sm:grid-cols-4">
          {TIERS.map((t) => (
            <button
              key={t.key}
              onClick={() => {
                setTier(t.key);
                setPage(1);
              }}
              className={`rounded-xl border p-3 text-start ${tier === t.key ? "border-brand" : "border-border"}`}
            >
              <div className="text-sm text-muted">{t.label}</div>
              <div className="text-xl font-bold">{formatNumber(sum.data![t.key])}</div>
              <div className="text-xs text-muted">{t.rule}</div>
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-3 text-sm">
        <a className="text-brand" href={`/api/admin/loyalty/export.xlsx?tier=${tier}`}>
          خروجی اکسل این سطح با شماره موبایل (برای پیامک)
        </a>
        <a className="text-muted" href="/api/admin/loyalty/export.xlsx">
          خروجی همه
        </a>
      </div>
      {list.error && <ErrorCard error={list.error} />}
      {list.data && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-muted">
                <th className="p-2 text-start">موبایل</th>
                <th className="p-2 text-start">نام</th>
                <th className="p-2 text-start">روز اشتراک پولی</th>
                <th className="p-2 text-start">محصول خریده</th>
                <th className="p-2 text-start">ماه فعال (۱۲ ماه)</th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((r) => (
                <tr key={r.userId} className="border-t border-border">
                  <td className="p-2" dir="ltr">{r.mobile}</td>
                  <td className="p-2">{r.name || "—"}</td>
                  <td className="p-2">{formatNumber(r.paidSubscriptionDays)}</td>
                  <td className="p-2">{formatNumber(r.paidProducts)}</td>
                  <td className="p-2">{formatNumber(r.activeMonths12)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 flex gap-2">
            <Button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>
              قبلی
            </Button>
            <Button type="button" disabled={list.data.items.length < 50} onClick={() => setPage(page + 1)}>
              بعدی
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

const KINDS = [
  { key: "ad_spend", label: "هزینه تبلیغات" },
  { key: "ads_income", label: "درآمد تبلیغات (از اسپانسرها)" },
  { key: "b2b_income", label: "درآمد سازمانی (B2B)" },
  { key: "other_income", label: "سایر درآمد" },
  { key: "other_expense", label: "سایر هزینه" },
];
interface Entry { id: string; kind: string; amountRial: string; occurredOn: string; campaign: string | null; note: string | null }

/** Money outside the app (reference spec §8.2): ad spend feeds CAC and ROAS on the dashboard. */
export function ManualEntriesAdmin() {
  const list = useApi<Entry[]>("/admin/finance/manual-entries");
  const [f, setF] = useState({ kind: "ad_spend", toman: "", occurredOn: new Date().toISOString().slice(0, 10), campaign: "", note: "" });
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const rial = (BigInt(toEnglishDigits(f.toman).replace(/[^\d]/g, "") || "0") * 10n).toString();
      await api("/admin/finance/manual-entries", { method: "POST", json: { kind: f.kind, amountRial: rial, occurredOn: f.occurredOn, campaign: f.campaign || undefined, note: f.note || undefined } });
      setF({ ...f, toman: "", campaign: "", note: "" });
      list.reload();
    } catch (err) {
      setError(toApiError(err).message);
    }
  }
  async function remove(id: string) {
    try {
      await api(`/admin/finance/manual-entries/${id}`, { method: "DELETE" });
      list.reload();
    } catch (err) {
      setError(toApiError(err).message);
    }
  }
  return (
    <Card className="space-y-4">
      <h2 className="font-bold">ثبت دستی هزینه و درآمد خارج از اپ</h2>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-3">
        <Select label="نوع" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
          {KINDS.map((k) => (
            <option key={k.key} value={k.key}>
              {k.label}
            </option>
          ))}
        </Select>
        <Input label="مبلغ (تومان)" inputMode="numeric" value={f.toman} onChange={(e) => setF({ ...f, toman: e.target.value })} required />
        <Input label="تاریخ" type="date" value={f.occurredOn} onChange={(e) => setF({ ...f, occurredOn: e.target.value })} required />
        <Input label="کمپین (اختیاری)" value={f.campaign} onChange={(e) => setF({ ...f, campaign: e.target.value })} />
        <Input label="توضیح (اختیاری)" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        <div className="flex items-end">
          <Button type="submit">ثبت</Button>
        </div>
      </form>
      {error && <ErrorText>{error}</ErrorText>}
      {list.data && list.data.length > 0 && (
        <ul className="divide-y divide-border text-sm">
          {list.data.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
              <span>{r.occurredOn}</span>
              <span>{KINDS.find((k) => k.key === r.kind)?.label ?? r.kind}</span>
              <span className="font-bold">{formatTomanFromRial(r.amountRial)}</span>
              {r.campaign && <span className="text-muted">{r.campaign}</span>}
              <button className="ms-auto text-danger" onClick={() => void remove(r.id)}>
                حذف
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
