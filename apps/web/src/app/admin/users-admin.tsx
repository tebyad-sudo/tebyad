"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { formatDateTime, formatTomanFromRial } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorText, Input, Loading, SecondaryButton } from "@/components/ui";

export const ROLE_LABELS: Record<string, string> = {
  super_admin: "مدیر کل",
  tech_admin: "مدیر فنی",
  finance_admin: "مدیر مالی",
  content_admin: "مدیر محتوا",
  ads_admin: "مدیر تبلیغات",
  support_agent: "پشتیبان",
};

interface UserRow { id: string; mobile: string; firstName: string | null; lastName: string | null; status: string; roles: string[] }
interface UserDetail extends UserRow {
  access: { active: boolean; endsAt: string | null };
  walletBalanceRial: string;
  createdAt: string;
  sessions: { id: string; deviceLabel: string | null; lastSeenAt: string }[];
  mfaEnrolled: boolean;
  openTickets: number;
  recentPayments: { id: string; purpose: string; amountRial: string; status: string; createdAt: string }[];
  /** What the person had in the previous system (null = no record). */
  legacy: {
    records: { legacyId: string; matchedAt: string | null; Major?: string; University?: string; StartDate?: string; EndDate?: string }[];
    purchases: {
      itemType: string;
      itemRef: string | null;
      amountRial: string | null;
      purchasedAt: string | null;
      expiresAt: string | null;
      targetEntity: string | null;
      appliedAt: string | null;
      raw: { status?: string; refId?: string };
    }[];
  } | null;
}

const LEGACY_ITEM: Record<string, string> = {
  membership_period: "دوره اشتراک",
  flashcard_deck: "بسته فلش‌کارت",
  tebtube_channel: "طب‌تیوب",
  video_course: "دوره ویدیویی",
  book: "کتاب",
  podcast: "پادکست",
  payment_membership: "پرداخت اشتراک",
  payment_flashcard: "پرداخت فلش‌کارت",
  payment_tebtube: "پرداخت طب‌تیوب",
  payment_video_course: "پرداخت دوره ویدیویی",
};

