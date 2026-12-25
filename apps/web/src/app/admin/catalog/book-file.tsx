"use client";

import { type FormEvent, useState } from "react";
import { api } from "@/lib/api";
import { toApiError } from "@/lib/use-api";
import { Card, ErrorText, Input, SecondaryButton } from "@/components/ui";
import { upload } from "../upload";
import type { AdminProductDetail } from "./types";

/** The book itself: a PDF/EPUB upload (up to 200 MB) or an https link, plus optional sample pages. */
export function BookFile({ productId, book, reload }: { productId: string; book: AdminProductDetail["book"]; reload: () => void }) {
  const [error, setError] = useState("");
  const [link, setLink] = useState(book?.fileUrl ?? "");
  const base = `/admin/catalog/products/${productId}`;

  async function send(e: FormEvent<HTMLFormElement>, path: string) {
    e.preventDefault();
    const formEl = e.currentTarget; // React clears currentTarget after the first await
    setError("");
    try {
      await upload(`${base}/${path}`, new FormData(formEl), "PUT");
      formEl.reset();
      reload();
    } catch (err) {
      setError(toApiError(err).message);
    }
  }

  async function saveLink(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api(`${base}/book-file`, { method: "PUT", json: { fileUrl: link.trim() } });
      reload();
    } catch (err) {
      setError(toApiError(err).message);
    }
  }

  return (
    <Card className="space-y-3">
      <h3 className="font-bold">فایل کتاب</h3>
      <p className="text-sm text-muted">{book?.fileKey ? "فایل بارگذاری شده است." : book?.fileUrl ? "از لینک بیرونی استفاده می‌شود." : "هنوز فایلی ندارد."}</p>
      <form onSubmit={(e) => send(e, "book-file")} className="flex flex-wrap items-center gap-2">
        <input type="file" name="file" accept="application/pdf,application/epub+zip,.pdf,.epub" required />
        <SecondaryButton type="submit">بارگذاری PDF یا EPUB</SecondaryButton>
      </form>
      <form onSubmit={saveLink} className="flex flex-wrap items-end gap-2">
        <div className="min-w-64 flex-1">
          <Input label="یا لینک https" dir="ltr" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" />
        </div>
        <SecondaryButton type="submit">ذخیره لینک</SecondaryButton>
      </form>
      <form onSubmit={(e) => send(e, "book-preview")} className="flex flex-wrap items-center gap-2">
        <span className="text-sm">{book?.previewKey ? "نمونه صفحات دارد." : "نمونه صفحات ندارد."}</span>
        <input type="file" name="file" accept="application/pdf,.pdf" required />
        <SecondaryButton type="submit">بارگذاری نمونه صفحات</SecondaryButton>
      </form>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
