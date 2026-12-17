"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { toApiError } from "@/lib/use-api";
import { ErrorText, SecondaryButton } from "./ui";

/** Base64url VAPID key -> bytes for PushManager.subscribe. */
function keyBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64url.length % 4)) % 4);
  const raw = atob((b64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

type State = "unsupported" | "disabled_on_server" | "denied" | "off" | "on" | "loading";

/**
 * Web push opt-in (architecture row 13: SMS first, push second).
 * iPhone: works only after "Add to Home Screen" (iOS 16.4+).
 */
export function PushToggle() {
  const [state, setState] = useState<State>("loading");
  const [key, setKey] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported" as const;
      const cfg = await api<{ enabled: boolean; publicKey: string | null }>("/notifications/push-config");
      if (!cfg.enabled || !cfg.publicKey) return "disabled_on_server" as const;
      if (!cancelled) setKey(cfg.publicKey);
      if (Notification.permission === "denied") return "denied" as const;
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      return sub ? ("on" as const) : ("off" as const);
    })().then(
      (s) => !cancelled && setState(s),
      () => !cancelled && setState("unsupported"),
    );
    return () => {
      cancelled = true;
    };
  }, []);

  if (state === "unsupported" || state === "disabled_on_server" || state === "loading") return null;

  const enable = async () => {
    setError("");
    try {
      const reg = await navigator.serviceWorker.ready;
      if ((await Notification.requestPermission()) !== "granted") return setState("denied");
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key!) });
      await api("/me/push-subscriptions", { method: "POST", json: sub.toJSON() });
      setState("on");
    } catch (e) {
      setError(toApiError(e).message);
    }
  };

  const disable = async () => {
    setError("");
    try {
      const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
      if (sub) {
        await api("/me/push-subscriptions", { method: "DELETE", json: { endpoint: sub.endpoint } });
        await sub.unsubscribe();
      }
      setState("off");
    } catch (e) {
      setError(toApiError(e).message);
    }
  };

  return (
    <div className="space-y-1">
      {state === "denied" ? (
        <p className="text-sm text-muted">اعلان‌ها در تنظیمات مرورگر مسدود شده است.</p>
      ) : state === "on" ? (
        <SecondaryButton onClick={disable}>خاموش کردن اعلان‌های این دستگاه</SecondaryButton>
      ) : (
        <SecondaryButton onClick={enable}>روشن کردن اعلان‌ها روی این دستگاه</SecondaryButton>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
