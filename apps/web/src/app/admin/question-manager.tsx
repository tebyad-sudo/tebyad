"use client";

import { useState, type FormEvent } from "react";
import { toEnglishDigits } from "@tebyad/shared";
import { api } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Button, Card, ErrorText, Input, SecondaryButton, Select } from "@/components/ui";
import { Pager, plainText, useMessage } from "./content-helpers";
import { RichEditor } from "./rich-editor";
import { upload } from "./upload";

interface Exam { id: string; title: string; isPublished: boolean; [field: string]: unknown }
interface Lesson { id: string; title: string }
interface Question {
  id: string;
  source: "national" | "authored";
  examId: string | null;
  positionInExam: number | null;
  lessonId: string | null;
  year: number | null;
  difficulty: number | null;
  topic: string | null;
  stemHtml: string;
  explanationHtml: string | null;
  isPublished: boolean;
}
interface FullQuestion extends Question { options: { bodyHtml: string; isCorrect: boolean }[] }

const PAGE_SIZE = 20;
const EXAM_FIELDS = ["title", "source", "category", "year", "period", "topicLessonId", "pointsPerQuestion", "passScore", "passPercent"] as const;

/** Questions of an exam or of the bank: find, edit, publish, remove. */
export function QuestionManager() {
  const exams = useApi<Exam[]>("/admin/exams");
  const [filter, setFilter] = useState({ examId: "", q: "" });
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<FullQuestion | null>(null);
  const m = useMessage();
  const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  for (const [k, v] of Object.entries(filter)) if (v) query.set(k, v);
  const list = useApi<{ items: Question[]; total: number }>(`/admin/questions?${query}`);
  const exam = exams.data?.find((x) => x.id === filter.examId);

  async function run(work: () => Promise<string>) {
    try {
      m.ok(await work());
      list.reload();
      exams.reload();
    } catch (e) {
      m.fail(e);
    }
  }
  const publish = (target: { ids: string[] } | { examId: string }, isPublished: boolean) =>
    run(async () => {
      const r = await api<{ changed: number }>("/admin/questions/status", { method: "POST", json: { ...target, isPublished } });
      return `${formatNumber(r.changed)} سؤال ${isPublished ? "منتشر شد" : "از انتشار خارج شد"}.`;
    });
  const publishExam = (x: Exam) =>
    run(async () => {
      await api(`/admin/exams/${x.id}`, { method: "PUT", json: { ...Object.fromEntries(EXAM_FIELDS.map((k) => [k, x[k]])), isPublished: !x.isPublished } });
      return x.isPublished ? "آزمون از انتشار خارج شد." : "آزمون منتشر شد.";
    });

  if (editing) {
    return (
      <QuestionEditor
        key={editing.id}
        question={editing}
        onClose={() => {
          setEditing(null);
          list.reload();
        }}
      />
    );
  }

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">سؤال‌ها {list.data && <span className="text-sm font-normal text-muted">({formatNumber(list.data.total)})</span>}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="آزمون" value={filter.examId} onChange={(e) => { setFilter({ ...filter, examId: e.target.value }); setPage(1); }}>
          <option value="">همه سؤال‌ها</option>
          {exams.data?.map((x) => (
            <option key={x.id} value={x.id}>
              {x.title}
              {x.isPublished ? "" : " (منتشرنشده)"}
            </option>
          ))}
        </Select>
        <Input label="جستجو در متن سؤال" value={filter.q} onChange={(e) => { setFilter({ ...filter, q: e.target.value }); setPage(1); }} />
      </div>
      {exam && (
        <div className="flex flex-wrap gap-4 text-sm text-brand">
          <button type="button" onClick={() => void publishExam(exam)}>{exam.isPublished ? "خارج کردن آزمون از انتشار" : "انتشار آزمون"}</button>
          <button type="button" onClick={() => void publish({ examId: exam.id }, true)}>انتشار همه سؤال‌های آزمون</button>
          <button type="button" onClick={() => void publish({ examId: exam.id }, false)}>خارج کردن همه سؤال‌ها از انتشار</button>
        </div>
      )}
      {m.node}
      <ErrorText>{list.error?.message}</ErrorText>
      <ul className="divide-y divide-border text-sm">
        {list.data?.items.map((q) => (
          <li key={q.id} className="flex items-center gap-3 py-2">
            <button
              type="button"
              className="min-w-0 flex-1 truncate text-start hover:text-brand"
              onClick={() => void api<FullQuestion>(`/admin/questions/${q.id}`).then(setEditing, m.fail)}
            >
              {q.positionInExam !== null && `${formatNumber(q.positionInExam)}. `}
              {plainText(q.stemHtml).slice(0, 140) || "سؤال تصویری"}
            </button>
            <button type="button" className={q.isPublished ? "text-muted" : "text-brand"} onClick={() => void publish({ ids: [q.id] }, !q.isPublished)}>
              {q.isPublished ? "عدم انتشار" : "انتشار"}
            </button>
          </li>
        ))}
        {list.data?.items.length === 0 && <li className="py-2 text-muted">سؤالی پیدا نشد.</li>}
      </ul>
      <Pager page={page} pages={Math.ceil((list.data?.total ?? 0) / PAGE_SIZE)} onPage={setPage} />
    </Card>
  );
}

