"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

function subscribe(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

/**
 * "Connection lost" notice (reference spec, exam and video screens): shown on every page
 * while the browser is offline, so a user in an exam or a video knows why nothing loads.
 */
export function ConnectionBanner() {
  const online = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
  if (online) return null;
  return (
    <div role="alert" className="fixed inset-x-0 top-0 z-50 bg-danger px-4 py-2 text-center text-sm text-white">
      اتصال اینترنت قطع شد. پس از وصل شدن، از همان‌جا ادامه دهید؛ پاسخ‌های ثبت‌شده آزمون محفوظ است.{" "}
      <Link href="/offline" className="underline">
        کتابخانه آفلاین
      </Link>
    </div>
  );
}
