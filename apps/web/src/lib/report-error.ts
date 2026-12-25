/**
 * Sends a browser error to the API (`POST /api/telemetry/client-error`), which forwards
 * it to the error tracker. Only the path is sent (no query string, no user data), at most
 * 5 reports per page load, and failures are ignored.
 */
let sent = 0;

export function reportClientError(error: unknown, digest?: string) {
  if (typeof window === "undefined" || sent >= 5) return;
  sent += 1;
  const err = error instanceof Error ? error : new Error(String(error));
  const body = JSON.stringify({
    message: err.message.slice(0, 1000) || "Unknown error",
    stack: err.stack?.slice(0, 8000),
    path: window.location.pathname.slice(0, 300),
    digest: digest?.slice(0, 100),
  });
  try {
    if (navigator.sendBeacon?.("/api/telemetry/client-error", new Blob([body], { type: "application/json" }))) return;
  } catch {
    // fall through to fetch
  }
  fetch("/api/telemetry/client-error", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => undefined);
}
