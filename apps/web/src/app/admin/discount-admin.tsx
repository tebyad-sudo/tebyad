"use client";

import { toEnglishDigits } from "@tebyad/shared";
import { type FormEvent, useState } from "react";
import { api } from "@/lib/api";
import { formatDateTime, formatNumber, formatTomanFromRial } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorText, Input, Select, SecondaryButton } from "@/components/ui";

interface Discount {
  id: string;
  code: string;
  percentOff: number | null;
  amountOffRial: string | null;
  maxUses: number | null;
  maxUsesPerUser: number;
  validFrom: string | null;
  validTo: string | null;
  isActive: boolean;
  scope: "all" | "subscription" | "product";
  productId: string | null;
  used: number;
}
interface ProductOption {
  id: string;
  title: string;
  kind: string;
  accessMode: string;
}

const SCOPES = { all: "همه خریدها", subscription: "فقط اشتراک", product: "فقط یک محصول" } as const;
const digits = (v: string) => toEnglishDigits(v).replace(/[^\d]/g, "");
const toLocal = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const empty = { code: "", type: "percent", value: "", maxUses: "", perUser: "1", from: "", to: "", scope: "all", productId: "", active: true };
type Form = typeof empty;

function toForm(d: Discount): Form {
  return {
    code: d.code,
    type: d.percentOff !== null ? "percent" : "amount",
    value: d.percentOff !== null ? String(d.percentOff) : (BigInt(d.amountOffRial ?? "0") / 10n).toString(),
    maxUses: d.maxUses ? String(d.maxUses) : "",
    perUser: String(d.maxUsesPerUser),
    from: toLocal(d.validFrom),
    to: toLocal(d.validTo),
    scope: d.scope,
    productId: d.productId ?? "",
    active: d.isActive,
  };
}

function toBody(f: Form) {
  return {
    code: f.code.trim(),
    percentOff: f.type === "percent" ? Number(digits(f.value)) : null,
    amountOffRial: f.type === "amount" ? (BigInt(digits(f.value) || "0") * 10n).toString() : null,
    maxUses: digits(f.maxUses) ? Number(digits(f.maxUses)) : null,
    maxUsesPerUser: Number(digits(f.perUser) || "1"),
    validFrom: f.from ? new Date(f.from).toISOString() : null,
    validTo: f.to ? new Date(f.to).toISOString() : null,
    isActive: f.active,
    scope: f.scope,
    productId: f.scope === "product" ? f.productId || null : null,
  };
}

function status(d: Discount) {
  const now = Date.now();
  if (!d.isActive) return "غیرفعال";
  if (d.validFrom && new Date(d.validFrom).getTime() > now) return "هنوز شروع نشده";
  if (d.validTo && new Date(d.validTo).getTime() <= now) return "منقضی";
  if (d.maxUses !== null && d.used >= d.maxUses) return "ظرفیت تمام";
  return "فعال";
}

/**
 * Discount codes (DEC-068): percent or fixed amount, time window, total and
 * per-user limits, scope (all, subscription, one product), on/off. Codes
 * carried over from the old system start switched off.
 */
export function DiscountAdmin() {
  const list = useApi<Discount[]>("/admin/discount-codes");
  const products = useApi<ProductOption[]>("/admin/catalog/products");
  const [editing, setEditing] = useState<string | null>(null);
  const [f, setF] = useState<Form>(empty);
  const [error, setError] = useState("");
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF({ ...f, [k]: v });
  const sellable = (products.data ?? []).filter((p) => p.accessMode === "purchase" || p.accessMode === "subscription_or_purchase");
  const titleOf = (id: string | null) => products.data?.find((p) => p.id === id)?.title ?? "محصول";

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api(editing ? `/admin/discount-codes/${editing}` : "/admin/discount-codes", { method: editing ? "PUT" : "POST", json: toBody(f) });
      setF(empty);
      setEditing(null);
      list.reload();
    } catch (err) {
      setError(toApiError(err).message);
    }
  }

  async function toggle(d: Discount) {
    setError("");
    try {
      await api(`/admin/discount-codes/${d.id}`, { method: "PUT", json: toBody({ ...toForm(d), active: !d.isActive }) });
      list.reload();
    } catch (err) {
      setError(toApiError(err).message);
    }
  }

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">کدهای تخفیف</h2>
      <ul className="divide-y divide-border text-sm">
        {list.data?.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
            <span dir="ltr" className="font-mono">
              {d.code}
            </span>
            <span>
              {d.percentOff ? `${formatNumber(d.percentOff)}٪` : formatTomanFromRial(d.amountOffRial ?? "0")} · {d.scope === "product" ? titleOf(d.productId) : SCOPES[d.scope]} · استفاده {formatNumber(d.used)}
              {d.maxUses ? ` از ${formatNumber(d.maxUses)}` : ""}
              {d.validTo && ` · تا ${formatDateTime(d.validTo)}`}
            </span>
            <span className="rounded-lg border border-border px-2 text-xs">{status(d)}</span>
            <span className="ms-auto flex gap-3">
              <button className="text-brand" onClick={() => void toggle(d)}>
                {d.isActive ? "غیرفعال کن" : "فعال کن"}
              </button>
              <button
                className="text-brand"
                onClick={() => {
                  setEditing(d.id);
                  setF(toForm(d));
                }}
              >
                ویرایش
              </button>
            </span>
          </li>
        ))}
      </ul>
      <form onSubmit={save} className="grid gap-2 sm:grid-cols-4 sm:items-end">
        <Input label="کد" dir="ltr" value={f.code} onChange={(e) => set("code", e.target.value)} required />
        <Select label="نوع" value={f.type} onChange={(e) => set("type", e.target.value)}>
          <option value="percent">درصدی</option>
          <option value="amount">مبلغ ثابت (تومان)</option>
        </Select>
        <Input label={f.type === "percent" ? "درصد" : "مبلغ (تومان)"} inputMode="numeric" value={f.value} onChange={(e) => set("value", e.target.value)} required />
        <Input label="حداکثر کل استفاده (خالی = نامحدود)" inputMode="numeric" value={f.maxUses} onChange={(e) => set("maxUses", e.target.value)} />
        <Input label="حداکثر برای هر کاربر" inputMode="numeric" value={f.perUser} onChange={(e) => set("perUser", e.target.value)} />
        <Input label="شروع اعتبار" type="datetime-local" value={f.from} onChange={(e) => set("from", e.target.value)} />
        <Input label="پایان اعتبار" type="datetime-local" value={f.to} onChange={(e) => set("to", e.target.value)} />
        <Select label="برای" value={f.scope} onChange={(e) => set("scope", e.target.value)}>
          {Object.entries(SCOPES).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        {f.scope === "product" && (
          <Select label="محصول" value={f.productId} onChange={(e) => set("productId", e.target.value)} required>
            <option value="">انتخاب کنید</option>
            {sellable.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </Select>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={f.active} onChange={(e) => set("active", e.target.checked)} />
          فعال
        </label>
        <div className="flex gap-2">
          <Button type="submit">{editing ? "ذخیره" : "ساخت"}</Button>
          {editing && (
            <SecondaryButton
              type="button"
              onClick={() => {
                setEditing(null);
                setF(empty);
              }}
            >
              انصراف
            </SecondaryButton>
          )}
        </div>
      </form>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
