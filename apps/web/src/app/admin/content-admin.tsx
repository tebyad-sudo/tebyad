"use client";

import { useState, type FormEvent } from "react";
import { toEnglishDigits } from "@tebyad/shared";
import { api, type CategoryNode } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorText, Input, Select, Textarea } from "@/components/ui";
import { upload } from "./upload";
import { CalculatorsAdmin } from "./calculators-admin";
import { ClinicalMediaAdmin, SearchGaps } from "./clinical-media-admin";
import { ExplanationMediaAdmin } from "./explanation-media-admin";
import { FlashcardExcelImport, QuestionExcelImport } from "./excel-import-admin";

function flatten(nodes: CategoryNode[], depth = 0): { id: string; label: string }[] {
  return nodes.flatMap((n) => [{ id: n.id, label: `${"— ".repeat(depth)}${n.title}` }, ...flatten(n.children, depth + 1)]);
}

export function ContentAdmin() {
  return (
    <div className="space-y-4">
      <WordImport />
      <WordBulkImport />
      <ClinicalMediaAdmin />
      <SearchGaps />
      <ExamForm />
      <QuestionForm />
      <QuestionExcelImport />
      <ExplanationMediaAdmin />
      <AnkiImport />
      <FlashcardExcelImport />
      <CourseForm />
      <CalculatorsAdmin />
    </div>
  );
}

function useMessage() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const node = msg ? <p className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>{msg.text}</p> : null;
  return { node, ok: (text: string) => setMsg({ ok: true, text }), fail: (e: unknown) => setMsg({ ok: false, text: toApiError(e).message }) };
}

