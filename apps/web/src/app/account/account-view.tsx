"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, notifyAuthChanged, type Profile, type SessionView } from "@/lib/api";
import { formatDateTime, formatTomanFromRial } from "@/lib/format";
import { Button, Card, ErrorText, Input, SecondaryButton } from "@/components/ui";
import { WalletTopup } from "@/components/wallet-topup";
import { PushToggle } from "@/components/push-toggle";
import { clearOffline } from "@/lib/offline-db";
import { AccountExtras } from "./account-extras";

const accessSourceLabel: Record<string, string> = {
  trial: "دوره آزمایشی",
  purchase: "خرید",
  wallet_purchase: "خرید با کیف پول",
  legacy_import: "انتقال از نسخه قبل",
  admin_grant: "اعطای پشتیبانی",
};

async function loadAccount() {
  const [profile, sessions, wallet] = await Promise.all([
    api<Profile>("/me"),
    api<SessionView[]>("/me/sessions"),
    api<{ balanceRial: string }>("/me/wallet"),
  ]);
  return { profile, sessions, balanceRial: wallet.balanceRial };
}

const formFromProfile = (p: Profile) => ({
  firstName: p.firstName ?? "",
  lastName: p.lastName ?? "",
  academicLevel: p.academicLevel ?? "",
  university: p.university ?? "",
});

export function AccountView() {
  const router = useRouter();
  const [me, setMe] = useState<Profile | null>(null);
  const [sessions, setSessions] = useState<SessionView[]>([]);
  const [wallet, setWallet] = useState<string | null>(null);
  const [form, setForm] = useState({ firstName: "", lastName: "", academicLevel: "", university: "" });
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadAccount().then(
      (data) => {
        if (cancelled) return;
        setMe(data.profile);
        setForm(formFromProfile(data.profile));
        setSessions(data.sessions);
        setWallet(data.balanceRial);
      },
      (e: unknown) => {
        if (cancelled) return;
        if (e instanceof ApiError && e.status === 401) router.replace("/login");
        else setError("اطلاعات حساب بارگذاری نشد");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [router]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaved(false);
    try {
      const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v.trim() !== ""));
      setMe(await api<Profile>("/me", { method: "PATCH", json: body }));
      notifyAuthChanged();
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "ذخیره نشد");
    }
  };

  const revoke = async (id: string) => {
    await api(`/me/sessions/${id}`, { method: "DELETE" });
    setSessions((s) => s.filter((x) => x.id !== id));
  };

  const logout = async () => {
    await api("/auth/logout", { method: "POST" });
    // The offline library belongs to this account: remove it from the device.
    await clearOffline().catch(() => undefined);
    notifyAuthChanged();
    router.push("/");
    router.refresh();
  };

  if (!me) return <p className="text-muted">{error ?? "در حال بارگذاری…"}</p>;

  return (
    <div className="space-y-5">
      <Card className="space-y-1">
        <h1 className="text-xl font-bold">حساب کاربری</h1>
        <p className="text-sm text-muted" dir="ltr">
          {me.mobile}
        </p>
        {me.access.active ? (
          <p className="text-sm">
            اشتراک فعال ({accessSourceLabel[me.access.source ?? ""] ?? me.access.source}) تا{" "}
            {formatDateTime(me.access.endsAt!)}
            {me.access.grace && (
              <span className="block text-danger">
                اشتراک شما تمام شده و این چند ساعت فرصت تمدید است. <Link href="/plans" className="text-brand">تمدید اشتراک</Link>
              </span>
            )}
          </p>
        ) : (
          <p className="text-sm">
            اشتراک فعال ندارید. <Link href="/plans" className="text-brand">خرید اشتراک</Link>
          </p>
        )}
        {wallet !== null && <p className="text-sm">موجودی کیف پول: {formatTomanFromRial(wallet)}</p>}
        <WalletTopup />
        <p className="flex gap-4 text-sm">
          <Link href="/support" className="text-brand">پشتیبانی</Link>
          <Link href="/offline" className="text-brand">کتابخانه آفلاین</Link>
        </p>
        <PushToggle />
      </Card>

      <Card>
        <form onSubmit={save} className="space-y-4">
          <h2 className="font-bold">پروفایل</h2>
          {!me.profileCompleted && (
            <p className="text-sm text-muted">برای استفاده از دستیار هوشمند، پروفایل خود را کامل کنید.</p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="نام" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
            <Input label="نام خانوادگی" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
            <Input
              label="مقطع تحصیلی"
              value={form.academicLevel}
              onChange={(e) => setForm({ ...form, academicLevel: e.target.value })}
            />
            <Input label="دانشگاه" value={form.university} onChange={(e) => setForm({ ...form, university: e.target.value })} />
          </div>
          <ErrorText>{error}</ErrorText>
          {saved && <p className="text-sm text-brand">ذخیره شد.</p>}
          <Button type="submit">ذخیره</Button>
        </form>
      </Card>

      <AccountExtras onMobileChanged={() => void api<Profile>("/me").then(setMe, () => undefined)} />

      <Card className="space-y-3">
        <h2 className="font-bold">دستگاه‌های فعال (حداکثر ۲)</h2>
        <ul className="space-y-2">
          {sessions.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
              <div>
                <p className="font-medium">
                  {s.deviceLabel ?? "دستگاه نامشخص"} {s.current && <span className="text-xs text-brand">(همین دستگاه)</span>}
                </p>
                <p className="text-xs text-muted">آخرین فعالیت: {formatDateTime(s.lastSeenAt)}</p>
              </div>
              {!s.current && <SecondaryButton onClick={() => revoke(s.id)}>خروج این دستگاه</SecondaryButton>}
            </li>
          ))}
        </ul>
        <SecondaryButton onClick={logout}>خروج از حساب</SecondaryButton>
      </Card>
    </div>
  );
}
