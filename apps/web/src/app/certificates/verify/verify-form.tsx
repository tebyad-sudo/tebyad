"use client";

import { useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { toApiError } from "@/lib/use-api";
import { Button, Card, ErrorText, Input } from "@/components/ui";

interface Verified { serial: string; issuedAt: string; scorePercent: string; course: string; holder: string }

export function VerifyForm() {
  const [serial, setSerial] = useState("");
  const [result, setResult] = useState<Verified | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    try {
      setResult(await api<Verified>(`/certificates/verify/${encodeURIComponent(serial.trim().toUpperCase())}`));
    } catch (err) {
      setError(toApiError(err).status === 400 ? "شماره گواهی معتبر نیست" : toApiError(err).message);
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">استعلام گواهی</h1>
      <Card>
        <form onSubmit={submit} className="space-y-3">
          <Input label="شماره گواهی" dir="ltr" placeholder="TB-2026-XXXXXXXXXX" value={serial} onChange={(e) => setSerial(e.target.value)} required />
          <Button type="submit">استعلام</Button>
          <ErrorText>{error}</ErrorText>
        </form>
      </Card>
      {result && (
        <Card className="space-y-1">
          <p>دارنده: {result.holder}</p>
          <p>دوره: {result.course}</p>
          <p>امتیاز: {result.scorePercent}٪</p>
          <p>تاریخ صدور: {formatDateTime(result.issuedAt)}</p>
        </Card>
      )}
    </div>
  );
}