/** Clinical article from Word (h1/h2 → sections). Saved as draft; publish after review. */
function WordImport() {
  const cats = useApi<CategoryNode[]>("/clinical/categories");
  const m = useMessage();
  const [lastId, setLastId] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      const r = await upload<{ article: { id: string; title: string }; warnings: string[] }>("/admin/clinical/articles/import-docx", new FormData(e.currentTarget));
      setLastId(r.article.id);
      m.ok(`«${r.article.title}» به‌صورت پیش‌نویس ذخیره شد.${r.warnings.length ? ` هشدار: ${r.warnings.join("، ")}` : ""}`);
    } catch (err) {
      m.fail(err);
    }
  }

  async function publish() {
    try {
      await api(`/admin/clinical/articles/${lastId}/status`, { method: "POST", json: { status: "published" } });
      m.ok("منتشر شد.");
    } catch (err) {
      m.fail(err);
    }
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-3">
        <h2 className="font-bold">ورود مقاله بالینی از Word</h2>
        <Select label="دسته" name="categoryId" required>
          {flatten(cats.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </Select>
        <input type="file" name="file" accept=".docx" required />
        <div className="flex gap-2">
          <Button type="submit">بارگذاری</Button>
          {lastId && (
            <Button type="button" onClick={() => void publish()}>
              انتشار
            </Button>
          )}
        </div>
        {m.node}
      </form>
    </Card>
  );
}

/**
 * Bulk Word import (DEC-084): any number of files, sent 20 per request; one category,
 * all as drafts. Pictures, tables and equations are kept. Same-title files are skipped
 * unless "update" is chosen.
 */
const BULK_BATCH = 20;
function WordBulkImport() {
  const cats = useApi<CategoryNode[]>("/clinical/categories");
  const [state, setState] = useState<{ done: number; total: number; created: number; updated: number; skipped: number; failed: string[]; warnings: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const m = useMessage();

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const files = (form.getAll("files") as File[]).filter((f) => f.size > 0);
    if (files.length === 0) return;
    setBusy(true);
    const s = { done: 0, total: files.length, created: 0, updated: 0, skipped: 0, failed: [] as string[], warnings: 0 };
    setState({ ...s });
    try {
      for (let i = 0; i < files.length; i += BULK_BATCH) {
        const batch = new FormData();
        batch.set("categoryId", String(form.get("categoryId")));
        batch.set("onDuplicate", String(form.get("onDuplicate")));
        for (const f of files.slice(i, i + BULK_BATCH)) batch.append("files", f);
        const r = await upload<{ created: number; updated: number; skipped: number; results: { file: string; status: string; error?: string; warnings: string[] }[] }>(
          "/admin/clinical/articles/import-docx-bulk",
          batch,
        );
        s.done += Math.min(BULK_BATCH, files.length - i);
        s.created += r.created;
        s.updated += r.updated;
        s.skipped += r.skipped;
        s.failed.push(...r.results.filter((x) => x.status === "failed").map((x) => `${x.file}: ${x.error ?? ""}`));
        s.warnings += r.results.filter((x) => x.status !== "failed" && x.warnings.length > 0).length;
        setState({ ...s, failed: [...s.failed] });
      }
      m.ok("تمام شد. مطالب به‌صورت پیش‌نویس ذخیره شدند؛ پس از بازبینی منتشر کنید.");
    } catch (err) {
      m.fail(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-3">
        <h2 className="font-bold">ورود گروهی فایل‌های Word بالینی</h2>
        <p className="text-sm text-muted">هر فایل یک مطلب است. تصویر، جدول و فرمول حفظ می‌شود؛ تصویرهای EMF/WMF را پیش از ورود به PNG تبدیل کنید.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="دسته" name="categoryId" required>
            {flatten(cats.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
          <Select label="اگر مطلبی با همین عنوان بود" name="onDuplicate" defaultValue="skip">
            <option value="skip">رد شود</option>
            <option value="update">به‌روز شود (نسخه جدید)</option>
          </Select>
        </div>
        <input type="file" name="files" accept=".docx" multiple required />
        <Button type="submit" disabled={busy}>
          {busy ? "در حال بارگذاری…" : "شروع ورود"}
        </Button>
        {state && (
          <div className="space-y-1 text-sm" aria-live="polite">
            <progress className="w-full" max={state.total} value={state.done} />
            <p>
              {formatNumber(state.done)} از {formatNumber(state.total)} فایل — جدید {formatNumber(state.created)}، به‌روز {formatNumber(state.updated)}، ردشده {formatNumber(state.skipped)}، خطا{" "}
              {formatNumber(state.failed.length)}، با هشدار {formatNumber(state.warnings)}
            </p>
            {state.failed.length > 0 && (
              <ul className="max-h-40 list-inside list-disc overflow-auto text-danger">
                {state.failed.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {m.node}
      </form>
    </Card>
  );
}

interface Exam { id: string; title: string }

/** New exam; the pass mark is a percent of the total score (DEC-082), empty = panel default. */
function ExamForm() {
  const m = useMessage();
  const lessons = useApi<{ lessons: Lesson[] }>("/exams/builder-options");
  const empty = { title: "", source: "national", category: "residency", year: "", period: "", topic: "", points: "3", passPercent: "", publish: false };
  const [f, setF] = useState(empty);
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await api("/admin/exams", {
        method: "POST",
        json: {
          title: f.title,
          source: f.source,
          category: f.category,
          year: f.year ? Number(toEnglishDigits(f.year)) : null,
          period: f.period ? Number(toEnglishDigits(f.period)) : null,
          topicLessonId: f.topic || null,
          pointsPerQuestion: Number(toEnglishDigits(f.points || "3")),
          passPercent: f.passPercent ? Number(toEnglishDigits(f.passPercent)) : null,
          isPublished: f.publish,
        },
      });
      setF(empty);
      m.ok("آزمون ساخته شد.");
    } catch (err) {
      m.fail(err);
    }
  }
  return (
    <Card>
      <form onSubmit={submit} className="space-y-3">
        <h2 className="font-bold">آزمون جدید</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Input label="عنوان" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required />
          <Select label="نوع" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
            <option value="national">آزمون سراسری/دوره‌ای</option>
            <option value="authored">تألیفی</option>
          </Select>
          <Select label="دسته" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
            <option value="residency">دستیاری</option>
            <option value="basic_sciences">علوم پایه</option>
            <option value="pre_internship">پره‌انترنی</option>
            <option value="clinical_competency">صلاحیت بالینی</option>
            <option value="employment">استخدامی</option>
            <option value="other">سایر</option>
          </Select>
          <Input label="سال" inputMode="numeric" value={f.year} onChange={(e) => setF({ ...f, year: e.target.value })} />
          {f.source === "national" ? (
            <Input label="دوره (مثلاً ۵۳)" inputMode="numeric" value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })} />
          ) : (
            <Select label="مبحث" value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })}>
              <option value="">—</option>
              {lessons.data?.lessons.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}
                </option>
              ))}
            </Select>
          )}
          <Input label="نمره هر سؤال" inputMode="numeric" value={f.points} onChange={(e) => setF({ ...f, points: e.target.value })} />
          <Input label="حد قبولی (درصد کل نمره، خالی = پیش‌فرض پنل)" inputMode="numeric" value={f.passPercent} onChange={(e) => setF({ ...f, passPercent: e.target.value })} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={f.publish} onChange={(e) => setF({ ...f, publish: e.target.checked })} />
            منتشر شود
          </label>
        </div>
        <Button type="submit">ساخت آزمون</Button>
        {m.node}
      </form>
    </Card>
  );
}
interface Lesson { id: string; title: string }

