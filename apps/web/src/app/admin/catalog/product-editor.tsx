"use client";

import { toEnglishDigits } from "@tebyad/shared";
import { type FormEvent, useState } from "react";
import { api } from "@/lib/api";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorText, Input, Loading, SecondaryButton, Select, Textarea } from "@/components/ui";
import { upload } from "../upload";
import { BookFile } from "./book-file";
import { PodcastEpisodes } from "./podcast-episodes";
import { ACCESS_MODES, type AdminProductDetail, type Kind, kindLabel } from "./types";

const toToman = (rial: string | null) => (rial === null ? "" : (BigInt(rial) / 10n).toString());
const toRial = (toman: string) => {
  const digits = toEnglishDigits(toman).replace(/[^\d]/g, "");
  return digits ? (BigInt(digits) * 10n).toString() : null;
};
/** ISO → value for <input type="datetime-local"> in the admin's own time zone. */
const toLocal = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : null);
const intOrNull = (v: string) => {
  const n = toEnglishDigits(v).replace(/[^\d]/g, "");
  return n ? Number(n) : null;
};

type Form = Record<string, string> & { published: string };

function initial(p: AdminProductDetail | null): Form {
  return {
    slug: p?.slug ?? "",
    title: p?.title ?? "",
    summary: p?.summary ?? "",
    description: p?.description ?? "",
    accessMode: p?.accessMode ?? "subscription",
    price: toToman(p?.priceRial ?? null),
    sale: toToman(p?.salePriceRial ?? null),
    saleStartsAt: toLocal(p?.saleStartsAt ?? null),
    saleEndsAt: toLocal(p?.saleEndsAt ?? null),
    accessDays: p?.accessDays ? String(p.accessDays) : "",
    sortOrder: String(p?.sortOrder ?? 0),
    published: p?.isPublished ? "1" : "",
    threshold: String(p?.course?.certificateThresholdPercent ?? 50),
    host: p?.podcast?.host ?? "",
    author: p?.book?.author ?? "",
    publisher: p?.book?.publisher ?? "",
    pages: p?.book?.pages ? String(p.book.pages) : "",
  };
}

/** Create or edit one product, its pricing, images and kind-specific content. */
export function ProductEditor({ id, kind, onDone }: { id: string | null; kind: Kind; onDone: () => void }) {
  const detail = useApi<AdminProductDetail>(id ? `/admin/catalog/products/${id}` : null);
  if (id && !detail.data) return detail.error ? <ErrorText>{detail.error.message}</ErrorText> : <Loading />;
  return <EditorBody key={id ?? "new"} product={detail.data} kind={id ? detail.data!.kind : kind} onDone={onDone} reload={detail.reload} />;
}

