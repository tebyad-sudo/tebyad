"use client";

import { useState, type FormEvent } from "react";
import { ApiError } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, Select, Input } from "@/components/ui";
import { upload } from "./upload";

interface RowError { row: number; message: string }
interface Result { imported: number; valid: number; dryRun: boolean }

/** Shared form: check first (dry run), then import. Row errors are listed with their Excel row number. */
function ExcelForm({ path, title, help, children }: { path: string; title: string; help: string; children: React.ReactNode }) {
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
      setMsg(r.dryRun ? `${formatNumber(r.valid)} ردیف سالم است؛ حالا «ورود» را بزنید.` : `${formatNumber(r.imported)} ردیف وارد شد.`);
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
      help="ستون‌ها: رو، پشت، فصل (اختیاری)، شناسه (اختیاری؛ برای به‌روزرسانی همان کارت در ورود بعدی). دک جدید منتشرنشده ساخته می‌شود."
    >
      <Select label="دک" name="deckId" defaultValue="">
        <option value="">دک جدید</option>
        {decks.data?.map((d) => (
          <option key={d.id} value={d.id}>افزودن به: {d.title}</option>
        ))}
      </Select>
      <Input label="عنوان دک جدید" name="title" />
    </ExcelForm>
  );
}
