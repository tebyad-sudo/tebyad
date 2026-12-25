"use client";

import { useEffect } from "react";

/**
 * Registers /sw.js (offline library + web push). Off in `next dev` so hot reload
 * is not cached; set NEXT_PUBLIC_SW_DEV=1 to test it locally.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_SW_DEV !== "1") return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
  }, []);
  return null;
}
