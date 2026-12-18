"use client";

import Link from "next/link";
import { formatTomanFromRial } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Card, ErrorCard, Loading } from "@/components/ui";

interface Payment { paymentId: string; status: "pending" | "paid" | "failed" | "cancelled"; purpose: string; payableRial: string; refId: string | null }

const TEXT = {
  paid: "پرداخت با موفقیت انجام شد.",
  pending: "پرداخت هنوز تأیید نشده است. اگر مبلغ از حساب شما کم شده، چند دقیقه دیگر دوباره سر بزنید.",
  failed: "پرداخت انجام نشد. اگر مبلغی کم شده باشد، طبق روال بانک به حساب شما برمی‌گردد.",
  cancelled: "مهلت پرداخت تمام شد.",
};

export function PaymentResult({ id }: { id: string | null }) {
  const p = useApi<Payment>(id ? `/payments/${id}` : null);
  if (!id) return <Card>پرداختی پیدا نشد.</Card>;
  if (p.error) return <ErrorCard error={p.error} />;
  if (!p.data) return <Loading />;
  return (
    <Card className="space-y-3 text-center">
      <p className={`text-lg font-bold ${p.data.status === "paid" ? "text-brand" : "text-danger"}`}>{TEXT[p.data.status]}</p>
      <p className="text-sm text-muted">مبلغ: {formatTomanFromRial(p.data.payableRial)}</p>
      {p.data.refId && (
        <p className="text-sm">
          کد پیگیری: <span dir="ltr">{p.data.refId}</span>
        </p>
      )}
      <Link href={p.data.purpose === "wallet_topup" ? "/account" : "/"} className="text-brand">
        ادامه
      </Link>
    </Card>
  );
}
