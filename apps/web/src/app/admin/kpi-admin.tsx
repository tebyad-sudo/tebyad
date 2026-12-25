"use client";

import { useState } from "react";
import { formatNumber, formatTomanFromRial } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Card, ErrorCard, Input, Loading } from "@/components/ui";

interface Kpi { key: string; label: string; value: number | null; unit?: "rial" | "percent" | "hours" | "count" }
type SectionKey = "finance" | "marketing" | "product" | "support" | "tech" | "ops";
type Sections = Partial<Record<SectionKey, Kpi[]>>;
interface Breakdown { key: string; label: string; columns: string[]; rows: (string | number | null)[][] }

const TITLES: Record<string, string> = { finance: "مالی و درآمدی", marketing: "بازاریابی و تبلیغات", product: "محصول و محتوا", support: "پشتیبانی", tech: "فنی و پایداری", ops: "عملیات ادمین و امنیت" };
const RANGES = [
  { days: 1, label: "امروز" },
  { days: 30, label: "۳۰ روز" },
  { days: 365, label: "یک سال" },
];

function show(k: Kpi): string {
  if (k.value === null) return "—";
  if (k.unit === "rial") return formatTomanFromRial(String(Math.round(k.value)));
  if (k.unit === "percent") return `${formatNumber(k.value)}٪`;
  if (k.unit === "hours") return `${formatNumber(k.value)} ساعت`;
  return formatNumber(k.value);
}

/** Management dashboard (reference spec §8.2): sections follow the admin's roles; real .xlsx export (CSV kept). */
export function KpiAdmin() {
  const [days, setDays] = useState(30);
  const [custom, setCustom] = useState<{ from: string; to: string }>({ from: "", to: "" });
  const query = custom.from && custom.to ? `from=${custom.from}&to=${custom.to}` : `days=${days}`;
  const d = useApi<{ sections: Sections; breakdowns?: Partial<Record<SectionKey, Breakdown[]>> }>(`/admin/kpis?${query}`);
  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-end gap-3">
        {RANGES.map((r) => (
          <button
            key={r.days}
            onClick={() => {
              setCustom({ from: "", to: "" });
              setDays(r.days);
            }}
            className={`rounded-xl border px-3 py-1.5 text-sm ${!custom.from && days === r.days ? "border-brand bg-brand text-brand-contrast" : "border-border"}`}
          >
            {r.label}
          </button>
        ))}
        <Input label="از تاریخ" type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
        <Input label="تا تاریخ" type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
        <a className="ms-auto text-sm text-brand" href={`/api/admin/kpis/export.xlsx?${query}`}>
          خروجی اکسل
        </a>
        <a className="text-sm text-muted" href={`/api/admin/kpis/export.csv?${query}`}>
          CSV
        </a>
      </Card>
      {d.error && <ErrorCard error={d.error} />}
      {!d.data && !d.error && <Loading />}
      {d.data &&
        Object.entries(d.data.sections).map(([s, list]) => (
          <Card key={s} className="space-y-3">
            <h2 className="font-bold">{TITLES[s] ?? s}</h2>
            <dl className="grid gap-3 sm:grid-cols-3">
              {list!.map((k) => (
                <div key={k.key} className="rounded-xl border border-border p-3">
                  <dt className="text-xs text-muted">{k.label}</dt>
                  <dd className="mt-1 text-lg font-bold tabular-nums">{show(k)}</dd>
                </div>
              ))}
            </dl>
            {(d.data!.breakdowns?.[s as SectionKey] ?? [])
              .filter((b) => b.rows.length > 0)
              .map((b) => (
                <details key={b.key} className="rounded-xl border border-border p-3">
                  <summary className="cursor-pointer text-sm font-bold">{b.label}</summary>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          {b.columns.map((c) => (
                            <th key={c} className="p-1 text-start text-muted">
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {b.rows.map((r, i) => (
                          <tr key={i} className="border-t border-border">
                            {r.map((v, j) => (
                              <td key={j} className="p-1 tabular-nums">
                                {typeof v === "number" ? formatNumber(v) : (v ?? "—")}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              ))}
          </Card>
        ))}
    </div>
  );
}
