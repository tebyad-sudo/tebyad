"use client";

import { type FormEvent, useState } from "react";
import { api } from "@/lib/api";
import { toApiError } from "@/lib/use-api";
import { Card, ErrorText, Input, SecondaryButton } from "@/components/ui";
import { upload } from "../upload";
import type { Episode } from "./types";

/** Episodes: upload an audio file (mp3/m4a/ogg, up to 300 MB) or give an https link. */
export function PodcastEpisodes({ productId, episodes, reload }: { productId: string; episodes: Episode[]; reload: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const base = `/admin/catalog/products/${productId}/episodes`;

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget; // React clears currentTarget after the first await
    setError("");
    setBusy(true);
    const form = new FormData(formEl);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) form.delete("file");
    if (!form.get("audioUrl")) form.delete("audioUrl");
    form.set("isFreePreview", form.get("isFreePreview") ? "true" : "false");
    try {
      await upload(base, form);
      formEl.reset();
      reload();
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    await api(`${base}/${id}`, { method: "DELETE" });
    reload();
  }

  return (
    <Card className="space-y-3">
      <h3 className="font-bold">قسمت‌ها</h3>
      <ol className="list-inside list-decimal space-y-1">
        {episodes.map((e) => (
          <li key={e.id} className="flex items-center justify-between gap-2">
            <span>
              {e.title}
              <span className="text-xs text-muted">
                {e.audioKey ? " · فایل" : e.audioUrl ? " · لینک" : " · بدون صدا"}
                {e.isFreePreview && " · رایگان"}
              </span>
            </span>
            <button type="button" className="text-sm text-danger" onClick={() => remove(e.id)}>
              حذف
            </button>
          </li>
        ))}
      </ol>
      <form onSubmit={add} className="grid gap-2 sm:grid-cols-2">
        <Input label="عنوان قسمت" name="title" required />
        <Input label="ترتیب" name="sortOrder" inputMode="numeric" defaultValue={String(episodes.length)} />
        <label className="block space-y-1.5 text-sm">
          <span className="text-muted">فایل صوتی</span>
          <input type="file" name="file" accept="audio/mpeg,audio/mp4,audio/ogg,.mp3,.m4a,.ogg" />
        </label>
        <Input label="یا لینک https فایل" name="audioUrl" dir="ltr" placeholder="https://" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="isFreePreview" />
          نمونه رایگان (برای همه پخش می‌شود)
        </label>
        <div className="flex items-end">
          <SecondaryButton type="submit" disabled={busy}>
            {busy ? "در حال بارگذاری…" : "افزودن قسمت"}
          </SecondaryButton>
        </div>
      </form>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
