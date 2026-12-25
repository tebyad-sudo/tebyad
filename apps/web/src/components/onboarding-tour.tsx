"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, AUTH_CHANGED_EVENT, type Profile } from "@/lib/api";

/**
 * First-run app tour (DEC-069): shown once to every user who has not finished or
 * skipped it, including users carried over from the old system (they get the
 * tour instead of a free trial). Steps point at header items marked with
 * `data-tour`; a missing anchor shows the step centred.
 */
const STEPS = [
  { anchor: null, title: "به طبیاد خوش آمدید", body: "در چند قدم کوتاه بخش‌های اصلی را نشانتان می‌دهیم. هر وقت خواستید می‌توانید رد شوید." },
  { anchor: "clinical", title: "دستیار بالینی", body: "صفحه اول طبیاد: اوردرها، داروها، تشخیص افتراقی، بیماری‌ها و ماشین‌حساب‌ها؛ قابل جستجو، حتی بدون اینترنت." },
  { anchor: "assistant", title: "دستیار هوشمند", body: "سؤال بالینی بپرسید؛ پاسخ فقط از منابع خود طبیاد و با ذکر منبع می‌آید." },
  { anchor: "exams", title: "آزمون", body: "آزمون‌های آزمایشی با کارنامه و مرور پاسخ‌ها." },
  { anchor: "flashcards", title: "فلش‌کارت", body: "مرور هوشمند با تکرار فاصله‌دار؛ آفلاین هم کار می‌کند." },
  { anchor: "desk", title: "میز مطالعه", body: "دک‌هایی که الان می‌خوانید را این‌جا بگذارید تا همه را با هم و درهم مرور کنید." },
  { anchor: "library", title: "کتابخانه", body: "دوره‌های ویدیویی، کانال‌ها، پادکست‌ها و کتاب‌ها. بعضی رایگان‌اند، بعضی با اشتراک یا خرید جداگانه." },
  { anchor: "plans", title: "اشتراک", body: "با اشتراک، همه محتوای اشتراکی برایتان باز می‌شود." },
  { anchor: "account", title: "حساب کاربری", body: "پروفایل، کیف پول، خریدها و پشتیبانی این‌جاست." },
] as const;

export function OnboardingTour() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const load = () =>
      api<Profile>("/me").then(
        (me) => setOpen(me.onboardingCompleted === false),
        () => setOpen(false),
      );
    void load();
    window.addEventListener(AUTH_CHANGED_EVENT, load);
    return () => window.removeEventListener(AUTH_CHANGED_EVENT, load);
  }, []);

  const finish = useCallback(() => {
    setOpen(false);
    void api("/me/onboarding", { method: "POST" }).catch(() => undefined);
  }, []);

  const current = STEPS[step]!;
  useEffect(() => {
    if (!open) return;
    // Two navs carry the same anchors (phone bar, desktop sidebar): use the visible one.
    const el = current.anchor ? ([...document.querySelectorAll<HTMLElement>(`[data-tour="${current.anchor}"]`)].find((e) => e.offsetParent !== null) ?? null) : null;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el?.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
    // Measure after layout settles (and after the scroll), outside the effect body.
    const frame = requestAnimationFrame(() => {
      setRect(el && el.offsetParent !== null ? el.getBoundingClientRect() : null);
      nextRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open, step, current.anchor]);

  // Keyboard: Escape skips, Tab stays inside the dialog.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish();
      if (e.key !== "Tab" || !dialogRef.current) return;
      const items = dialogRef.current.querySelectorAll<HTMLElement>("button");
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, finish]);

  if (!open) return null;
  const last = step === STEPS.length - 1;
  const top = rect ? Math.min(rect.bottom + 12, window.innerHeight - 220) : undefined;
  return (
    <div className="fixed inset-0 z-50" aria-live="polite">
      <div className="absolute inset-0 bg-black/40" onClick={finish} aria-hidden="true" />
      {rect && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-xl ring-4 ring-brand motion-safe:transition-all"
          style={{ top: rect.top - 4, left: rect.left - 4, width: rect.width + 8, height: rect.height + 8 }}
        />
      )}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        className="absolute inset-x-4 mx-auto max-w-sm rounded-2xl border border-border bg-surface p-5 shadow-xl"
        style={top !== undefined ? { top } : { top: "30%" }}
      >
        <p className="text-xs text-muted">
          {step + 1} از {STEPS.length}
        </p>
        <h2 id="tour-title" className="mt-1 font-bold">
          {current.title}
        </h2>
        <p className="mt-2 text-sm leading-7">{current.body}</p>
        <div className="mt-4 flex items-center gap-2">
          <button type="button" className="text-sm text-muted" onClick={finish}>
            رد شدن
          </button>
          <span className="ms-auto" />
          {step > 0 && (
            <button type="button" className="rounded-xl border border-border px-3 py-2 text-sm" onClick={() => setStep(step - 1)}>
              قبلی
            </button>
          )}
          <button ref={nextRef} type="button" className="rounded-xl bg-brand px-4 py-2 text-sm text-brand-contrast" onClick={() => (last ? finish() : setStep(step + 1))}>
            {last ? "شروع کنیم" : "بعدی"}
          </button>
        </div>
      </div>
    </div>
  );
}
