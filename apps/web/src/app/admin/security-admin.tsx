"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorText, Input, Loading } from "@/components/ui";
import { type MfaStatus, RecoveryCodes } from "./mfa-gate";

interface AuditRow { id: number; actor_user_id: string | null; action: string; entity_type: string; entity_id: string | null; ip: string | null; created_at: string }

function AuditLog() {
  const logs = useApi<{ items: AuditRow[] }>("/admin/audit-logs?limit=100");
  if (!logs.data) return <Loading />;
  return (
    <Card className="space-y-2">
      <h3 className="font-bold">گزارش فعالیت مدیران</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-muted">
            <tr>
              <th className="p-1 text-start">زمان</th>
              <th className="p-1 text-start">اقدام</th>
              <th className="p-1 text-start">موضوع</th>
              <th className="p-1 text-start">IP</th>
            </tr>
          </thead>
          <tbody>
            {logs.data.items.map((r) => (
              <tr key={r.id} className="border-t border-border">
                <td className="p-1">{formatDateTime(r.created_at)}</td>
                <td className="p-1" dir="ltr">{r.action}</td>
                <td className="p-1" dir="ltr">{r.entity_type} {r.entity_id?.slice(0, 8)}</td>
                <td className="p-1" dir="ltr">{r.ip}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** Own MFA settings for every admin; audit log for super_admin. */
export function SecurityAdmin({ isSuper }: { isSuper: boolean }) {
  const status = useApi<MfaStatus>("/admin/mfa");
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  if (codes) return <RecoveryCodes codes={codes} onDone={() => { setCodes(null); status.reload(); }} />;
  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <h3 className="font-bold">ورود دومرحله‌ای من</h3>
        {!status.data ? (
          <Loading />
        ) : status.data.enrolled ? (
          <>
            <p className="text-sm">فعال است. کدهای بازیابی باقی‌مانده: {status.data.recoveryCodesLeft}</p>
            <form
              className="flex items-end gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                setError("");
                try {
                  setCodes((await api<{ recoveryCodes: string[] }>("/admin/mfa/recovery-codes", { method: "POST", json: { code } })).recoveryCodes);
                  setCode("");
                } catch (err) {
                  setError(toApiError(err).message);
                }
              }}
            >
              <div className="flex-1">
                <Input label="کد شش‌رقمی فعلی" dir="ltr" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.trim())} />
              </div>
              <Button disabled={code.length !== 6}>ساخت کدهای بازیابی جدید</Button>
            </form>
            <ErrorText>{error}</ErrorText>
          </>
        ) : (
          <p className="text-sm text-muted">برای نقش شما الزامی نیست و هنوز فعال نشده است.</p>
        )}
      </Card>
      {isSuper && <AuditLog />}
    </div>
  );
}