function LegacyHistory({ legacy }: { legacy: NonNullable<UserDetail["legacy"]> }) {
  const rec = legacy.records[0];
  return (
    <details>
      <summary className="cursor-pointer text-sm">سابقه در سامانه قبلی ({legacy.purchases.length})</summary>
      {rec && (
        <p className="mt-2 text-xs text-muted">
          {[rec.Major, rec.University].filter(Boolean).join(" · ")}
          {rec.EndDate ? ` · پایان اشتراک قبلی: ${formatDateTime(rec.EndDate)}` : ""}
        </p>
      )}
      <ul className="mt-2 space-y-1 text-xs">
        {legacy.purchases.map((p, i) => (
          <li key={i}>
            {p.purchasedAt ? formatDateTime(p.purchasedAt) : "—"} · {LEGACY_ITEM[p.itemType] ?? p.itemType}
            {p.amountRial ? ` · ${formatTomanFromRial(p.amountRial)}` : ""}
            {p.raw.status ? ` · ${p.raw.status === "paid" ? "موفق" : "ناموفق"}` : ""}
            {p.raw.refId ? ` · کد پیگیری ${p.raw.refId}` : ""}
            {p.targetEntity ? (p.appliedAt ? " · منتقل شد" : " · در انتظار اولین ورود") : ""}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Detail({ id, isSuper, onChanged }: { id: string; isSuper: boolean; onChanged: () => void }) {
  const d = useApi<UserDetail>(`/admin/users/${id}`);
  const [roles, setRoles] = useState<string[] | null>(null);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  if (!d.data) return <Loading />;
  const u = d.data;
  const current = roles ?? u.roles;
  const act = async (fn: () => Promise<unknown>, done: string) => {
    setError("");
    setMsg("");
    try {
      await fn();
      setMsg(done);
      d.reload();
      onChanged();
    } catch (e) {
      setError(toApiError(e).message);
    }
  };
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <h3 className="font-bold">{[u.firstName, u.lastName].filter(Boolean).join(" ") || "بدون نام"}</h3>
        <span dir="ltr" className="text-sm text-muted">{u.mobile}</span>
        <span className={`text-xs ${u.status === "active" ? "text-success" : "text-danger"}`}>{u.status === "active" ? "فعال" : "غیرفعال"}</span>
      </div>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <dt className="text-muted">اشتراک</dt>
        <dd>{u.access.active && u.access.endsAt ? `فعال تا ${formatDateTime(u.access.endsAt)}` : "ندارد"}</dd>
        <dt className="text-muted">کیف پول</dt>
        <dd>{formatTomanFromRial(u.walletBalanceRial)}</dd>
        <dt className="text-muted">عضویت</dt>
        <dd>{formatDateTime(u.createdAt)}</dd>
        <dt className="text-muted">تیکت باز</dt>
        <dd>{u.openTickets}</dd>
        <dt className="text-muted">نشست فعال</dt>
        <dd>{u.sessions.map((s) => s.deviceLabel).join("، ") || "—"}</dd>
      </dl>
      {u.recentPayments.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm">پرداخت‌های اخیر</summary>
          <ul className="mt-2 space-y-1 text-xs">
            {u.recentPayments.map((p) => (
              <li key={p.id}>
                {formatDateTime(p.createdAt)} · {formatTomanFromRial(p.amountRial)} · {p.status}
              </li>
            ))}
          </ul>
        </details>
      )}

      {u.legacy && <LegacyHistory legacy={u.legacy} />}

      <SecondaryButton onClick={() => act(() => api(`/admin/users/${id}/sessions/revoke`, { method: "POST" }), "همه نشست‌ها بسته شد")}>
        بستن همه نشست‌ها
      </SecondaryButton>

      {isSuper && (
        <div className="space-y-3 border-t border-border pt-3">
          <fieldset className="space-y-1">
            <legend className="text-sm text-muted">نقش‌های مدیریتی</legend>
            {Object.entries(ROLE_LABELS).map(([role, label]) => (
              <label key={role} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={current.includes(role)}
                  onChange={(e) => setRoles(e.target.checked ? [...current, role] : current.filter((r) => r !== role))}
                />
                {label}
              </label>
            ))}
          </fieldset>
          <Button disabled={!roles} onClick={() => act(() => api(`/admin/users/${id}/roles`, { method: "PUT", json: { roles: current } }), "نقش‌ها ذخیره شد")}>
            ذخیره نقش‌ها
          </Button>
          {u.mfaEnrolled && (
            <SecondaryButton onClick={() => act(() => api(`/admin/users/${id}/mfa`, { method: "DELETE" }), "ورود دومرحله‌ای بازنشانی شد")}>
              بازنشانی ورود دومرحله‌ای
            </SecondaryButton>
          )}
          <Input label="دلیل تغییر وضعیت حساب" value={reason} onChange={(e) => setReason(e.target.value)} />
          <SecondaryButton
            disabled={reason.trim().length < 3}
            onClick={() =>
              act(() => api(`/admin/users/${id}/status`, { method: "POST", json: { active: u.status !== "active", reason } }), u.status === "active" ? "حساب غیرفعال شد" : "حساب فعال شد")
            }
          >
            {u.status === "active" ? "غیرفعال کردن حساب" : "فعال کردن حساب"}
          </SecondaryButton>
        </div>
      )}
      {msg && <p className="text-sm text-success">{msg}</p>}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

/** User lookup and account actions (TASK-001). Server enforces roles per action. */
export function UsersAdmin({ isSuper }: { isSuper: boolean }) {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [staffOnly, setStaffOnly] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const params = new URLSearchParams({ limit: "30" });
  if (query) params.set("q", query);
  const list = useApi<{ items: UserRow[] }>(`/admin/users?${params.toString()}${staffOnly ? "&role=super_admin" : ""}`);
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card className="space-y-3">
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q.trim());
          }}
        >
          <div className="flex-1">
            <Input label="جستجو با موبایل یا نام" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Button>جستجو</Button>
        </form>
        {isSuper && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={staffOnly} onChange={(e) => setStaffOnly(e.target.checked)} /> فقط مدیران کل
          </label>
        )}
        {!list.data ? (
          <Loading />
        ) : (
          <ul className="divide-y divide-border">
            {list.data.items.map((u) => (
              <li key={u.id}>
                <button onClick={() => setSelected(u.id)} className={`flex w-full gap-3 py-2 text-start text-sm ${selected === u.id ? "text-brand" : ""}`}>
                  <span dir="ltr">{u.mobile}</span>
                  <span>{[u.firstName, u.lastName].filter(Boolean).join(" ")}</span>
                  <span className="ms-auto text-xs text-muted">{u.roles.map((r) => ROLE_LABELS[r] ?? r).join("، ")}</span>
                </button>
              </li>
            ))}
            {list.data.items.length === 0 && <li className="py-2 text-sm text-muted">کاربری پیدا نشد.</li>}
          </ul>
        )}
      </Card>
      {selected && <Detail key={selected} id={selected} isSuper={isSuper} onChanged={list.reload} />}
    </div>
  );
}
