"use client";

import { useState } from "react";
import { api, type Plan } from "@/lib/api";
import { formatNumber, formatTomanFromRial } from "@/lib/format";
import { newIdempotencyKey, toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorCard, ErrorText, Input, Loading } from "@/components/ui";

interface CheckoutResult { paymentId: string; status: string; redirectUrl: string | null; payableRial: string }

/** Plans defined by admin (DEC-055); pay by gateway or wallet (DEC-052), optional discount code. */
export function PlansList() {
  const plans = useApi<Plan[]>("/plans");
  const wallet = useApi<{ balanceRial: string }>("/me/wallet");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function buy(planId: string, useWallet: boolean) {
    setBusy(planId);
    setError(null);
    try {
      const res = await api<CheckoutResult>("/payments/checkout", {
        method: "POST",
        headers: { "Idempotency-Key": newIdempotencyKey() },
        json: { purpose: "subscription", planId, useWallet, discountCode: code.trim() || undefined },
      });
      window.location.assign(res.redirectUrl ?? `/payments/result?id=${res.paymentId}`);
    } catch (e) {
      const err = toApiError(e);
      setError(err.status === 401 ? "برای خرید ابتدا وارد حساب شوید" : err.message);
      setBusy(null);
    }
  }

  if (plans.error) return <ErrorCard error={plans.error} />;
  if (!plans.data) return <Loading />;
  const balance = wallet.data ? BigInt(wallet.data.balanceRial) : null;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">اشتراک</h1>
      {balance !== null && <p className="text-sm text-muted">موجودی کیف پول: {formatTomanFromRial(balance.toString())}</p>}
      <div className="max-w-xs">
        <Input label="کد تخفیف (اختیاری)" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} />
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="grid gap-3 sm:grid-cols-3">
        {plans.data.map((p) => (
          <Card key={p.id} className="space-y-2 text-center">
            <h2 className="font-bold">{p.title}</h2>
            <p className="text-sm text-muted">{formatNumber(p.durationDays)} روز</p>
            <p className="text-lg">{formatTomanFromRial(p.priceRial)}</p>
            <Button className="w-full" disabled={busy !== null} onClick={() => void buy(p.id, false)}>
              پرداخت آنلاین
            </Button>
            {balance !== null && balance >= BigInt(p.priceRial) && (
              <button className="text-sm text-brand disabled:opacity-50" disabled={busy !== null} onClick={() => void buy(p.id, true)}>
                پرداخت از کیف پول
              </button>
            )}
          </Card>
        ))}
      </div>
      <p className="text-xs text-muted">اگر اشتراک فعال دارید، اشتراک جدید از پایان اشتراک فعلی شروع می‌شود. طبق قوانین سایت، وجه پرداختی بازگردانده نمی‌شود.</p>
    </div>
  );
}