function QuestionEditor({ question: q, onClose }: { question: FullQuestion; onClose: () => void }) {
  const lessons = useApi<{ lessons: Lesson[] }>("/exams/builder-options");
  const [f, setF] = useState({
    lessonId: q.lessonId ?? "",
    topic: q.topic ?? "",
    year: q.year?.toString() ?? "",
    difficulty: q.difficulty?.toString() ?? "",
    stemHtml: q.stemHtml,
    explanationHtml: q.explanationHtml ?? "",
    isPublished: q.isPublished,
  });
  const [options, setOptions] = useState(() => q.options.map((o, key) => ({ ...o, key })));
  const [nextKey, setNextKey] = useState(q.options.length);
  const [confirming, setConfirming] = useState(false);
  const m = useMessage();
  const number = (s: string) => (s.trim() ? Number(toEnglishDigits(s.trim())) : null);

  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      await api(`/admin/questions/${q.id}`, {
        method: "PUT",
        json: {
          source: q.source,
          examId: q.examId,
          positionInExam: q.positionInExam,
          lessonId: f.lessonId || null,
          topic: f.topic.trim() || null,
          year: number(f.year),
          difficulty: number(f.difficulty),
          stemHtml: f.stemHtml,
          explanationHtml: plainText(f.explanationHtml) || f.explanationHtml.includes("<img") ? f.explanationHtml : null,
          isPublished: f.isPublished,
          options: options.map(({ bodyHtml, isCorrect }) => ({ bodyHtml, isCorrect })),
        },
      });
      m.ok("سؤال ذخیره شد.");
    } catch (err) {
      m.fail(err);
    }
  }

  async function remove() {
    if (!confirming) return setConfirming(true);
    try {
      await api(`/admin/questions/${q.id}`, { method: "DELETE" });
      onClose();
    } catch (err) {
      setConfirming(false);
      m.fail(err);
    }
  }

  return (
    <Card>
      <form onSubmit={save} className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-bold">ویرایش سؤال {q.positionInExam !== null && formatNumber(q.positionInExam)}</h2>
          <button type="button" className="text-sm text-brand" onClick={onClose}>بازگشت به فهرست</button>
        </div>
        <RichEditor label="صورت سؤال" initial={q.stemHtml} onChange={(stemHtml) => setF((x) => ({ ...x, stemHtml }))} />
        <fieldset className="space-y-2">
          <legend className="text-sm text-muted">گزینه‌ها (دایره کنار گزینه صحیح را پر کنید)</legend>
          {options.map((o, i) => (
            <div key={o.key} className="flex items-end gap-2">
              <input
                type="radio"
                name="correct"
                aria-label={`گزینه ${formatNumber(i + 1)} صحیح است`}
                className="mb-4"
                checked={o.isCorrect}
                onChange={() => setOptions(options.map((x) => ({ ...x, isCorrect: x.key === o.key })))}
              />
              <div className="flex-1">
                <RichEditor small label={`گزینه ${formatNumber(i + 1)}`} initial={o.bodyHtml} onChange={(bodyHtml) => setOptions((all) => all.map((x) => (x.key === o.key ? { ...x, bodyHtml } : x)))} />
              </div>
              {options.length > 2 && (
                <button type="button" className="mb-3 text-sm text-danger" onClick={() => setOptions(options.filter((x) => x.key !== o.key))}>حذف</button>
              )}
            </div>
          ))}
          {options.length < 8 && (
            <button
              type="button"
              className="text-sm text-brand"
              onClick={() => {
                setOptions([...options, { bodyHtml: "", isCorrect: false, key: nextKey }]);
                setNextKey(nextKey + 1);
              }}
            >
              افزودن گزینه
            </button>
          )}
        </fieldset>
        <RichEditor label="پاسخ تشریحی" initial={q.explanationHtml ?? ""} onChange={(explanationHtml) => setF((x) => ({ ...x, explanationHtml }))} />
        <div className="grid gap-3 sm:grid-cols-4">
          <Select label="درس" value={f.lessonId} onChange={(e) => setF({ ...f, lessonId: e.target.value })}>
            <option value="">—</option>
            {lessons.data?.lessons.map((l) => (
              <option key={l.id} value={l.id}>
                {l.title}
              </option>
            ))}
          </Select>
          <Input label="مبحث" value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })} />
          <Input label="سال" inputMode="numeric" value={f.year} onChange={(e) => setF({ ...f, year: e.target.value })} />
          <Input label="سختی (۱ تا ۵)" inputMode="numeric" value={f.difficulty} onChange={(e) => setF({ ...f, difficulty: e.target.value })} />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={f.isPublished} onChange={(e) => setF({ ...f, isPublished: e.target.checked })} />
          منتشر شود
        </label>
        <div className="flex gap-2">
          <Button type="submit">ذخیره</Button>
          <SecondaryButton type="button" className="text-danger" onClick={() => void remove()}>
            {confirming ? "مطمئن هستید؟ حذف شود" : "حذف سؤال"}
          </SecondaryButton>
        </div>
        {m.node}
      </form>
    </Card>
  );
}

