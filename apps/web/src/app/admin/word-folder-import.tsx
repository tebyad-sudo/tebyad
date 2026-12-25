"use client";

import { useMemo, useState, type FormEvent } from "react";
import { categorySlug, normalizePersian, planWordFolder } from "@tebyad/shared";
import { api, type CategoryNode } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Button, Card, Select } from "@/components/ui";
import { flatten, folderInput, relativePath, sortedFiles, useMessage } from "./content-helpers";
import { upload } from "./upload";

const MAX_FILES = 20;
/** Below the server's 50 MB request limit. */
const MAX_BYTES = 40 * 1024 * 1024;

interface BulkResult { created: number; updated: number; skipped: number; results: { file: string; status: string; error?: string; warnings: string[] }[] }
interface Progress { done: number; total: number; created: number; updated: number; skipped: number; categories: number; failed: string[]; warnings: string[] }

function* batches(files: File[]): Generator<File[]> {
  let batch: File[] = [];
  let bytes = 0;
  for (const f of files) {
    if (batch.length > 0 && (batch.length === MAX_FILES || bytes + f.size > MAX_BYTES)) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push(f);
    bytes += f.size;
  }
  if (batch.length > 0) yield batch;
}

const findNode = (nodes: CategoryNode[], id: string): CategoryNode | null => {
  for (const n of nodes) {
    const hit = n.id === id ? n : findNode(n.children, id);
    if (hit) return hit;
  }
  return null;
};

/** A whole folder at once: subfolders become categories (existing ones are reused), files become draft articles. */
export function WordFolderImport() {
  const cats = useApi<CategoryNode[]>("/clinical/categories");
  const [files, setFiles] = useState<File[]>([]);
  const [base, setBase] = useState("");
  const [onDuplicate, setOnDuplicate] = useState("skip");
  const [state, setState] = useState<Progress | null>(null);
  const [busy, setBusy] = useState(false);
  const m = useMessage();
  const plan = useMemo(() => planWordFolder(files.map(relativePath)), [files]);
  const loose = plan.groups.some((g) => g.categoryPath.length === 0);
  const total = plan.groups.reduce((n, g) => n + g.files.length, 0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (total === 0) return;
    setBusy(true);
    const s: Progress = { done: 0, total, created: 0, updated: 0, skipped: 0, categories: 0, failed: [], warnings: [] };
    const show = () => setState({ ...s, failed: [...s.failed], warnings: [...s.warnings] });
    show();
    try {
      const tree = await api<CategoryNode[]>("/clinical/categories");
      const start = base ? findNode(tree, base) : null;
      for (const g of plan.groups) {
        let siblings = start ? start.children : tree;
        let parentId = start?.id ?? null;
        for (const [depth, title] of g.categoryPath.entries()) {
          let node = siblings.find((n) => normalizePersian(n.title) === normalizePersian(title));
          if (!node) {
            const slug = categorySlug([...(base ? [base] : []), ...g.categoryPath.slice(0, depth + 1)]);
            const row = await api<{ id: string }>("/admin/clinical/categories", { method: "POST", json: { title: title.slice(0, 120), slug, parentId, sortOrder: siblings.length } });
            node = { id: row.id, title, slug, children: [] };
            siblings.push(node);
            s.categories++;
          }
          parentId = node.id;
          siblings = node.children;
        }
        for (const batch of batches(g.files.map((i) => files[i]!))) {
          const form = new FormData();
          form.set("categoryId", parentId!);
          form.set("onDuplicate", onDuplicate);
          for (const f of batch) form.append("files", f, f.name);
          const r = await upload<BulkResult>("/admin/clinical/articles/import-docx-bulk", form);
          s.done += batch.length;
          s.created += r.created;
          s.updated += r.updated;
          s.skipped += r.skipped;
          for (const x of r.results) {
            if (x.status === "failed") s.failed.push(`${x.file}: ${x.error ?? ""}`);
            else if (x.status !== "skipped" && x.warnings.length > 0) s.warnings.push(`${x.file}: ${x.warnings.join("، ")}`);
          }
          show();
        }
      }
      m.ok("تمام شد. مطالب پیش‌نویس هستند؛ از فهرست بالا بازبینی و یک‌جا منتشر کنید.");
    } catch (err) {
      m.fail(err);
    } finally {
      setBusy(false);
      cats.reload();
    }
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-3">
        <h2 className="font-bold">ورود یک پوشه کامل (Word و تصویر)</h2>
        <p className="text-sm text-muted">
          زیرپوشه‌ها به دسته تبدیل می‌شوند و هر فایل Word یا تصویر یک مطلب می‌شود. دسته‌های هم‌نام دوباره ساخته نمی‌شوند، پس می‌توانید همان پوشه را بعد از اصلاح دوباره وارد کنید.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="داخل دسته" value={base} onChange={(e) => setBase(e.target.value)}>
            <option value="">سطح اول (بدون دسته بالاتر)</option>
            {flatten(cats.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
          <Select label="اگر مطلبی با همین عنوان بود" value={onDuplicate} onChange={(e) => setOnDuplicate(e.target.value)}>
            <option value="skip">رد شود</option>
            <option value="update">به‌روز شود (نسخه جدید)</option>
          </Select>
        </div>
        <input type="file" aria-label="پوشه مطالب" multiple {...folderInput} onChange={(e) => { setFiles(sortedFiles(e.target.files)); setState(null); }} />
        {files.length > 0 && (
          <div className="space-y-1 text-sm">
            <p>
              {formatNumber(total)} مطلب در {formatNumber(plan.groups.length)} دسته پیدا شد
              {plan.ignored.length > 0 && `؛ ${formatNumber(plan.ignored.length)} فایل دیگر نادیده گرفته می‌شود`}.
            </p>
            <ul className="max-h-40 list-inside list-disc overflow-auto text-muted">
              {plan.groups.map((g) => (
                <li key={g.categoryPath.join("/")}>
                  {g.categoryPath.join(" ← ") || "دسته انتخاب‌شده"}: {formatNumber(g.files.length)} فایل
                </li>
              ))}
            </ul>
            {loose && !base && <p className="text-danger">چند فایل مستقیم داخل پوشه اصلی است؛ برای آن‌ها یک دسته انتخاب کنید.</p>}
          </div>
        )}
        <Button type="submit" disabled={busy || total === 0 || (loose && !base)}>
          {busy ? "در حال بارگذاری…" : "شروع ورود"}
        </Button>
        {state && (
          <div className="space-y-1 text-sm" aria-live="polite">
            <progress className="w-full" max={state.total} value={state.done} />
            <p>
              {formatNumber(state.done)} از {formatNumber(state.total)} فایل: جدید {formatNumber(state.created)}، به‌روز {formatNumber(state.updated)}، ردشده {formatNumber(state.skipped)}، خطا {formatNumber(state.failed.length)}، دسته جدید{" "}
              {formatNumber(state.categories)}
            </p>
            <Lines items={state.failed} className="text-danger" />
            <Lines items={state.warnings} className="text-muted" />
          </div>
        )}
        {m.node}
      </form>
    </Card>
  );
}

function Lines({ items, className }: { items: string[]; className: string }) {
  if (items.length === 0) return null;
  return (
    <ul className={`max-h-40 list-inside list-disc overflow-auto ${className}`}>
      {items.map((x) => (
        <li key={x}>{x}</li>
      ))}
    </ul>
  );
}
