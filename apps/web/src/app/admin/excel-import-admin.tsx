"use client";

import { useState, type FormEvent } from "react";
import { ApiError, type CategoryNode } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, Select, Input } from "@/components/ui";
import { flatten } from "./content-helpers";
import { upload } from "./upload";

interface RowError { row: number; message: string }
interface Result { imported: number; valid: number; dryRun: boolean; skipped?: RowError[] }

const rowsText = (r: Result) => (r.dryRun ? `${formatNumber(r.valid)} ردیف سالم است؛ حالا «ورود» را بزنید.` : `${formatNumber(r.imported)} ردیف وارد شد.`);

/** Shared form: check first (dry run), then import. Row errors are listed with their Excel row number. */
function ExcelForm<R>({ path, title, help, children, describe }: { path: string; title: string; help: string; children: React.ReactNode; describe?: (r: R) => string }) {
  const [msg, setMsg] = useState<string>("");
  const [errors, setErrors] = useState<RowError[]>([]);
  const [busy, setBusy] = useState(false);

  async function send(e: FormEvent<HTMLFormElement>, dryRun: boolean) {
    e.preventDefault();
    const form = new FormData(e.currentTarget.form ?? (e.currentTarget as unknown as HTMLFormElement));
    for (const [k, v] of [...form.entries()]) if (v === "") form.delete(k);
    form.set("dryRun", String(dryRun));
    setBusy(true);
    setMsg("");
    setErrors([]);
    try {
      const r = await upload<Result>(path, form);
      setMsg(describe ? describe(r as unknown as R) : rowsText(r));
      if (Array.isArray(r.skipped)) setErrors(r.skipped);
    } catch (err) {
      const a = toApiError(err);
      setMsg(a.message);
      if (a instanceof ApiError && Array.isArray(a.body.errors)) setErrors(a.body.errors as RowError[]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">{title}</h2>
      <p className="text-xs text-muted">{help}</p>
      <form className="space-y-3" onSubmit={(e) => void send(e, false)}>
        {children}
        <input type="file" name="file" accept=".xlsx" required />
        <div className="flex gap-2">
          <Button type="button" disabled={busy} className="bg-surface text-foreground border border-border" onClick={(e) => void send(e as unknown as FormEvent<HTMLFormElement>, true)}>
            بررسی فایل
          </Button>
          <Button type="submit" disabled={busy}>ورود</Button>
        </div>
      </form>
      {msg && <p className="text-sm">{msg}</p>}
      {errors.length > 0 && (
        <ul className="max-h-48 overflow-auto text-sm text-danger">
          {errors.map((e) => (
            <li key={`${e.row}-${e.message}`}>ردیف {formatNumber(e.row)}: {e.message}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** ADM-01: questions from Excel. */
export function QuestionExcelImport() {
  const exams = useApi<{ id: string; title: string }[]>("/admin/exams");
  return (
    <ExcelForm
      path="/admin/questions/import-excel"
      title="ورود سؤال از اکسل"
      help="ستون‌ها: سوال، گزینه۱ تا گزینه۶ (دست‌کم دو گزینه)، پاسخ (شماره گزینه صحیح)، پاسخ تشریحی، سال، سختی (۱ تا ۵)، منبع (کشوری یا تألیفی). اگر ردیفی خطا داشته باشد هیچ سؤالی وارد نمی‌شود."
    >
      <Select label="آزمون (اختیاری، ترتیب ردیف‌ها حفظ می‌شود)" name="examId" defaultValue="">
        <option value="">بدون آزمون (بانک سؤال)</option>
        {exams.data?.map((x) => (
          <option key={x.id} value={x.id}>{x.title}</option>
        ))}
      </Select>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="isPublished" value="true" /> بلافاصله منتشر شود
      </label>
    </ExcelForm>
  );
}

/** ADM-01: flashcards from Excel. */
export function FlashcardExcelImport() {
  const decks = useApi<{ id: string; title: string }[]>("/admin/flashcards/decks");
  return (
    <ExcelForm
      path="/admin/flashcards/import-excel"
      title="ورود فلش‌کارت از اکسل"
      help="ستون‌ها: رو، پشت، فصل (اختیاری)، شناسه (اختیاری؛ برای به‌روزرسانی همان کارت در ورود بعدی). اگر فایل سرستون نداشته باشد، ستون اول روی کارت، دوم پشت کارت و سوم فصل است. دک جدید منتشرنشده ساخته می‌شود."
    >
      <Select label="دک" name="deckId" defaultValue="">
        <option value="">دک جدید</option>
        {decks.data?.map((d) => (
          <option key={d.id} value={d.id}>افزودن به: {d.title}</option>
        ))}
      </Select>
      <Input label="عنوان دک جدید" name="title" />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="skipInvalid" value="true" /> ردیف‌های ناقص کنار گذاشته شوند و بقیه وارد شوند
      </label>
    </ExcelForm>
  );
}

interface DictionaryResult { created: number; updated: number; skipped: number; merged: number; dryRun: boolean }

/** Medical dictionary: one term per row; rows with the same term become one entry. */
export function DictionaryExcelImport() {
  const cats = useApi<CategoryNode[]>("/clinical/categories");
  return (
    <ExcelForm<DictionaryResult>
      path="/admin/clinical/articles/import-excel"
      title="ورود دیکشنری از اکسل"
      help="ستون‌ها: عنوان، خلاصه، توضیحات، کلمات کلیدی (اختیاری). هر ردیف یک واژه است و ردیف‌های هم‌عنوان یکی می‌شوند. حداکثر ۵۰۰۰ ردیف در هر فایل؛ واژه‌ها پیش‌نویس ذخیره می‌شوند."
      describe={(r) =>
        `${r.dryRun ? "بررسی شد" : "وارد شد"}: ${formatNumber(r.created)} واژه جدید، ${formatNumber(r.updated)} به‌روزرسانی، ${formatNumber(r.skipped)} ردشده (از قبل موجود)، ${formatNumber(r.merged)} ردیف هم‌عنوان ادغام‌شده.${r.dryRun ? " حالا «ورود» را بزنید." : ""}`
      }
    >
      <Select label="دسته" name="categoryId" required>
        {flatten(cats.data ?? []).map((c) => (
          <option key={c.id} value={c.id}>{c.label}</option>
        ))}
      </Select>
      <Select label="اگر واژه‌ای از قبل بود" name="onDuplicate" defaultValue="skip">
        <option value="skip">رد شود</option>
        <option value="update">به‌روز شود (نسخه جدید)</option>
      </Select>
    </ExcelForm>
  );
}