function EditorBody({ product, kind, onDone, reload }: { product: AdminProductDetail | null; kind: Kind; onDone: () => void; reload: () => void }) {
  const [f, setF] = useState<Form>(() => initial(product));
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const set = (k: string, v: string) => setF({ ...f, [k]: v });
  const sold = f.accessMode === "purchase" || f.accessMode === "subscription_or_purchase";

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    setMsg("");
    const body: Record<string, unknown> = {
      slug: f.slug.trim(),
      title: f.title,
      summary: f.summary || null,
      description: f.description || null,
      accessMode: f.accessMode,
      priceRial: toRial(f.price),
      salePriceRial: toRial(f.sale),
      saleStartsAt: fromLocal(f.saleStartsAt),
      saleEndsAt: fromLocal(f.saleEndsAt),
      accessDays: intOrNull(f.accessDays),
      sortOrder: Number(toEnglishDigits(f.sortOrder || "0")),
      isPublished: f.published === "1",
    };
    if (kind === "course" || kind === "channel") body.certificateThresholdPercent = intOrNull(f.threshold) ?? 50;
    if (kind === "podcast") body.host = f.host || null;
    if (kind === "book") Object.assign(body, { author: f.author || null, publisher: f.publisher || null, pages: intOrNull(f.pages) });
    try {
      if (product) {
        await api(`/admin/catalog/products/${product.id}`, { method: "PUT", json: body });
        setMsg("ذخیره شد");
        reload();
      } else {
        await api("/admin/catalog/products", { method: "POST", json: { kind, ...body } });
        onDone();
      }
    } catch (err) {
      setError(toApiError(err).message);
    }
  }

  async function act(path: string, method: "DELETE" | "POST") {
    setError("");
    try {
      await api(path, { method });
      onDone();
    } catch (err) {
      setError(toApiError(err).message);
    }
  }

  async function sendImage(e: FormEvent<HTMLFormElement>, target: "cover" | "gallery") {
    e.preventDefault();
    const formEl = e.currentTarget; // React clears currentTarget after the first await
    setError("");
    try {
      await upload(`/admin/catalog/products/${product!.id}/${target}`, new FormData(formEl));
      formEl.reset();
      reload();
    } catch (err) {
      setError(toApiError(err).message);
    }
  }

  async function removeImage(url: string) {
    await api(`/admin/catalog/products/${product!.id}/gallery`, { method: "PUT", json: { gallery: product!.gallery.filter((g) => g !== url) } });
    reload();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-bold">{product ? `ویرایش ${kindLabel(kind)}: ${product.title}` : `${kindLabel(kind)} جدید`}</h2>
        <SecondaryButton onClick={onDone}>بازگشت به فهرست</SecondaryButton>
      </div>
      <Card>
        <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
          <Input label="عنوان" required value={f.title} onChange={(e) => set("title", e.target.value)} />
          <Input label="نشانی (انگلیسی، مثل cardio-basics)" required dir="ltr" value={f.slug} onChange={(e) => set("slug", e.target.value)} />
          <div className="sm:col-span-2">
            <Input label="خلاصه یک‌خطی" value={f.summary} onChange={(e) => set("summary", e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <Textarea label="توضیحات (HTML ساده مجاز است)" rows={5} value={f.description} onChange={(e) => set("description", e.target.value)} />
          </div>
          <Select label="نوع دسترسی" value={f.accessMode} onChange={(e) => set("accessMode", e.target.value)}>
            {ACCESS_MODES.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </Select>
          <Input label={`قیمت (تومان)${sold ? "" : "، فقط برای فروش جداگانه"}`} inputMode="numeric" value={f.price} onChange={(e) => set("price", e.target.value)} />
          <Input label="قیمت با تخفیف (تومان، خالی = بدون تخفیف)" inputMode="numeric" value={f.sale} onChange={(e) => set("sale", e.target.value)} />
          <Input label="مدت دسترسی پس از خرید (روز، خالی = دائمی)" inputMode="numeric" value={f.accessDays} onChange={(e) => set("accessDays", e.target.value)} />
          <Input label="شروع تخفیف (خالی = از همین حالا)" type="datetime-local" value={f.saleStartsAt} onChange={(e) => set("saleStartsAt", e.target.value)} />
          <Input label="پایان تخفیف (خالی = بدون پایان)" type="datetime-local" value={f.saleEndsAt} onChange={(e) => set("saleEndsAt", e.target.value)} />
          <Input label="ترتیب نمایش (کوچک‌تر = بالاتر)" inputMode="numeric" value={f.sortOrder} onChange={(e) => set("sortOrder", e.target.value)} />
          {(kind === "course" || kind === "channel") && (
            <Input label="حد نصاب گواهی (درصد)" inputMode="numeric" value={f.threshold} onChange={(e) => set("threshold", e.target.value)} />
          )}
          {kind === "podcast" && <Input label="میزبان / گوینده" value={f.host} onChange={(e) => set("host", e.target.value)} />}
          {kind === "book" && (
            <>
              <Input label="نویسنده" value={f.author} onChange={(e) => set("author", e.target.value)} />
              <Input label="ناشر" value={f.publisher} onChange={(e) => set("publisher", e.target.value)} />
              <Input label="تعداد صفحات" inputMode="numeric" value={f.pages} onChange={(e) => set("pages", e.target.value)} />
            </>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={f.published === "1"} onChange={(e) => set("published", e.target.checked ? "1" : "")} />
            منتشر شود
          </label>
          <div className="flex items-end gap-2">
            <Button type="submit">{product ? "ذخیره" : "ساخت"}</Button>
          </div>
        </form>
        {msg && <p className="mt-2 text-sm text-success">{msg}</p>}
        <ErrorText>{error}</ErrorText>
      </Card>

      {product && (
        <>
          <Card className="space-y-3">
            <h3 className="font-bold">تصاویر</h3>
            <div className="flex flex-wrap items-center gap-3">
              {product.coverPath ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={product.coverPath} alt="جلد" className="h-24 rounded-xl object-cover" />
              ) : (
                <p className="text-sm text-muted">جلد ندارد</p>
              )}
              <form onSubmit={(e) => sendImage(e, "cover")} className="flex items-center gap-2">
                <input type="file" name="file" accept="image/jpeg,image/png,image/webp" required />
                <SecondaryButton type="submit">بارگذاری جلد</SecondaryButton>
              </form>
            </div>
            <div className="flex flex-wrap gap-2">
              {product.gallery.map((g) => (
                <div key={g} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={g} alt="" className="h-20 rounded-lg object-cover" />
                  <button type="button" onClick={() => removeImage(g)} className="absolute top-1 left-1 rounded bg-background/80 px-1 text-xs text-danger">
                    حذف
                  </button>
                </div>
              ))}
            </div>
            <form onSubmit={(e) => sendImage(e, "gallery")} className="flex items-center gap-2">
              <input type="file" name="file" accept="image/jpeg,image/png,image/webp" required />
              <SecondaryButton type="submit">افزودن تصویر محصول</SecondaryButton>
            </form>
          </Card>

          {kind === "podcast" && <PodcastEpisodes productId={product.id} episodes={product.episodes ?? []} reload={reload} />}
          {kind === "book" && <BookFile productId={product.id} book={product.book ?? null} reload={reload} />}
          {(kind === "course" || kind === "channel") && (
            <Card>
              <p className="text-sm">فصل‌ها، ویدیوها و آزمونک‌ها در بخش «محتوا» ← «دوره‌ها» ویرایش می‌شوند.</p>
            </Card>
          )}

          <GrantBox productId={product.id} owners={product.owners} />

          <Card className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted">حذف، محصول را از فروشگاه و خرید برمی‌دارد ولی خریداران دسترسی‌شان را نگه می‌دارند.</p>
            {product.deletedAt ? (
              <Button onClick={() => act(`/admin/catalog/products/${product.id}/restore`, "POST")}>بازگرداندن</Button>
            ) : (
              <SecondaryButton className="text-danger" onClick={() => act(`/admin/catalog/products/${product.id}`, "DELETE")}>
                حذف
              </SecondaryButton>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

function GrantBox({ productId, owners }: { productId: string; owners: number }) {
  const [userId, setUserId] = useState("");
  const [days, setDays] = useState("");
  const [msg, setMsg] = useState("");
  async function grant(e: FormEvent) {
    e.preventDefault();
    setMsg("");
    try {
      await api(`/admin/catalog/products/${productId}/grants`, { method: "POST", json: { userId: userId.trim(), days: intOrNull(days) } });
      setMsg("دسترسی داده شد");
    } catch (err) {
      setMsg(toApiError(err).message);
    }
  }
  return (
    <Card className="space-y-2">
      <h3 className="font-bold">دسترسی دستی ({owners} نفر دسترسی دارند)</h3>
      <form onSubmit={grant} className="grid gap-2 sm:grid-cols-3">
        <Input label="شناسه کاربر (از بخش کاربران)" dir="ltr" required value={userId} onChange={(e) => setUserId(e.target.value)} />
        <Input label="مدت (روز، خالی = دائمی)" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
        <div className="flex items-end">
          <SecondaryButton type="submit">دادن دسترسی</SecondaryButton>
        </div>
      </form>
      {msg && <p className="text-sm">{msg}</p>}
    </Card>
  );
}
