"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, Card, ErrorCard, ErrorText, Html, Input, Loading } from "@/components/ui";
import { api } from "@/lib/api";
import { ACCESS_LABEL, openHref, type ProductDetail, saleCountdown } from "@/lib/catalog";
import { formatDateTime, formatNumber, formatTomanFromRial } from "@/lib/format";
import { newIdempotencyKey, toApiError, useApi } from "@/lib/use-api";

interface CheckoutResult { paymentId: string; redirectUrl: string | null }

const duration = (s: number | null) => (!s ? "" : s < 60 ? `${formatNumber(s)} ثانیه` : `${formatNumber(Math.round(s / 60))} دقیقه`);

/** Product page: cover, gallery, price, access state, buy, and the content itself (audio, book). */
export function ProductView({ slug }: { slug: string }) {
  const item = useApi<ProductDetail>(`/catalog/item/${slug}`);
  if (item.error) return <ErrorCard error={item.error} />;
  if (!item.data) return <Loading />;
  const p = item.data;
  const open = openHref(p);
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 sm:flex-row">
        {p.coverUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.coverUrl} alt={`جلد ${p.title}`} className="h-48 w-full rounded-2xl object-cover sm:w-48" />
        )}
        <div className="space-y-2">
          <h1 className="text-xl font-bold">{p.title}</h1>
          {p.summary && <p className="text-muted">{p.summary}</p>}
          {p.book?.author && <p className="text-sm">نویسنده: {p.book.author}{p.book.publisher && ` · ناشر: ${p.book.publisher}`}{p.book.pages && ` · ${formatNumber(p.book.pages)} صفحه`}</p>}
          {p.podcast?.host && <p className="text-sm">میزبان: {p.podcast.host}</p>}
          <AccessBox p={p} />
          {p.access.canUse && open && (
            <Link href={open} className="inline-block rounded-xl bg-brand px-4 py-2 text-brand-contrast">
              ورود به محتوا
            </Link>
          )}
        </div>
      </div>

      {p.gallery.length > 0 && (
        <div className="flex gap-2 overflow-x-auto">
          {p.gallery.map((g) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={g} src={g} alt="" loading="lazy" className="h-32 rounded-xl object-cover" />
          ))}
        </div>
      )}

      {p.description && (
        <Card>
          <Html html={p.description} />
        </Card>
      )}

      {p.podcast && (
        <Card className="space-y-3">
          <h2 className="font-bold">قسمت‌ها</h2>
          {p.podcast.episodes.length === 0 && <p className="text-muted">هنوز قسمتی منتشر نشده است.</p>}
          <ol className="space-y-3">
            {p.podcast.episodes.map((e, i) => (
              <li key={e.id} className="space-y-1">
                <p className="font-medium">
                  {formatNumber(i + 1)}. {e.title}
                  <span className="text-xs text-muted">
                    {e.durationSeconds ? ` · ${duration(e.durationSeconds)}` : ""}
                    {e.isFreePreview && " · رایگان"}
                  </span>
                </p>
                {e.descriptionHtml && <Html html={e.descriptionHtml} className="text-sm" />}
                {e.audio ? <audio controls preload="none" src={e.audio.url} className="w-full" /> : <p className="text-xs text-muted">برای شنیدن، اشتراک یا خرید لازم است.</p>}
              </li>
            ))}
          </ol>
        </Card>
      )}

      {p.book && (
        <Card className="space-y-2">
          <h2 className="font-bold">خواندن کتاب</h2>
          {p.book.file ? (
            <a href={p.book.file.url} target="_blank" rel="noopener" className="inline-block rounded-xl bg-brand px-4 py-2 text-brand-contrast">
              باز کردن کتاب
            </a>
          ) : (
            <p className="text-sm text-muted">{p.access.canUse ? "فایل کتاب هنوز بارگذاری نشده است." : "برای خواندن، اشتراک یا خرید لازم است."}</p>
          )}
          {p.book.preview && (
            <a href={p.book.preview.url} target="_blank" rel="noopener" className="ms-3 text-sm text-brand">
              نمونه صفحات
            </a>
          )}
        </Card>
      )}
    </div>
  );
}

function AccessBox({ p }: { p: ProductDetail }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const wallet = useApi<{ balanceRial: string }>(p.price && !p.access.canUse ? "/me/wallet" : null);

  async function buy(useWallet: boolean) {
    setBusy(true);
    setError("");
    try {
      const res = await api<CheckoutResult>("/payments/checkout", {
        method: "POST",
        headers: { "Idempotency-Key": newIdempotencyKey() },
        json: { purpose: "product", productId: p.id, useWallet, discountCode: code.trim() || undefined },
      });
      window.location.assign(res.redirectUrl ?? `/payments/result?id=${res.paymentId}`);
    } catch (e) {
      setError(toApiError(e).message);
      setBusy(false);
    }
  }

  const a = p.access;
  const badge = a.reason === "free" ? "رایگان" : a.reason === "subscription" ? "با اشتراک شما باز است" : a.reason === "owned" ? (a.endsAt ? `خریده‌اید، تا ${formatDateTime(a.endsAt)}` : "خریده‌اید") : ACCESS_LABEL[p.accessMode];
  const renewable = a.reason === "owned" && a.endsAt !== null;
  const canBuy = p.price && (!a.canUse || renewable);
  const enough = wallet.data && p.price ? BigInt(wallet.data.balanceRial) >= BigInt(p.price.payableRial) : false;
  return (
    <div className="space-y-2">
      <p className="text-sm">
        <span className={`rounded-md px-2 py-0.5 ${a.canUse ? "bg-success/10 text-success" : "bg-brand/10 text-brand"}`}>{badge}</span>
      </p>
      {p.price && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-lg font-bold">{formatTomanFromRial(p.price.payableRial)}</span>
          {p.price.onSale && <s className="text-sm text-muted">{formatTomanFromRial(p.price.listRial)}</s>}
          {p.price.onSale && p.price.saleEndsAt && <span className="text-xs text-danger">تخفیف تا {saleCountdown(p.price.saleEndsAt)}</span>}
          {p.accessDays && <span className="text-xs text-muted">دسترسی {formatNumber(p.accessDays)} روزه</span>}
        </div>
      )}
      {!a.canUse && (p.accessMode === "subscription" || p.accessMode === "subscription_or_purchase") && (
        <Link href="/plans" className="text-sm text-brand">
          خرید اشتراک
        </Link>
      )}
      {canBuy && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-40">
            <Input label="کد تخفیف" dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} />
          </div>
          <Button disabled={busy} onClick={() => void buy(false)}>
            {renewable ? "تمدید" : "خرید"}
          </Button>
          {enough && (
            <button className="text-sm text-brand disabled:opacity-50" disabled={busy} onClick={() => void buy(true)}>
              پرداخت از کیف پول
            </button>
          )}
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
