"use client";

import { useEffect } from "react";
import { api } from "@/lib/api";

const COOKIE = "tebyad_aid";
const FIELDS = { utmSource: "utm_source", utmMedium: "utm_medium", utmCampaign: "utm_campaign", utmTerm: "utm_term", utmContent: "utm_content" } as const;

/** Random id in a first-party cookie; the API reads it at checkout to link the visit to the purchase. */
function anonymousId(): string {
  const found = new RegExp(`(?:^|; )${COOKIE}=([A-Za-z0-9-]{8,64})`).exec(document.cookie)?.[1];
  const id = found ?? crypto.randomUUID();
  document.cookie = `${COOKIE}=${id}; Path=/; Max-Age=${90 * 86_400}; SameSite=Lax${window.location.protocol === "https:" ? "; Secure" : ""}`;
  return id;
}

/** Records a campaign visit (landing with utm_* in the address) once, also before login (DEC-054). */
export function UtmCapture() {
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const utm = Object.fromEntries(Object.entries(FIELDS).flatMap(([key, param]) => (q.get(param) ? [[key, q.get(param)!.slice(0, 200)]] : [])));
    if (Object.keys(utm).length === 0) return;
    const seen = `tebyad:utm:${window.location.search}`;
    try {
      if (sessionStorage.getItem(seen)) return;
      sessionStorage.setItem(seen, "1");
    } catch {
      // storage blocked: a repeated visit record is harmless
    }
    const json = { anonymousId: anonymousId(), ...utm, referrer: document.referrer.slice(0, 1000) || undefined, landingPath: window.location.pathname.slice(0, 1000) };
    api("/utm", { method: "POST", json }).catch(() => undefined);
  }, []);
  return null;
}
