"use client";

import { useEffect } from "react";
import { Button, Card } from "@/components/ui";
import { reportClientError } from "@/lib/report-error";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => reportClientError(error, error.digest), [error]);
  return (
    <Card className="space-y-3 text-center">
      <h1 className="text-lg font-bold">مشکلی پیش آمد</h1>
      <p className="text-sm text-muted">این خطا ثبت شد. دوباره تلاش کنید؛ اگر تکرار شد به پشتیبانی خبر دهید.</p>
      <Button onClick={() => reset()}>تلاش دوباره</Button>
    </Card>
  );
}
