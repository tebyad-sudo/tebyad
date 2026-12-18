"use client";

import { useEffect } from "react";
import { reportClientError } from "@/lib/report-error";

/** Last-resort boundary when the root layout itself fails; must render its own html/body. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => reportClientError(error, error.digest), [error]);
  return (
    <html lang="fa" dir="rtl">
      <body style={{ fontFamily: "system-ui, sans-serif", textAlign: "center", padding: "3rem 1rem" }}>
        <h1>مشکلی پیش آمد</h1>
        <p>این خطا ثبت شد. لطفاً دوباره تلاش کنید.</p>
        <button type="button" onClick={() => reset()}>تلاش دوباره</button>
      </body>
    </html>
  );
}
