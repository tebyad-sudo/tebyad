"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, AUTH_CHANGED_EVENT, type Profile } from "@/lib/api";

export function AccountLink() {
  const [me, setMe] = useState<Profile | null | undefined>(undefined);

  useEffect(() => {
    const load = () => api<Profile>("/me").then(setMe, () => setMe(null));
    void load();
    window.addEventListener(AUTH_CHANGED_EVENT, load);
    return () => window.removeEventListener(AUTH_CHANGED_EVENT, load);
  }, []);

  if (me === undefined) return <span className="text-sm text-muted">…</span>;
  if (me === null)
    return (
      <Link href="/login" className="rounded-lg bg-brand px-3 py-1.5 text-sm text-brand-contrast">
        ورود
      </Link>
    );
  return (
    <Link href="/account" className="text-sm text-foreground">
      {me.firstName ?? "حساب کاربری"}
    </Link>
  );
}