interface WordProblem { number: number | null; order: number; text: string; message: string; skipped: boolean }
interface WordResult { found: number; valid: number; imported: number; existing: number; notes: string[]; problems: WordProblem[]; dryRun: boolean }

/** Exam questions from Word: check first, then import the complete ones; the rest are listed to fix in the file. */
export function QuestionWordImport() {
  const exams = useApi<Exam[]>("/admin/exams");
  const [result, setResult] = useState<WordResult | null>(null);
  const [busy, setBusy] = useState(false);
  const m = useMessage();

  async function send(form: HTMLFormElement, dryRun: boolean) {
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    if (!data.get("examId")) data.delete("examId");
    data.set("dryRun", String(dryRun));
    setBusy(true);
    setResult(null);
    try {
      const r = await upload<WordResult>("/admin/questions/import-word", data);
      setResult(r);
      m.ok(
        r.dryRun
          ? `${formatNumber(r.found)} سؤال پیدا شد و ${formatNumber(r.valid)} سؤال آماده ورود است.`
          : `${formatNumber(r.imported)} سؤال وارد شد (منتشرنشده). بعد از بازبینی، از فهرست بالا منتشر کنید.`,
      );
    } catch (e) {
      m.fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">ورود سؤال از Word</h2>
      <p className="text-xs text-muted">
        هر سؤال با «سؤال ۱» یا «۱-» و گزینه‌ها با «الف)» تا «د)» شروع شوند و پاسخ صحیح نوشته شده باشد. سؤال‌های ناقص وارد نمی‌شوند و با دلیل فهرست می‌شوند؛ فایل را اصلاح و دوباره وارد کنید، سؤال‌های قبلی تکراری نمی‌شوند.
      </p>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send(e.currentTarget, false);
        }}
      >
        <Select label="آزمون" name="examId" defaultValue="">
          <option value="">بدون آزمون (بانک سؤال)</option>
          {exams.data?.map((x) => (
            <option key={x.id} value={x.id}>
              {x.title}
            </option>
          ))}
        </Select>
        <input type="file" name="file" accept=".docx" aria-label="فایل Word سؤال‌ها" required />
        <div className="flex gap-2">
          <SecondaryButton type="button" disabled={busy} onClick={(e) => void send(e.currentTarget.form!, true)}>بررسی فایل</SecondaryButton>
          <Button type="submit" disabled={busy}>ورود</Button>
        </div>
      </form>
      {m.node}
      {result && result.existing > 0 && <p className="text-sm">{formatNumber(result.existing)} سؤال از قبل در این آزمون بود و دوباره وارد نشد.</p>}
      {result && (result.notes.length > 0 || result.problems.length > 0) && (
        <ul className="max-h-72 space-y-1 overflow-auto text-sm">
          {result.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
          {[...result.problems]
            .sort((a, b) => Number(b.skipped) - Number(a.skipped) || a.order - b.order)
            .map((p) => (
              <li key={`${p.order}-${p.skipped}`} className={p.skipped ? "text-danger" : "text-muted"}>
                سؤال {formatNumber(p.number ?? p.order)} {p.skipped ? "(وارد نشد)" : "(بازبینی شود)"}: {p.message}
              </li>
            ))}
        </ul>
      )}
    </Card>
  );
}
