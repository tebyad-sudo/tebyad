"use client";

import { useState } from "react";
import type { CategoryNode } from "@/lib/api";
import { toApiError } from "@/lib/use-api";

/** Category tree as <option> rows, indented by depth. */
export function flatten(nodes: CategoryNode[], depth = 0): { id: string; label: string }[] {
  return nodes.flatMap((n) => [{ id: n.id, label: `${"— ".repeat(depth)}${n.title}` }, ...flatten(n.children, depth + 1)]);
}

/** One status line under a form: success or the server's error message. */
export function useMessage() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const node = msg ? (
    <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-brand" : "text-danger"}`}>
      {msg.text}
    </p>
  ) : null;
  return { node, clear: () => setMsg(null), ok: (text: string) => setMsg({ ok: true, text }), fail: (e: unknown) => setMsg({ ok: false, text: toApiError(e).message }) };
}

/** Folder picker attribute; React has no typed prop for it. */
export const folderInput = { webkitdirectory: "" } as Record<string, string>;
export const relativePath = (f: File) => f.webkitRelativePath || f.name;
/** Browsers list a folder in no fixed order; sort it the way a file manager does. */
export const sortedFiles = (list: FileList | null) => [...(list ?? [])].sort((a, b) => relativePath(a).localeCompare(relativePath(b), "fa", { numeric: true }));

export const plainText = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Previous / next buttons of a paged list. */
export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-center gap-3 text-sm">
      <button type="button" className="text-brand disabled:text-muted" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        قبلی
      </button>
      <span className="tabular-nums">
        {page.toLocaleString("fa-IR")} از {pages.toLocaleString("fa-IR")}
      </span>
      <button type="button" className="text-brand disabled:text-muted" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        بعدی
      </button>
    </div>
  );
}
