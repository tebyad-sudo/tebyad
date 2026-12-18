"use client";

import { useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { toEnglishDigits } from "@tebyad/shared";
import { formatDateTime, formatNumber, formatTomanFromRial } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, Input } from "@/components/ui";

interface PlanRow { id: string; code: string; title: string; durationDays: number; isActive: boolean; priceRial: string | null }
interface Discount { id: string; code: string; percentOff: number | null; amountOffRial: string | null; maxUses: number | null; used: number; isActive: boolean }
interface PaymentRow { id: string; mobile: string; purpose: string; status: string; amountRial: string; discountRial: string; createdAt: string }
interface Reconcile { ok: boolean; ledgerTotalRial: string; paidWithoutLedger: string[]; negativeWallets: string[]; overusedDiscounts: string[] }

const PAY_STATUS: Record<string, string> = { paid: "موفق", pending: "در انتظار", failed: "ناموفق", cancelled: "منقضی" };

/** Toman typed by the admin → Rial string for the API. */
const tomanToRial = (t: string) => (BigInt(toEnglishDigits(t).replace(/[^\d]/g, "") || "0") * 10n).toString();

export function FinanceAdmin() {
  const plans = useApi<PlanRow[]>("/admin/plans");
  const discounts = useApi<Discount[]>("/admin/discount-codes");
  const payments = useApi<PaymentRow[]>("/admin/payments?pageSize=20");
  const [msg, setMsg] = useState<string | null>(null);
  const [plan, setPlan] = useState({ code: "", title: "", durationDays: "30", price: "" });
  const [disc, setDisc] = useState({ code: "", percent: "", maxUses: "" });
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

  function createDiscount(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      await api("/admin/discount-codes", {
        method: "POST",
        json: { code: disc.code, percentOff: Number(disc.percent), maxUses: disc.maxUses ? Number(disc.maxUses) : null },
      });
      discounts.reload();
    }, "کد تخفیف ساخته شد.");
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
              <button className="ms-auto text-brand" onClick={() => changePrice(p)}>
                تغییر قیمت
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

      <Card className="space-y-3">
        <h2 className="font-bold">کدهای تخفیف</h2>
        <ul className="space-y-1 text-sm">
          {discounts.data?.map((d) => (
            <li key={d.id} dir="auto">
              <span dir="ltr">{d.code}</span> · {d.percentOff ? `${formatNumber(d.percentOff)}٪` : formatTomanFromRial(d.amountOffRial ?? "0")} · استفاده {formatNumber(d.used)}
              {d.maxUses ? ` از ${formatNumber(d.maxUses)}` : ""}
            </li>
          ))}
        </ul>
        <form onSubmit={createDiscount} className="grid gap-2 sm:grid-cols-4 sm:items-end">
          <Input label="کد" dir="ltr" value={disc.code} onChange={(e) => setDisc({ ...disc, code: e.target.value })} required />
          <Input label="درصد" type="number" min={1} max={100} value={disc.percent} onChange={(e) => setDisc({ ...disc, percent: e.target.value })} required />
          <Input label="حداکثر استفاده" type="number" min={1} value={disc.maxUses} onChange={(e) => setDisc({ ...disc, maxUses: e.target.value })} />
          <Button type="submit">ساخت</Button>
        </form>
      </Card>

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
                <td>{p.purpose === "wallet_topup" ? "شارژ" : "اشتراک"}</td>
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
