"use client";

import { useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api";
import { toEnglishDigits } from "@tebyad/shared";
import { formatDateTime, formatNumber, formatTomanFromRial } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, Input } from "@/components/ui";
import { DiscountAdmin } from "./discount-admin";

interface PlanRow { id: string; code: string; title: string; durationDays: number; isActive: boolean; sortOrder: number; priceRial: string | null }
interface PaymentRow { id: string; mobile: string; purpose: string; status: string; amountRial: string; discountRial: string; createdAt: string }
interface Reconcile { ok: boolean; ledgerTotalRial: string; paidWithoutLedger: string[]; negativeWallets: string[]; overusedDiscounts: string[] }

const PAY_STATUS: Record<string, string> = { paid: "موفق", pending: "در انتظار", failed: "ناموفق", cancelled: "منقضی" };

const PURPOSE: Record<string, string> = { subscription: "اشتراک", product: "محصول", course: "محصول", wallet_topup: "شارژ کیف پول" };

/** Toman typed by the admin → Rial string for the API. Anything but a positive number is refused, so a typo is never a free plan. */
function tomanToRial(t: string): string {
  const digits = toEnglishDigits(t).replace(/[\s,،٬]/g, "");
  if (!/^\d+$/.test(digits) || BigInt(digits) === 0n) throw new ApiError(400, "PRICE_INVALID", "قیمت را فقط با عدد و بیشتر از صفر وارد کنید");
  return (BigInt(digits) * 10n).toString();
}

export function FinanceAdmin() {
  const plans = useApi<PlanRow[]>("/admin/plans");
  const payments = useApi<PaymentRow[]>("/admin/payments?pageSize=20");
  const [msg, setMsg] = useState<string | null>(null);
  const [plan, setPlan] = useState({ code: "", title: "", durationDays: "30", price: "" });
  const [rec, setRec] = useState<Reconcile | null>(null);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setMsg(ok);
    } catch (e) {
      setMsg(toApiError(e).message);
    }
  };

  function createPlan(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      await api("/admin/plans", { method: "POST", json: { code: plan.code, title: plan.title, durationDays: Number(plan.durationDays), priceRial: tomanToRial(plan.price) } });
      plans.reload();
    }, "پلن ساخته شد.");
  }

  function changePrice(p: PlanRow) {
    const v = window.prompt(`قیمت جدید «${p.title}» به تومان`);
    if (!v) return;
    void run(async () => {
      await api(`/admin/plans/${p.id}/prices`, { method: "POST", json: { priceRial: tomanToRial(v) } });
      plans.reload();
    }, "قیمت تغییر کرد (قیمت قبلی در تاریخچه می‌ماند).");
  }

  /** An inactive plan is not shown or sold; people who bought it keep their access. */
  function toggle(p: PlanRow) {
    void run(async () => {
      await api(`/admin/plans/${p.id}`, { method: "PUT", json: { title: p.title, durationDays: p.durationDays, sortOrder: p.sortOrder, isActive: !p.isActive } });
      plans.reload();
    }, p.isActive ? "پلن غیرفعال شد و دیگر فروخته نمی‌شود." : "پلن فعال شد.");
  }

  return (
    <div className="space-y-4">
      {msg && <p className="text-sm text-brand">{msg}</p>}
      <Card className="space-y-3">
        <h2 className="font-bold">پلن‌های اشتراک</h2>
        <ul className="space-y-1 text-sm">
          {plans.data?.map((p) => (
            <li key={p.id} className="flex items-center gap-2">
              {p.title} · {formatNumber(p.durationDays)} روز · {p.priceRial ? formatTomanFromRial(p.priceRial) : "بدون قیمت"}
              {!p.isActive && <span className="rounded bg-muted/15 px-1.5 text-xs text-muted">غیرفعال</span>}
              <button className="ms-auto text-brand" onClick={() => changePrice(p)}>
                تغییر قیمت
              </button>
              <button className={p.isActive ? "text-danger" : "text-brand"} onClick={() => toggle(p)}>
                {p.isActive ? "غیرفعال کردن" : "فعال کردن"}
              </button>
            </li>
          ))}
        </ul>
        <form onSubmit={createPlan} className="grid gap-2 sm:grid-cols-5 sm:items-end">
          <Input label="کد" dir="ltr" value={plan.code} onChange={(e) => setPlan({ ...plan, code: e.target.value })} required />
          <Input label="عنوان" value={plan.title} onChange={(e) => setPlan({ ...plan, title: e.target.value })} required />
          <Input label="روز" type="number" value={plan.durationDays} onChange={(e) => setPlan({ ...plan, durationDays: e.target.value })} required />
          <Input label="قیمت (تومان)" inputMode="numeric" value={plan.price} onChange={(e) => setPlan({ ...plan, price: e.target.value })} required />
          <Button type="submit">افزودن</Button>
        </form>
      </Card>

      <DiscountAdmin />

      <Card className="space-y-2">
        <h2 className="font-bold">تطبیق مالی</h2>
        <Button onClick={() => void run(async () => setRec(await api<Reconcile>("/admin/finance/reconcile", { method: "POST" })), "تطبیق انجام شد.")}>اجرای تطبیق</Button>
        {rec && (
          <p className={`text-sm ${rec.ok ? "text-brand" : "text-danger"}`}>
            {rec.ok
              ? "همه حساب‌ها تراز است."
              : `مشکل: پرداخت بدون سند ${formatNumber(rec.paidWithoutLedger.length)}، کیف پول منفی ${formatNumber(rec.negativeWallets.length)}، تخفیف بیش از سقف ${formatNumber(rec.overusedDiscounts.length)}`}
          </p>
        )}
      </Card>

      <Card>
        <h2 className="mb-2 font-bold">آخرین پرداخت‌ها</h2>
        <table className="w-full text-sm">
          <tbody>
            {payments.data?.map((p) => (
              <tr key={p.id} className="border-t border-border">
                <td className="py-1.5" dir="ltr">{p.mobile}</td>
                <td>{PURPOSE[p.purpose] ?? p.purpose}</td>
                <td>{formatTomanFromRial((BigInt(p.amountRial) - BigInt(p.discountRial)).toString())}</td>
                <td>{PAY_STATUS[p.status] ?? p.status}</td>
                <td className="text-xs text-muted">{formatDateTime(p.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
