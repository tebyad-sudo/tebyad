"use client";

import { toEnglishDigits } from "@tebyad/shared";
import Link from "next/link";
import { useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { api } from "@/lib/api";
import { formatDateTime, formatNumber, formatTomanFromRial } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorText, Input, Loading, SecondaryButton } from "@/components/ui";

/** One collapsible row of the profile menu (reference spec §7.2); content loads only when opened. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group rounded-2xl border border-border bg-surface">
      <summary className="cursor-pointer list-none px-4 py-3 font-bold">
        <span className="me-2 inline-block transition group-open:rotate-90" aria-hidden>
          ‹
        </span>
        {title}
      </summary>
      <div className="px-4 pb-4">{children}</div>
    </details>
  );
}

const PURPOSE: Record<string, string> = { subscription: "اشتراک", wallet_topup: "شارژ کیف پول", product: "خرید محصول", course: "خرید دوره" };
const STATUS: Record<string, string> = { paid: "موفق", pending: "در انتظار", failed: "ناموفق", cancelled: "لغوشده" };

function Payments() {
  const d = useApi<{ paymentId: string; purpose: string; status: string; payableRial: string; refId: string | null; createdAt: string }[]>("/me/payments");
  if (!d.data) return <Loading />;
  if (d.data.length === 0) return <p className="text-sm text-muted">هنوز پرداختی نداشته‌اید.</p>;
  return (
    <ul className="divide-y divide-border text-sm">
      {d.data.map((p) => (
        <li key={p.paymentId} className="flex flex-wrap gap-x-3 py-2">
          <span>{formatDateTime(p.createdAt)}</span>
          <span>{PURPOSE[p.purpose] ?? p.purpose}</span>
          <span className="font-bold">{formatTomanFromRial(p.payableRial)}</span>
          <span className={p.status === "paid" ? "text-success" : p.status === "failed" ? "text-danger" : "text-muted"}>{STATUS[p.status] ?? p.status}</span>
          {p.refId && (
            <span className="text-muted" dir="ltr">
              {p.refId}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

const KIND: Record<string, string> = { course: "دوره", channel: "کانال", podcast: "پادکست", book: "کتاب", flashcard_deck: "فلش‌کارت" };
function Purchases() {
  const d = useApi<{ id: string; kind: string; slug: string; title: string; endsAt: string | null; active: boolean }[]>("/catalog/mine");
  if (!d.data) return <Loading />;
  if (d.data.length === 0) return <p className="text-sm text-muted">هنوز محصولی نخریده‌اید.</p>;
  return (
    <ul className="divide-y divide-border text-sm">
      {d.data.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center gap-x-3 py-2">
          <span className="text-muted">{KIND[p.kind] ?? p.kind}</span>
          <Link href={p.kind === "course" ? `/courses/${p.slug}` : `/library/${p.slug}`} className="text-brand">
            {p.title}
          </Link>
          <span className="ms-auto text-xs text-muted">{p.endsAt ? `تا ${formatDateTime(p.endsAt)}` : "دائمی"}</span>
        </li>
      ))}
    </ul>
  );
}

function Certificates() {
  const d = useApi<{ id: string; serial: string; scorePercent: string; issuedAt: string; course: string }[]>("/me/certificates");
  if (!d.data) return <Loading />;
  if (d.data.length === 0) return <p className="text-sm text-muted">هنوز گواهی‌ای نگرفته‌اید. با دیدن کامل دوره و نمره ۵۰٪ گواهی صادر می‌شود.</p>;
  return (
    <ul className="divide-y divide-border text-sm">
      {d.data.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center gap-x-3 py-2">
          <span className="font-bold">{c.course}</span>
          <span className="text-muted">نمره {formatNumber(Number(c.scorePercent))}٪</span>
          <span className="text-muted" dir="ltr">
            {c.serial}
          </span>
          <a href={`/api/certificates/${c.id}/pdf`} className="ms-auto text-brand">
            دریافت PDF
          </a>
        </li>
      ))}
    </ul>
  );
}

function Inbox() {
  const d = useApi<{ id: string; title: string; text: string; url: string | null; createdAt: string; read: boolean }[]>("/me/inbox");
  if (!d.data) return <Loading />;
  if (d.data.length === 0) return <p className="text-sm text-muted">پیامی ندارید.</p>;
  const read = (id: string) => void api(`/me/notifications/${id}/read`, { method: "POST" }).then(d.reload, () => undefined);
  return (
    <ul className="divide-y divide-border text-sm">
      {d.data.map((n) => (
        <li key={n.id} className={`space-y-1 py-2 ${n.read ? "text-muted" : ""}`}>
          <div className="flex gap-2">
            <span className="font-bold">{n.title}</span>
            <span className="ms-auto text-xs">{formatDateTime(n.createdAt)}</span>
          </div>
          <p>{n.text}</p>
          <div className="flex gap-3 text-xs">
            {n.url && (
              <Link href={n.url} className="text-brand" onClick={() => !n.read && read(n.id)}>
                مشاهده
              </Link>
            )}
            {!n.read && (
              <button className="text-muted" onClick={() => read(n.id)}>
                خوانده شد
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** New number gets the code; the account and its history stay the same (reference spec §5.1). */
function ChangeMobile({ onChanged }: { onChanged: () => void }) {
  const [mobile, setMobile] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function request(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await api("/me/mobile/request", { method: "POST", json: { mobile: toEnglishDigits(mobile) } });
      setSent(true);
      setMsg({ ok: true, text: "کد تأیید به شماره جدید پیامک شد." });
    } catch (err) {
      setMsg({ ok: false, text: toApiError(err).message });
    }
  }
  async function confirm(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await api("/me/mobile/confirm", { method: "POST", json: { mobile: toEnglishDigits(mobile), code } });
      setMsg({ ok: true, text: "شماره موبایل تغییر کرد." });
      setSent(false);
      setCode("");
      onChanged();
    } catch (err) {
      setMsg({ ok: false, text: toApiError(err).message });
    }
  }
  return (
    <form onSubmit={sent ? confirm : request} className="space-y-3">
      <Input label="شماره موبایل جدید" inputMode="tel" dir="ltr" value={mobile} onChange={(e) => setMobile(e.target.value)} required disabled={sent} />
      {sent && <Input label="کد تأیید" inputMode="numeric" dir="ltr" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required />}
      <div className="flex gap-2">
        <Button type="submit">{sent ? "تأیید و تغییر" : "ارسال کد"}</Button>
        {sent && (
          <SecondaryButton type="button" onClick={() => setSent(false)}>
            ویرایش شماره
          </SecondaryButton>
        )}
      </div>
      {msg && (msg.ok ? <p className="text-sm text-success">{msg.text}</p> : <ErrorText>{msg.text}</ErrorText>)}
    </form>
  );
}

