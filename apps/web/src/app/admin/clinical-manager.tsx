"use client";

import { useState, type FormEvent } from "react";
import { categorySlug } from "@tebyad/shared";
import { api, type CategoryNode } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Button, Card, ErrorText, Input, SecondaryButton, Select, Textarea } from "@/components/ui";
import { flatten, Pager, useMessage } from "./content-helpers";
import { RichEditor } from "./rich-editor";

type Status = "draft" | "published" | "archived";
interface Row { id: string; title: string; categoryId: string; status: Status; version: number }
interface Section { heading: string; html: string }
interface Article extends Row { summary: string | null; sections: Section[]; keywords: string[] }

const STATUS: Record<Status, string> = { draft: "پیش‌نویس", published: "منتشرشده", archived: "بایگانی" };
const PAGE_SIZE = 20;

/** Every clinical article: find, edit, publish or archive, one by one or a whole category. */
export function ClinicalManager() {
  const cats = useApi<CategoryNode[]>("/clinical/categories");
  const [filter, setFilter] = useState({ q: "", categoryId: "", status: "" });
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Article | null>(null);
  const m = useMessage();
  const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  for (const [k, v] of Object.entries(filter)) if (v) query.set(k, v);
  const list = useApi<{ items: Row[]; total: number }>(`/admin/clinical/articles?${query}`);
  const options = flatten(cats.data ?? []);
  const titleOf = new Map(options.map((o) => [o.id, o.label.replace(/^(— )+/, "")]));

  const change = (patch: Partial<typeof filter>) => {
    setFilter({ ...filter, ...patch });
    setPage(1);
    setPicked(new Set());
    m.clear();
  };

  async function setStatus(json: { ids?: string[]; categoryId?: string; from?: Status; status: Status }) {
    try {
      const r = await api<{ changed: number }>("/admin/clinical/articles/status", { method: "POST", json });
      m.ok(`وضعیت ${formatNumber(r.changed)} مطلب «${STATUS[json.status]}» شد.`);
      setPicked(new Set());
      list.reload();
    } catch (e) {
      m.fail(e);
    }
  }

  async function open(id: string) {
    try {
      setEditing(await api<Article>(`/admin/clinical/articles/${id}`));
    } catch (e) {
      m.fail(e);
    }
  }

  if (editing) {
    return (
      <ArticleEditor
        key={editing.id || "new"}
        article={editing}
        categories={options}
        onClose={() => {
          setEditing(null);
          list.reload();
        }}
      />
    );
  }

  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };
  const ids = [...picked];

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">مطالب بالینی {list.data && <span className="text-sm font-normal text-muted">({formatNumber(list.data.total)})</span>}</h2>
        <Button
          type="button"
          disabled={options.length === 0}
          onClick={() => setEditing({ id: "", title: "", categoryId: filter.categoryId || options[0]!.id, status: "draft", version: 0, summary: null, sections: [{ heading: "", html: "" }], keywords: [] })}
        >
          مطلب جدید
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Input label="جستجوی عنوان" value={filter.q} onChange={(e) => change({ q: e.target.value })} />
        <Select label="دسته (با زیردسته‌ها)" value={filter.categoryId} onChange={(e) => change({ categoryId: e.target.value })}>
          <option value="">همه</option>
          {options.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </Select>
        <Select label="وضعیت" value={filter.status} onChange={(e) => change({ status: e.target.value })}>
          <option value="">همه</option>
          {Object.entries(STATUS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {ids.length > 0 ? (
          <>
            <span>{formatNumber(ids.length)} انتخاب:</span>
            <button type="button" className="text-brand" onClick={() => void setStatus({ ids, status: "published" })}>انتشار</button>
            <button type="button" className="text-brand" onClick={() => void setStatus({ ids, status: "draft" })}>برگشت به پیش‌نویس</button>
            <button type="button" className="text-danger" onClick={() => void setStatus({ ids, status: "archived" })}>بایگانی (حذف از برنامه)</button>
          </>
        ) : (
          filter.categoryId && (
            <button type="button" className="text-brand" onClick={() => void setStatus({ categoryId: filter.categoryId, from: "draft", status: "published" })}>
              انتشار همه پیش‌نویس‌های این دسته
            </button>
          )
        )}
      </div>
      {m.node}
      <ErrorText>{list.error?.message}</ErrorText>
      <ul className="divide-y divide-border text-sm">
        {list.data?.items.map((a) => (
          <li key={a.id} className="flex items-center gap-2 py-2">
            <input type="checkbox" aria-label={`انتخاب ${a.title}`} checked={picked.has(a.id)} onChange={() => toggle(a.id)} />
            <button type="button" dir="auto" className="min-w-0 flex-1 truncate text-start hover:text-brand" onClick={() => void open(a.id)}>
              {a.title}
            </button>
            <span className="text-xs text-muted">{titleOf.get(a.categoryId)}</span>
            <span className={`text-xs ${a.status === "published" ? "text-brand" : "text-muted"}`}>{STATUS[a.status]}</span>
          </li>
        ))}
        {list.data?.items.length === 0 && <li className="py-2 text-muted">مطلبی پیدا نشد.</li>}
      </ul>
      <Pager page={page} pages={Math.ceil((list.data?.total ?? 0) / PAGE_SIZE)} onPage={setPage} />
    </Card>
  );
}

function ArticleEditor({ article, categories, onClose }: { article: Article; categories: { id: string; label: string }[]; onClose: () => void }) {
  const [f, setF] = useState({ title: article.title, categoryId: article.categoryId, summary: article.summary ?? "", keywords: article.keywords.join("، ") });
  /** `key` ties each section to its editor while sections move or disappear. */
  const [sections, setSections] = useState(() => article.sections.map((s, key) => ({ ...s, key })));
  const [nextKey, setNextKey] = useState(article.sections.length);
  const [saved, setSaved] = useState({ id: article.id, version: article.version, status: article.status });
  const [busy, setBusy] = useState(false);
  const m = useMessage();

  const patch = (key: number, p: Partial<Section>) => setSections((all) => all.map((s) => (s.key === key ? { ...s, ...p } : s)));
  const move = (i: number, by: number) => {
    const next = [...sections];
    const [s] = next.splice(i, 1);
    next.splice(i + by, 0, s!);
    setSections(next);
  };

  async function save(publish: boolean) {
    setBusy(true);
    try {
      const json = {
        title: f.title,
        categoryId: f.categoryId,
        summary: f.summary.trim() || null,
        keywords: f.keywords.split(/[،,؛;\n]+/).map((k) => k.trim()).filter(Boolean),
        sections: sections.map(({ heading, html }) => ({ heading, html })),
        ...(saved.id ? { expectedVersion: saved.version } : {}),
      };
      let a = saved.id ? await api<Article>(`/admin/clinical/articles/${saved.id}`, { method: "PUT", json }) : await api<Article>("/admin/clinical/articles", { method: "POST", json });
      if (publish && a.status !== "published") a = await api<Article>(`/admin/clinical/articles/${a.id}/status`, { method: "POST", json: { status: "published" } });
      setSaved({ id: a.id, version: a.version, status: a.status });
      m.ok(a.status === "published" ? "ذخیره شد و در برنامه دیده می‌شود." : "ذخیره شد (هنوز منتشر نشده).");
    } catch (e) {
      m.fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save(false);
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-bold">
            {saved.id ? "ویرایش مطلب" : "مطلب جدید"} <span className="text-sm font-normal text-muted">({STATUS[saved.status]})</span>
          </h2>
          <button type="button" className="text-sm text-brand" onClick={onClose}>بازگشت به فهرست</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="عنوان" dir="auto" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required />
          <Select label="دسته" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </div>
        <Textarea label="خلاصه" dir="auto" rows={2} maxLength={2000} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} />
        <Textarea label="کلمات کلیدی برای جستجو (با ویرگول جدا کنید؛ به کاربر نشان داده نمی‌شود)" dir="auto" rows={2} value={f.keywords} onChange={(e) => setF({ ...f, keywords: e.target.value })} />
        {sections.map((s, i) => (
          <fieldset key={s.key} className="space-y-2 rounded-xl border border-border p-3">
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Input label={`تیتر بخش ${formatNumber(i + 1)}`} dir="auto" value={s.heading} onChange={(e) => patch(s.key, { heading: e.target.value })} />
              </div>
              <button type="button" aria-label="بالاتر" className="px-2 py-2.5 disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button type="button" aria-label="پایین‌تر" className="px-2 py-2.5 disabled:opacity-30" disabled={i === sections.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button type="button" className="py-2.5 text-sm text-danger" onClick={() => setSections(sections.filter((x) => x.key !== s.key))}>حذف بخش</button>
            </div>
            <RichEditor label="متن" initial={s.html} onChange={(html) => patch(s.key, { html })} />
          </fieldset>
        ))}
        <SecondaryButton
          type="button"
          onClick={() => {
            setSections([...sections, { heading: "", html: "", key: nextKey }]);
            setNextKey(nextKey + 1);
          }}
        >
          افزودن بخش
        </SecondaryButton>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={busy}>ذخیره</Button>
          {saved.status !== "published" && (
            <SecondaryButton type="button" disabled={busy || !f.title.trim()} onClick={() => void save(true)}>ذخیره و انتشار</SecondaryButton>
          )}
        </div>
        {m.node}
      </form>
    </Card>
  );
}

const nodeOf = (nodes: CategoryNode[], id: string): CategoryNode | null => {
  for (const n of nodes) {
    const hit = n.id === id ? n : nodeOf(n.children, id);
    if (hit) return hit;
  }
  return null;
};

/** Add, rename and remove categories. Only an empty category can be removed. */
export function CategoryManager() {
  const cats = useApi<CategoryNode[]>("/clinical/categories");
  const [add, setAdd] = useState({ title: "", parentId: "" });
  const [edit, setEdit] = useState({ id: "", title: "" });
  const m = useMessage();
  const options = flatten(cats.data ?? []);

  async function run(work: Promise<unknown>, text: string) {
    try {
      await work;
      m.ok(text);
      cats.reload();
      return true;
    } catch (e) {
      m.fail(e);
      return false;
    }
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    const slug = categorySlug([add.parentId, add.title]);
    if (await run(api("/admin/clinical/categories", { method: "POST", json: { title: add.title, slug, parentId: add.parentId || null } }), "دسته ساخته شد.")) setAdd({ ...add, title: "" });
  }

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">دسته‌های بالینی</h2>
      <form onSubmit={create} className="grid gap-3 sm:grid-cols-3 sm:items-end">
        <Input label="دسته جدید" value={add.title} onChange={(e) => setAdd({ ...add, title: e.target.value })} required maxLength={120} />
        <Select label="زیرمجموعه" value={add.parentId} onChange={(e) => setAdd({ ...add, parentId: e.target.value })}>
          <option value="">سطح اول</option>
          {options.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </Select>
        <Button type="submit">افزودن</Button>
      </form>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(api(`/admin/clinical/categories/${edit.id}`, { method: "PATCH", json: { title: edit.title } }), "نام دسته عوض شد.");
        }}
        className="grid gap-3 sm:grid-cols-3 sm:items-end"
      >
        <Select label="ویرایش دسته" value={edit.id} onChange={(e) => setEdit({ id: e.target.value, title: nodeOf(cats.data ?? [], e.target.value)?.title ?? "" })}>
          <option value="">انتخاب کنید</option>
          {options.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </Select>
        <Input label="نام" value={edit.title} disabled={!edit.id} onChange={(e) => setEdit({ ...edit, title: e.target.value })} required maxLength={120} />
        <div className="flex gap-2">
          <Button type="submit" disabled={!edit.id}>تغییر نام</Button>
          <SecondaryButton
            type="button"
            disabled={!edit.id}
            className="text-danger"
            onClick={() => void run(api(`/admin/clinical/categories/${edit.id}`, { method: "DELETE" }), "دسته حذف شد.").then((ok) => ok && setEdit({ id: "", title: "" }))}
          >
            حذف
          </SecondaryButton>
        </div>
      </form>
      {m.node}
    </Card>
  );
}
