"use client";

import { useState } from "react";
import type { Profile } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { Card, ErrorCard, Loading } from "@/components/ui";
import { ContentAdmin } from "./content-admin";
import { FinanceAdmin } from "./finance-admin";
import { SupportAdmin } from "./support-admin";

const SECTIONS = [
  { key: "content", label: "محتوا", role: "content_admin" },
  { key: "finance", label: "مالی", role: "finance_admin" },
  { key: "support", label: "پشتیبانی", role: "support_agent" },
] as const;

/**
 * Admin panel (role-based, DEC-0xx role matrix in docs/engineering/security.md).
 * The UI only hides sections; every admin endpoint checks roles on the server.
 */
export function AdminPanel() {
  const me = useApi<Profile>("/me");
  const [tab, setTab] = useState<string | null>(null);
  if (me.error) return <ErrorCard error={me.error} />;
  if (!me.data) return <Loading />;
  const roles = me.data.roles;
  const allowed = SECTIONS.filter((s) => roles.includes("super_admin") || roles.includes(s.role));
  if (allowed.length === 0) return <Card>به پنل مدیریت دسترسی ندارید.</Card>;
  const current = tab ?? allowed[0]!.key;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">پنل مدیریت</h1>
      <div role="tablist" className="flex gap-2">
        {allowed.map((s) => (
          <button
            key={s.key}
            role="tab"
            aria-selected={current === s.key}
            onClick={() => setTab(s.key)}
            className={`rounded-xl border px-4 py-2 ${current === s.key ? "border-brand bg-brand text-brand-contrast" : "border-border"}`}
          >
            {s.label}
          </button>
        ))}
      </div>
      {current === "content" && <ContentAdmin />}
      {current === "finance" && <FinanceAdmin />}
      {current === "support" && <SupportAdmin />}
    </div>
  );
}
