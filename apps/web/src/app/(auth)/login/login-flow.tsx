"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { normalizeIranMobile } from "@tebyad/shared";
import { api, ApiError, notifyAuthChanged, type SessionView, type VerifyResult } from "@/lib/api";
import { formatDateTime, formatNumber } from "@/lib/format";
import { Button, Card, ErrorText, Input, SecondaryButton } from "@/components/ui";

type Step =
  | { name: "mobile" }
  | { name: "code"; mobile: string }
  | { name: "choose"; ticket: string; sessions: SessionView[] };

/**
 * Login with mobile + OTP (DEC-010). When the user already has 2 active
 * sessions, they pick which one to close (DEC-011, DEC-012).
 */
export function LoginFlow() {
  const router = useRouter();
  const [step, setStep] = useState<Step>({ name: "mobile" });
  const [mobileInput, setMobileInput] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Seconds until another code may be asked for (the server enforces it too). */
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "ارتباط با سرور برقرار نشد");
    } finally {
      setBusy(false);
    }
  };

  const done = () => {
    notifyAuthChanged();
    router.push("/account");
    router.refresh();
  };

  const submitMobile = (e: FormEvent) => {
    e.preventDefault();
    const mobile = normalizeIranMobile(mobileInput);
    if (!mobile) return setError("شماره موبایل معتبر نیست");
    void run(() => sendCode(mobile));
  };

  async function sendCode(mobile: string) {
    try {
      const r = await api<{ resendInSeconds: number }>("/auth/otp/request", { method: "POST", json: { mobile } });
      setWait(r.resendInSeconds);
      setCode("");
      setStep({ name: "code", mobile });
    } catch (e) {
      if (e instanceof ApiError && typeof e.body.retryAfterSeconds === "number") setWait(e.body.retryAfterSeconds);
      throw e;
    }
  }

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (step.name !== "code") return;
    void run(async () => {
      const r = await api<VerifyResult>("/auth/otp/verify", { method: "POST", json: { mobile: step.mobile, code } });
      if (r.status === "session_limit") setStep({ name: "choose", ticket: r.ticket, sessions: r.sessions });
      else done();
    });
  };

  const closeSession = (sessionId: string) => {
    if (step.name !== "choose") return;
    void run(async () => {
      await api("/auth/sessions/replace", { method: "POST", json: { ticket: step.ticket, revokeSessionId: sessionId } });
      done();
    });
  };

  return (
    <Card className="mx-auto max-w-md space-y-5">
      {step.name === "mobile" && (
        <form onSubmit={submitMobile} className="space-y-4">
          <h1 className="text-xl font-bold">ورود یا ثبت‌نام</h1>
          <Input
            label="شماره موبایل"
            inputMode="tel"
            autoComplete="tel"
            dir="ltr"
            placeholder="09xxxxxxxxx"
            value={mobileInput}
            onChange={(e) => setMobileInput(e.target.value)}
            required
          />
          <ErrorText>{error}</ErrorText>
          <Button type="submit" disabled={busy} className="w-full">
            دریافت کد تأیید
          </Button>
        </form>
      )}

      {step.name === "code" && (
        <form onSubmit={submitCode} className="space-y-4">
          <h1 className="text-xl font-bold">کد تأیید</h1>
          <p className="text-sm text-muted">
            کد پیامک‌شده به <span dir="ltr">{step.mobile}</span> را وارد کنید.
          </p>
          <Input
            label="کد تأیید"
            inputMode="numeric"
            autoComplete="one-time-code"
            dir="ltr"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
          />
          <ErrorText>{error}</ErrorText>
          <Button type="submit" disabled={busy} className="w-full">
            ورود
          </Button>
          <button type="button" className="w-full text-sm text-brand disabled:text-muted" disabled={busy || wait > 0} onClick={() => void run(() => sendCode(step.mobile))}>
            {wait > 0 ? `ارسال دوباره کد تا ${formatNumber(wait)} ثانیه دیگر` : "ارسال دوباره کد"}
          </button>
          <button type="button" className="w-full text-sm text-muted" onClick={() => setStep({ name: "mobile" })}>
            تغییر شماره
          </button>
        </form>
      )}

      {step.name === "choose" && (
        <div className="space-y-4">
          <h1 className="text-xl font-bold">حداکثر دو دستگاه</h1>
          <p className="text-sm text-muted">
            حساب شما روی دو دستگاه فعال است. برای ورود از این دستگاه، یکی از نشست‌های زیر را ببندید.
          </p>
          <ul className="space-y-2">
            {step.sessions.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
                <div>
                  <p className="font-medium">{s.deviceLabel ?? "دستگاه نامشخص"}</p>
                  <p className="text-xs text-muted">آخرین فعالیت: {formatDateTime(s.lastSeenAt)}</p>
                </div>
                <SecondaryButton disabled={busy} onClick={() => closeSession(s.id)}>
                  بستن و ورود
                </SecondaryButton>
              </li>
            ))}
          </ul>
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </Card>
  );
}