function QuestionForm() {
  const exams = useApi<Exam[]>("/admin/exams");
  const lessons = useApi<{ lessons: Lesson[] }>("/exams/builder-options");
  const m = useMessage();
  const empty = { examId: "", lessonId: "", year: "", stemHtml: "", explanationHtml: "", options: ["", "", "", ""], correct: 0 };
  const [f, setF] = useState(empty);

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await api("/admin/questions", {
        method: "POST",
        json: {
          source: f.examId ? "national" : "authored",
          examId: f.examId || null,
          lessonId: f.lessonId || null,
          year: f.year ? Number(f.year) : null,
          stemHtml: `<p>${f.stemHtml}</p>`,
          explanationHtml: f.explanationHtml ? `<p>${f.explanationHtml}</p>` : null,
          isPublished: true,
          options: f.options.map((o, i) => ({ bodyHtml: o, isCorrect: i === f.correct })),
        },
      });
      setF(empty);
      m.ok("سؤال ذخیره شد.");
    } catch (err) {
      m.fail(err);
    }
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-3">
        <h2 className="font-bold">سؤال جدید</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Select label="آزمون (اختیاری)" value={f.examId} onChange={(e) => setF({ ...f, examId: e.target.value })}>
            <option value="">بدون آزمون (تألیفی)</option>
            {exams.data?.map((x) => (
              <option key={x.id} value={x.id}>
                {x.title}
              </option>
            ))}
          </Select>
          <Select label="درس" value={f.lessonId} onChange={(e) => setF({ ...f, lessonId: e.target.value })}>
            <option value="">—</option>
            {lessons.data?.lessons.map((l) => (
              <option key={l.id} value={l.id}>
                {l.title}
              </option>
            ))}
          </Select>
          <Input label="سال" type="number" value={f.year} onChange={(e) => setF({ ...f, year: e.target.value })} />
        </div>
        <Textarea label="متن سؤال" value={f.stemHtml} onChange={(e) => setF({ ...f, stemHtml: e.target.value })} required />
        {f.options.map((o, i) => (
          <div key={i} className="flex items-end gap-2">
            <input type="radio" name="correct" aria-label={`گزینه ${i + 1} صحیح است`} checked={f.correct === i} onChange={() => setF({ ...f, correct: i })} className="mb-3" />
            <Input label={`گزینه ${formatNumber(i + 1)}`} value={o} onChange={(e) => setF({ ...f, options: f.options.map((x, j) => (j === i ? e.target.value : x)) })} required />
          </div>
        ))}
        <Textarea label="پاسخ تشریحی" value={f.explanationHtml} onChange={(e) => setF({ ...f, explanationHtml: e.target.value })} />
        <Button type="submit">ذخیره</Button>
        {m.node}
      </form>
    </Card>
  );
}

interface Deck { id: string; title: string; cardCount: number; isPublished: boolean }

