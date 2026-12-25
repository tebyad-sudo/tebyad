"use client";

import { useState } from "react";
import type { Profile } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { Card, ErrorCard, Loading } from "@/components/ui";
import { CatalogAdmin } from "./catalog/catalog-admin";
import { ContentAdmin } from "./content-admin";
import { FinanceAdmin } from "./finance-admin";
import { KpiAdmin } from "./kpi-admin";
import { LoyaltyAdmin, ManualEntriesAdmin } from "./marketing-admin";
import { SupportAdmin } from "./support-admin";
import { UserRecoveryAdmin } from "./user-recovery-admin";
import { MfaGate } from "./mfa-gate";
import { SecurityAdmin } from "./security-admin";
import { RenewalSettingsAdmin, SettingsAdmin } from "./settings-admin";
import { UsersAdmin } from "./users-admin";

const SECTIONS = [
  { key: "kpi", label: "داشبورد", role: ["finance_admin", "ads_admin", "content_admin", "support_agent", "tech_admin"] },
  { key: "catalog", label: "محصولات", role: ["content_admin", "tech_admin", "finance_admin"] },
  { key: "content", label: "محتوا", role: ["content_admin", "tech_admin"] },
  { key: "marketing", label: "مارکتینگ", role: ["ads_admin", "finance_admin"] },
  { key: "finance", label: "مالی", role: "finance_admin" },
  { key: "support", label: "پشتیبانی", role: "support_agent" },
  { key: "users", label: "کاربران", role: ["support_agent", "finance_admin"] },
  { key: "security", label: "امنیت", role: "any" },
  { key: "settings", label: "تنظیمات", role: "super_admin" },
] as const;

const canSee = (roles: string[], need: string | readonly string[]) =>
  roles.includes("super_admin") ||
  (need === "any"
    ? roles.length > 0
    : ([] as string[]).concat(need).some((r) => roles.includes(r)));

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
  const allowed = SECTIONS.filter((s) => canSee(roles, s.role));
  const isSuper = roles.includes("super_admin");
  if (allowed.length === 0) return <Card>به پنل مدیریت دسترسی ندارید.</Card>;
  const current = tab ?? allowed[0]!.key;
  return (
    <MfaGate>
      <div className="space-y-4">
        <h1 className="text-xl font-bold">پنل مدیریت</h1>
        <div role="tablist" className="flex flex-wrap gap-2">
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
        {current === "kpi" && <KpiAdmin />}
        {current === "catalog" && <CatalogAdmin />}
        {current === "content" && <ContentAdmin />}
        {current === "marketing" && (
          <div className="space-y-5">
            {canSee(roles, "ads_admin") && <LoyaltyAdmin />}
            <ManualEntriesAdmin />
          </div>
        )}
        {current === "finance" && <FinanceAdmin />}
        {current === "support" && (
          <div className="space-y-4">
            <UserRecoveryAdmin />
            <SupportAdmin />
          </div>
        )}
        {current === "users" && <UsersAdmin isSuper={isSuper} />}
        {current === "security" && <SecurityAdmin isSuper={isSuper} />}
        {current === "settings" && (
          <div className="space-y-5">
            <SettingsAdmin />
            <RenewalSettingsAdmin />
          </div>
        )}
      </div>
    </MfaGate>
  );
}
