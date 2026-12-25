"use client";

import { useMemo, useState, type FormEvent } from "react";
import { planVideoFolder } from "@tebyad/shared";
import { api, ApiError } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Button, Card, Input, Select } from "@/components/ui";
import { folderInput, relativePath, sortedFiles, useMessage } from "./content-helpers";
import { upload } from "./upload";

interface CourseRow { id: string; title: string; slug: string; kind: "course" | "channel"; isPublished: boolean }
interface Video { id: string; title: string; status: string; sortOrder: number; isFreePreview: boolean; posterPath: string | null; chapterId: string }
interface Chapter { id: string; title: string; sortOrder: number; videos: Video[] }
interface CourseTree { id: string; chapters: Chapter[] }

const VIDEO_STATUS: Record<string, string> = { uploaded: "در صف", processing: "در حال تبدیل", ready: "آماده", failed: "خطا", awaiting_source: "منتظر انتقال فایل از سرور قبلی" };

/** XHR instead of fetch: only it reports upload progress, which matters for large videos. */
function uploadVideo(form: FormData, onProgress: (percent: number) => void): Promise<{ id: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/admin/courses/videos");
    xhr.withCredentials = true;
    xhr.upload.onprogress = (ev) => ev.lengthComputable && onProgress(Math.round((ev.loaded / ev.total) * 100));
    xhr.onerror = () => reject(new ApiError(0, "NETWORK", "ارتباط هنگام بارگذاری قطع شد"));
    xhr.onload = () => {
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(xhr.responseText) as Record<string, unknown>;
      } catch {
        // Not JSON (a proxy error page): the generic message below is used.
      }
      if (xhr.status < 300) resolve(body as { id: string });
      else reject(new ApiError(xhr.status, String(body.code ?? "UNKNOWN"), typeof body.message === "string" ? body.message : "بارگذاری انجام نشد"));
    };
    xhr.send(form);
  });
}

export function CoursesAdmin() {
  const courses = useApi<CourseRow[]>("/admin/courses");
  const [selected, setSelected] = useState("");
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
      await api(`/admin/courses/${selected}/chapters`, { method: "POST", json: { title: chapter, sortOrder: tree.data?.chapters.length ?? 0 } });
      setChapter("");
      tree.reload();
    } catch (err) {
      m.fail(err);
    }
  }

  async function sendOne(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const target = tree.data?.chapters.find((c) => c.id === form.get("chapterId"));
    form.set("sortOrder", String(nextOrder(target)));
    setProgress(0);
    try {
      await uploadVideo(form, setProgress);
      m.ok("ویدیو بارگذاری شد و در صف تبدیل است.");
      tree.reload();
    } catch (err) {
      m.fail(err);
    } finally {
      setProgress(null);
    }
  }

  async function publish(c: CourseRow) {
    try {
      const t = await api<CourseRow & { description: string | null; certificateThresholdPercent: number }>(`/admin/courses/${c.id}`);
      await api(`/admin/courses/${c.id}`, {
        method: "PUT",
        json: { slug: t.slug, title: t.title, kind: t.kind, description: t.description, certificateThresholdPercent: t.certificateThresholdPercent, isPublished: !c.isPublished },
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
        <Input label="نشانی (انگلیسی)" dir="ltr" pattern="[a-z0-9\-]{2,80}" value={newCourse.slug} onChange={(e) => setNewCourse({ ...newCourse, slug: e.target.value })} required />
        <Button type="submit">ساخت دوره</Button>
      </form>
      <ul className="space-y-1 text-sm">
        {courses.data?.map((c) => (
          <li key={c.id} className="flex items-center gap-2">
            <button type="button" className={selected === c.id ? "font-bold text-brand" : ""} onClick={() => setSelected(c.id)}>
              {c.title}
            </button>
            <button type="button" className="ms-auto text-brand" onClick={() => void publish(c)}>
              {c.isPublished ? "عدم انتشار" : "انتشار"}
            </button>
          </li>
        ))}
      </ul>
      {m.node}
      {tree.data && (
        <div className="space-y-4 border-t border-border pt-3">
          <form onSubmit={addChapter} className="flex items-end gap-2">
            <Input label="فصل جدید" value={chapter} onChange={(e) => setChapter(e.target.value)} required />
            <Button type="submit">افزودن</Button>
          </form>
          {tree.data.chapters.map((ch) => (
            <ChapterBlock key={ch.id} chapter={ch} chapters={tree.data!.chapters} onChanged={tree.reload} />
          ))}
          {tree.data.chapters.length > 0 && (
            <>
              <form onSubmit={sendOne} className="space-y-2 border-t border-border pt-3">
                <h3 className="font-bold">بارگذاری یک ویدیو</h3>
                <Select label="فصل" name="chapterId">
                  {tree.data.chapters.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.title}
                    </option>
                  ))}
                </Select>
                <Input label="عنوان ویدیو" name="title" required />
                <input type="file" name="file" accept="video/*" aria-label="فایل ویدیو" required />
                <Button type="submit" disabled={progress !== null}>
                  {progress !== null ? `${formatNumber(progress)}٪` : "بارگذاری ویدیو"}
                </Button>
              </form>
              <VideoFolderImport key={tree.data.id} chapters={tree.data.chapters} onChanged={tree.reload} />
            </>
          )}
        </div>
      )}
    </Card>
  );
}