function AnkiImport() {
  const decks = useApi<Deck[]>("/admin/flashcards/decks");
  const m = useMessage();

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      const r = await upload<{ cards: number; media: number; warnings: string[] }>("/admin/flashcards/import", new FormData(e.currentTarget));
      m.ok(`${formatNumber(r.cards)} کارت و ${formatNumber(r.media)} فایل رسانه وارد شد (منتشرنشده).${r.warnings.length ? ` ${r.warnings.join("، ")}` : ""}`);
      decks.reload();
    } catch (err) {
      m.fail(err);
    }
  }

  async function toggle(d: Deck) {
    try {
      await api(`/admin/flashcards/decks/${d.id}`, { method: "PUT", json: { title: d.title, isPublished: !d.isPublished } });
      decks.reload();
    } catch (err) {
      m.fail(err);
    }
  }

  return (
    <Card className="space-y-3">
      <form onSubmit={submit} className="space-y-3">
        <h2 className="font-bold">ورود فلش‌کارت از Anki (.apkg)</h2>
        <Select label="به دسته" name="deckId" defaultValue="">
          <option value="">دسته جدید</option>
          {decks.data?.map((d) => (
            <option key={d.id} value={d.id}>
              به‌روزرسانی: {d.title}
            </option>
          ))}
        </Select>
        <input type="file" name="file" accept=".apkg" required />
        <Button type="submit">بارگذاری</Button>
        {m.node}
      </form>
      <ul className="space-y-1 text-sm">
        {decks.data?.map((d) => (
          <li key={d.id} className="flex items-center gap-2">
            {d.title} ({formatNumber(d.cardCount)} کارت)
            <button className="ms-auto text-brand" onClick={() => void toggle(d)}>
              {d.isPublished ? "عدم انتشار" : "انتشار"}
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

interface CourseRow { id: string; title: string; slug: string; isPublished: boolean }
interface CourseTree { id: string; chapters: { id: string; title: string; videos: { id: string; title: string; status: string }[] }[] }

const VIDEO_STATUS: Record<string, string> = { uploaded: "در صف", processing: "در حال تبدیل", ready: "آماده", failed: "خطا", awaiting_source: "منتظر انتقال فایل از سرور قبلی" };

function CourseForm() {
  const courses = useApi<CourseRow[]>("/admin/courses");
  const [selected, setSelected] = useState<string>("");
  const tree = useApi<CourseTree>(selected ? `/admin/courses/${selected}` : null);
  const m = useMessage();
  const [newCourse, setNewCourse] = useState({ title: "", slug: "" });
  const [chapter, setChapter] = useState("");
  const [progress, setProgress] = useState<number | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      const c = await api<{ id: string }>("/admin/courses", { method: "POST", json: { ...newCourse, isPublished: false } });
      setNewCourse({ title: "", slug: "" });
      courses.reload();
      setSelected(c.id);
      m.ok("دوره ساخته شد (منتشرنشده).");
    } catch (err) {
      m.fail(err);
    }
  }

  async function addChapter(e: FormEvent) {
    e.preventDefault();
    try {
      await api(`/admin/courses/${selected}/chapters`, { method: "POST", json: { title: chapter } });
      setChapter("");
      tree.reload();
    } catch (err) {
      m.fail(err);
    }
  }

  /** XHR for upload progress on large videos. */
  function uploadVideo(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/admin/courses/videos");
    xhr.withCredentials = true;
    xhr.upload.onprogress = (ev) => setProgress(ev.lengthComputable ? Math.round((ev.loaded / ev.total) * 100) : null);
    xhr.onload = () => {
      setProgress(null);
      if (xhr.status < 300) {
        m.ok("ویدیو بارگذاری شد و در صف تبدیل است.");
        tree.reload();
      } else m.fail(new Error("بارگذاری انجام نشد"));
    };
    xhr.send(new FormData(e.currentTarget));
  }

  async function publish(c: CourseRow) {
    const t = await api<CourseRow & { description: string | null; certificateThresholdPercent: number }>(`/admin/courses/${c.id}`);
    try {
      await api(`/admin/courses/${c.id}`, {
        method: "PUT",
        json: { slug: t.slug, title: t.title, description: t.description, certificateThresholdPercent: t.certificateThresholdPercent, isPublished: !c.isPublished },
      });
      courses.reload();
    } catch (err) {
      m.fail(err);
    }
  }

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">دوره‌ها</h2>
      <form onSubmit={create} className="grid gap-2 sm:grid-cols-3 sm:items-end">
        <Input label="عنوان دوره" value={newCourse.title} onChange={(e) => setNewCourse({ ...newCourse, title: e.target.value })} required />
        <Input label="نشانی (انگلیسی)" dir="ltr" pattern="[a-z0-9-]{2,80}" value={newCourse.slug} onChange={(e) => setNewCourse({ ...newCourse, slug: e.target.value })} required />
        <Button type="submit">ساخت دوره</Button>
      </form>
      <ul className="space-y-1 text-sm">
        {courses.data?.map((c) => (
          <li key={c.id} className="flex items-center gap-2">
            <button className={selected === c.id ? "font-bold text-brand" : ""} onClick={() => setSelected(c.id)}>
              {c.title}
            </button>
            <button className="ms-auto text-brand" onClick={() => void publish(c)}>
              {c.isPublished ? "عدم انتشار" : "انتشار"}
            </button>
          </li>
        ))}
      </ul>
      {tree.data && (
        <div className="space-y-3 border-t border-border pt-3">
          <form onSubmit={addChapter} className="flex items-end gap-2">
            <Input label="فصل جدید" value={chapter} onChange={(e) => setChapter(e.target.value)} required />
            <Button type="submit">افزودن</Button>
          </form>
          {tree.data.chapters.map((ch) => (
            <div key={ch.id} className="text-sm">
              <p className="font-bold">{ch.title}</p>
              <ul className="ms-4 list-disc">
                {ch.videos.map((v) => (
                  <li key={v.id}>
                    {v.title} — {VIDEO_STATUS[v.status] ?? v.status}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {tree.data.chapters.length > 0 && (
            <form onSubmit={uploadVideo} className="space-y-2">
              <Select label="فصل" name="chapterId">
                {tree.data.chapters.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.title}
                  </option>
                ))}
              </Select>
              <Input label="عنوان ویدیو" name="title" required />
              <input type="file" name="file" accept="video/*" required />
              <Button type="submit" disabled={progress !== null}>
                {progress !== null ? `${formatNumber(progress)}٪` : "بارگذاری ویدیو"}
              </Button>
            </form>
          )}
        </div>
      )}
      {m.node}
      <ErrorText>{null}</ErrorText>
    </Card>
  );
}