type Theme = "system" | "light" | "dark";
const THEME_KEY = "tebyad-theme";
const themeListeners = new Set<() => void>();
function readTheme(): Theme {
  const t = localStorage.getItem(THEME_KEY);
  return t === "light" || t === "dark" ? t : "system";
}
function setTheme(t: Theme) {
  if (t === "system") {
    localStorage.removeItem(THEME_KEY);
    delete document.documentElement.dataset.theme;
  } else {
    localStorage.setItem(THEME_KEY, t);
    document.documentElement.dataset.theme = t;
  }
  themeListeners.forEach((l) => l());
}

function ThemePicker() {
  const theme = useSyncExternalStore(
    (cb) => {
      themeListeners.add(cb);
      return () => themeListeners.delete(cb);
    },
    readTheme,
    () => "system" as Theme,
  );
  const options: { key: Theme; label: string }[] = [
    { key: "system", label: "مثل دستگاه" },
    { key: "light", label: "روشن" },
    { key: "dark", label: "تاریک" },
  ];
  return (
    <div role="radiogroup" aria-label="حالت نمایش" className="flex gap-2">
      {options.map((o) => (
        <button
          key={o.key}
          role="radio"
          aria-checked={theme === o.key}
          onClick={() => setTheme(o.key)}
          className={`rounded-xl border px-3 py-1.5 text-sm ${theme === o.key ? "border-brand bg-brand text-brand-contrast" : "border-border"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const SOCIAL = [
  { href: process.env.NEXT_PUBLIC_SOCIAL_INSTAGRAM_URL, label: "اینستاگرام طبیاد" },
  { href: process.env.NEXT_PUBLIC_SOCIAL_TELEGRAM_URL, label: "تلگرام طبیاد" },
].filter((s): s is { href: string; label: string } => !!s.href && s.href.startsWith("https://"));
const SUPPORT_TELEGRAM = process.env.NEXT_PUBLIC_SUPPORT_TELEGRAM_URL;

function Share() {
  const [copied, setCopied] = useState(false);
  async function share() {
    const url = `${window.location.origin}/?utm_source=referral&utm_medium=app&utm_campaign=invite`;
    const text = "طبیاد: دستیار بالینی، بانک آزمون، فلش‌کارت و دوره‌های پزشکی";
    if (navigator.share) {
      await navigator.share({ title: "طبیاد", text, url }).catch(() => undefined);
      return;
    }
    await navigator.clipboard.writeText(`${text}\n${url}`);
    setCopied(true);
  }
  return (
    <div className="space-y-3 text-sm">
      <Button type="button" onClick={() => void share()}>
        معرفی طبیاد به دوستان
      </Button>
      {copied && <p className="text-success">لینک کپی شد.</p>}
      {SOCIAL.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {SOCIAL.map((s) => (
            <a key={s.href} href={s.href} target="_blank" rel="noopener noreferrer" className="text-brand">
              {s.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

/** Profile menu of the reference spec §7.2, below the profile form. */
/** «کد یکتا» (reference spec §5.1): fixed for the account; support recovers the account with it. */
function UniqueCode() {
  const c = useApi<{ code: string }>("/me/code");
  if (!c.data) return null;
  return (
    <Card className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">کد یکتای حساب:</span>
      <span dir="ltr" className="font-bold tabular-nums">
        {c.data.code}
      </span>
      <span className="text-xs text-muted">اگر شماره قبلی را از دست دادید، با این کد از پشتیبانی بخواهید حساب را به شماره جدید منتقل کند.</span>
    </Card>
  );
}

export function AccountExtras({ onMobileChanged }: { onMobileChanged: () => void }) {
  return (
    <div className="space-y-2">
      <UniqueCode />
      <Section title="تاریخچه پرداخت‌ها">
        <Payments />
      </Section>
      <Section title="خریدهای من">
        <Purchases />
      </Section>
      <Section title="گواهی‌های پایان دوره">
        <Certificates />
      </Section>
      <Section title="اعلان‌ها و صندوق پیام">
        <Inbox />
      </Section>
      <Section title="تغییر شماره موبایل">
        <ChangeMobile onChanged={onMobileChanged} />
      </Section>
      <Card className="space-y-2">
        <h2 className="font-bold">حالت نمایش</h2>
        <ThemePicker />
      </Card>
      <Card className="space-y-2">
        <h2 className="font-bold">پشتیبانی</h2>
        <div className="flex flex-wrap gap-3 text-sm">
          <Link href="/support" className="text-brand">
            پشتیبانی درون‌برنامه‌ای
          </Link>
          {SUPPORT_TELEGRAM?.startsWith("https://") && (
            <a href={SUPPORT_TELEGRAM} target="_blank" rel="noopener noreferrer" className="text-brand">
              پشتیبانی در تلگرام
            </a>
          )}
        </div>
      </Card>
      <Section title="شبکه‌های اجتماعی و معرفی به دوستان">
        <Share />
      </Section>
    </div>
  );
}
