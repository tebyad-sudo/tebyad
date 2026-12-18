"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { type OfflineCalculator, offlineCalculators, rememberCalculators } from "@/lib/offline-db";
import { CalculatorForm } from "@/components/calculator-form";
import { Card, ErrorCard, Loading } from "@/components/ui";

/** Published calculators; falls back to the copy saved on the device when offline. */
export function CalculatorsHome() {
  const [list, setList] = useState<OfflineCalculator[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    api<OfflineCalculator[]>("/calculators").then(
      (l) => {
        setList(l);
        void rememberCalculators(l).catch(() => undefined);
      },
      async (e: unknown) => {
        const saved = await offlineCalculators().catch(() => []);
        if (saved.length && (!(e instanceof ApiError) || e.status === 0)) setList(saved);
        else setError(e instanceof ApiError ? e : new ApiError(0, "NETWORK", "ارتباط با سرور برقرار نشد"));
      },
    );
  }, []);

  if (error) return <ErrorCard error={error} />;
  if (!list) return <Loading />;
  const current = list.find((c) => c.slug === selected);
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">ماشین‌حساب‌های پزشکی</h1>
      {list.length === 0 ? (
        <Card>هنوز ماشین‌حسابی منتشر نشده است.</Card>
      ) : (
        <Card>
          <ul className="flex flex-wrap gap-2">
            {list.map((c) => (
              <li key={c.id}>
                <button
                  onClick={() => setSelected(c.slug)}
                  className={`rounded-xl border px-3 py-2 text-sm ${selected === c.slug ? "border-brand bg-brand text-brand-contrast" : "border-border"}`}
                >
                  {c.title}
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {current && <CalculatorForm key={current.slug} title={current.title} definition={current.definition} />}
    </div>
  );
}