const nextOrder = (ch?: Chapter) => Math.max(-1, ...(ch?.videos ?? []).map((v) => v.sortOrder)) + 1;

function ChapterBlock({ chapter, chapters, onChanged }: { chapter: Chapter; chapters: Chapter[]; onChanged: () => void }) {
  const [title, setTitle] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const m = useMessage();

  async function run(work: Promise<unknown>) {
    try {
      await work;
      setTitle(null);
      onChanged();
    } catch (e) {
      m.fail(e);
    }
  }

  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        {title === null ? (
          <p className="font-bold">{chapter.title}</p>
        ) : (
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run(api(`/admin/courses/chapters/${chapter.id}`, { method: "PATCH", json: { title } }));
            }}
          >
            <Input label="نام فصل" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} />
            <Button type="submit">ذخیره</Button>
          </form>
        )}
        <button type="button" className="text-brand" onClick={() => setTitle(title === null ? chapter.title : null)}>{title === null ? "تغییر نام" : "انصراف"}</button>
        {chapter.videos.length === 0 && (
          <button type="button" className="text-danger" onClick={() => void run(api(`/admin/courses/chapters/${chapter.id}`, { method: "DELETE" }))}>حذف فصل</button>
        )}
      </div>
      {m.node}
      <ul className="space-y-1">
        {chapter.videos.map((v) => (
          <li key={v.id} className="space-y-2">
            <div className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {v.posterPath && <img src={v.posterPath} alt="" loading="lazy" className="aspect-video w-16 rounded object-cover" />}
              <span dir="auto" className="min-w-0 flex-1 truncate">{v.title}</span>
              {v.isFreePreview && <span className="text-xs text-brand">نمونه رایگان</span>}
              <span className={`text-xs ${v.status === "failed" ? "text-danger" : "text-muted"}`}>{VIDEO_STATUS[v.status] ?? v.status}</span>
              <button type="button" className="text-brand" onClick={() => setEditing(editing === v.id ? null : v.id)}>{editing === v.id ? "بستن" : "ویرایش"}</button>
            </div>
            {editing === v.id && <VideoEditor video={v} chapters={chapters} onChanged={onChanged} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

function VideoEditor({ video, chapters, onChanged }: { video: Video; chapters: Chapter[]; onChanged: () => void }) {
  const [f, setF] = useState({ title: video.title, order: String(video.sortOrder + 1), chapterId: video.chapterId, isFreePreview: video.isFreePreview });
  const [confirming, setConfirming] = useState(false);
  const m = useMessage();

  async function run(work: Promise<unknown>, text: string) {
    try {
      await work;
      m.ok(text);
      onChanged();
    } catch (e) {
      setConfirming(false);
      m.fail(e);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-border p-3">
      <form
        className="grid gap-3 sm:grid-cols-3 sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            api(`/admin/courses/videos/${video.id}`, { method: "PATCH", json: { title: f.title, sortOrder: Math.max(0, Number(f.order) - 1), chapterId: f.chapterId, isFreePreview: f.isFreePreview } }),
            "ذخیره شد.",
          );
        }}
      >
        <Input label="عنوان" dir="auto" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required maxLength={200} />
        <Input label="ترتیب" type="number" min={1} value={f.order} onChange={(e) => setF({ ...f, order: e.target.value })} required />
        <Select label="فصل" value={f.chapterId} onChange={(e) => setF({ ...f, chapterId: e.target.value })}>
          {chapters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={f.isFreePreview} onChange={(e) => setF({ ...f, isFreePreview: e.target.checked })} />
          نمونه رایگان
        </label>
        <Button type="submit">ذخیره</Button>
        <button
          type="button"
          className="text-danger"
          onClick={() => (confirming ? void run(api(`/admin/courses/videos/${video.id}`, { method: "DELETE" }), "حذف شد.") : setConfirming(true))}
        >
          {confirming ? "مطمئن هستید؟ حذف شود" : "حذف ویدیو"}
        </button>
      </form>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(upload(`/admin/courses/videos/${video.id}/poster`, new FormData(e.currentTarget)), "تصویر عوض شد.");
        }}
      >
        <span>تصویر:</span>
        <input type="file" name="file" aria-label="تصویر ویدیو" accept=".jpg,.jpeg,.png,.webp" required />
        <Button type="submit">بارگذاری</Button>
      </form>
      {m.node}
    </div>
  );
}

/** A folder of numbered videos with their pictures, uploaded in order. Titles already in the chapter are skipped, so an interrupted upload can be continued. */
function VideoFolderImport({ chapters, onChanged }: { chapters: Chapter[]; onChanged: () => void }) {
  const [chapterId, setChapterId] = useState(chapters[0]!.id);
  const [files, setFiles] = useState<File[]>([]);
  const [state, setState] = useState<{ index: number; percent: number; title: string } | null>(null);
  const m = useMessage();
  const plan = useMemo(() => planVideoFolder(files.map(relativePath)), [files]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const target = chapters.find((c) => c.id === chapterId) ?? chapters[0]!;
    const have = new Set(target.videos.map((v) => v.title));
    let order = nextOrder(target);
    let done = 0;
    let skipped = 0;
    const noPoster: string[] = [];
    try {
      for (const [index, v] of plan.videos.entries()) {
        if (have.has(v.title)) {
          skipped++;
          continue;
        }
        const show = (percent: number) => setState({ index, percent, title: v.title });
        show(0);
        const form = new FormData();
        form.set("chapterId", target.id);
        form.set("title", v.title);
        form.set("sortOrder", String(order++));
        form.set("file", files[v.video]!);
        const row = await uploadVideo(form, show);
        done++;
        if (v.poster !== null) {
          const poster = new FormData();
          poster.set("file", files[v.poster]!);
          // The video itself is stored; a refused picture is reported and can be sent again from «ویرایش».
          await upload(`/admin/courses/videos/${row.id}/poster`, poster).catch(() => noPoster.push(v.title));
        }
      }
      m.ok(
        `${formatNumber(done)} ویدیو بارگذاری شد و در صف تبدیل است.${skipped ? ` ${formatNumber(skipped)} ویدیو از قبل بود.` : ""}${noPoster.length ? ` تصویر این ویدیوها ثبت نشد: ${noPoster.join("، ")}` : ""}`,
      );
    } catch (err) {
      m.fail(err);
    } finally {
      setState(null);
      onChanged();
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2 border-t border-border pt-3">
      <h3 className="font-bold">بارگذاری پوشه ویدیو</h3>
      <p className="text-sm text-muted">عدد اول نام فایل ترتیب است و تصویر هم‌شماره، تصویر همان ویدیو می‌شود؛ مثلاً «01Intro.mp4» و «01Intro.png». اگر وسط کار قطع شد، همان پوشه را دوباره انتخاب کنید تا ادامه پیدا کند.</p>
      <Select label="فصل" value={chapterId} onChange={(e) => setChapterId(e.target.value)}>
        {chapters.map((ch) => (
          <option key={ch.id} value={ch.id}>
            {ch.title}
          </option>
        ))}
      </Select>
      <input type="file" aria-label="پوشه ویدیو" multiple {...folderInput} onChange={(e) => setFiles(sortedFiles(e.target.files))} />
      {files.length > 0 && (
        <ol className="max-h-48 list-inside list-decimal overflow-auto text-sm">
          {plan.videos.map((v) => (
            <li key={v.video} dir="auto">
              {v.title} {v.poster === null && <span className="text-muted">(بدون تصویر)</span>}
            </li>
          ))}
        </ol>
      )}
      <Button type="submit" disabled={state !== null || plan.videos.length === 0}>
        {state ? "در حال بارگذاری…" : `بارگذاری ${plan.videos.length ? formatNumber(plan.videos.length) : ""} ویدیو`}
      </Button>
      {state && (
        <div className="text-sm" aria-live="polite">
          <progress className="w-full" max={100} value={state.percent} />
          <p>
            {formatNumber(state.index + 1)} از {formatNumber(plan.videos.length)}: {state.title}
          </p>
        </div>
      )}
      {m.node}
    </form>
  );
}
