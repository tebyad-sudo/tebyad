"use client";

import { useEffect, useState } from "react";
import { api, type Plan } from "@/lib/api";
import { formatNumber, formatTomanFromRial } from "@/lib/format";
import { Card } from "@/components/ui";

/** Plans defined by admin (DEC-055). Payment flow is a follow-up task. */
export function PlansList() {
  const [plans, setPlans] = useState<Plan[] | null>(null);

  useEffect(() => {
    api<Plan[]>("/plans").then(setPlans, () => setPlans([]));
  }, []);

  if (!plans) return <p className="text-muted">در حال بارگذاری…</p>;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">اشتراک</h1>
      <div className="grid gap-3 sm:grid-cols-3">
        {plans.map((p) => (
          <Card key={p.id} className="space-y-2 text-center">
            <h2 className="font-bold">{p.title}</h2>
            <p className="text-sm text-muted">{formatNumber(p.durationDays)} روز</p>
            <p className="text-lg">{formatTomanFromRial(p.priceRial)}</p>
            <p className="text-xs text-muted">پرداخت آنلاین به‌زودی</p>
          </Card>
        ))}
      </div>
    </div>
  );
}
