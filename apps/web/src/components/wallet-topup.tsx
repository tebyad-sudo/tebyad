"use client";

import { useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { toEnglishDigits } from "@tebyad/shared";
import { newIdempotencyKey, toApiError } from "@/lib/use-api";
import { Button, ErrorText, Input } from "./ui";

/** Wallet top-up by gateway (DEC-052). The user types Toman; the API takes Rial. */
export function WalletTopup() {
  const [toman, setToman] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const digits = toEnglishDigits(toman).replace(/[^\d]/g, "");
    if (!digits) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ paymentId: string; redirectUrl: string | null }>("/payments/checkout", {
        method: "POST",
        headers: { "Idempotency-Key": newIdempotencyKey() },
        json: { purpose: "wallet_topup", amountRial: (BigInt(digits) * 10n).toString() },
      });
      window.location.assign(res.redirectUrl ?? `/payments/result?id=${res.paymentId}`);
    } catch (err) {
      setError(toApiError(err).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex items-end gap-2">
      <Input label="شارژ کیف پول (تومان)" inputMode="numeric" value={toman} onChange={(e) => setToman(e.target.value)} />
      <Button type="submit" disabled={busy}>
        شارژ
      </Button>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}
