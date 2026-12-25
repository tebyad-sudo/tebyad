"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { api, AUTH_CHANGED_EVENT, type Profile } from "@/lib/api";

const KEY = "tebyad-sub-prompt";
const SKIP = ["/plans", "/login", "/payments", "/admin", "/support", "/certificates"];

/**
 * After the free trial (or a subscription) ends, a pop-up reminds the user once a day
 * with a direct button to the plans page (reference spec §5.6). Nothing for guests.
 */
function Prompt() {
  const path = usePathname();
  const [show, setShow] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const check = () =>
      api<Profile>("/me").then(
        (me) => {
          if (cancelled || me.access.active || me.roles.length > 0) return;
          if (localStorage.getItem(KEY) === new Date().toDateString()) return;
          setShow(true);
        },
        () => undefined,
      );
    void check();
    window.addEventListener(AUTH_CHANGED_EVENT, check);
    return () => {
      cancelled = true;
      window.removeEventListener(AUTH_CHANGED_EVENT, check);
    };
  }, []);
  if (!show || SKIP.some((p) => path.startsWith(p))) return null;
  const close = () => {
    localStorage.setItem(KEY, new Date().toDateString());
    setShow(false);
  };
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="sub-prompt-title" className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-4 sm:items-center">
      <div className="w-full max-w-sm space-y-3 rounded-2xl bg-surface p-5 shadow-xl">
        <h2 id="sub-prompt-title" className="text-lg font-bold">
          دسترسی کامل شما تمام شده است
        </h2>
        <p className="text-sm text-muted">
          آزمون‌ها همچنان رایگان‌اند. برای پاسخ‌نامه تشریحی، فلش‌کارت‌ها، دوره‌ها و دستیار هوشمند بیشتر، اشتراک بخرید.
        </p>
        <div className="flex gap-2">
          <Link href="/plans" onClick={close} className="flex-1 rounded-xl bg-brand px-4 py-2 text-center text-brand-contrast">
            خرید اشتراک
          </Link>
          <button onClick={close} className="rounded-xl border border-border px-4 py-2">
            بعداً
          </button>
        </div>
      </div>
    </div>
  );
}

export function SubscriptionPrompt() {
  return (
    <Suspense fallback={null}>
      <Prompt />
    </Suspense>
  );
}
