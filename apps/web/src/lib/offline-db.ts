"use client";

import Dexie, { type EntityTable } from "dexie";
import { type CalculatorDefinition, normalizePersian } from "@tebyad/shared";
import { api, ApiError, type CategoryNode } from "./api";

/**
 * Offline clinical library (TASK-003).
 *
 * - Articles live in IndexedDB (Dexie) on the device; the API is never cached by the service worker.
 * - `syncOffline()` downloads everything once, then only changes (`since` = `nextSince` from the last run).
 * - The library locks itself when the subscription ends (`accessEndsAt`) or when the device has not synced for
 *   `offlineMaxDays`; a 402 from the server wipes it. Logout wipes it too (`clearOffline`).
 * - Search runs locally over `searchText` (normalizePersian of title + summary + all sections), same normalization as the server.
 */
export interface OfflineArticle {
  id: string;
  categoryId: string;
  title: string;
  summary: string | null;
  sections: { heading: string; html: string }[];
  version: number;
  updatedAt: string;
  searchText: string;
}

interface Meta {
  key: string;
  value: unknown;
}

class OfflineDb extends Dexie {
  articles!: EntityTable<OfflineArticle, "id">;
  meta!: EntityTable<Meta, "key">;

  constructor() {
    super("tebyad-offline");
    this.version(1).stores({ articles: "id, categoryId, updatedAt", meta: "key" });
  }
}

let db: OfflineDb | null = null;
const getDb = () => (db ??= new OfflineDb());

interface SyncPage {
  serverTime: string;
  nextSince: string;
  accessEndsAt: string | null;
  offlineMaxDays: number;
  articles: Omit<OfflineArticle, "searchText">[];
  removed: string[];
  nextCursor: string | null;
}

const htmlText = (html: string) => html.replace(/<[^>]+>/g, " ");
const toSearchText = (a: Omit<OfflineArticle, "searchText">) =>
  normalizePersian([a.title, a.summary ?? "", ...a.sections.map((s) => `${s.heading} ${htmlText(s.html)}`)].join(" "));

async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await getDb().meta.get(key))?.value as T | undefined;
}

export interface OfflineStatus {
  articleCount: number;
  lastSyncAt: string | null;
  accessEndsAt: string | null;
  /** Why reading is blocked right now, or null when the library is usable. */
  lock: null | "never_synced" | "subscription_ended" | "sync_too_old";
}

export async function offlineStatus(now = Date.now()): Promise<OfflineStatus> {
  const d = getDb();
  const [articleCount, lastSyncAt, accessEndsAt, maxDays] = await Promise.all([
    d.articles.count(),
    getMeta<string>("lastSyncAt"),
    getMeta<string | null>("accessEndsAt"),
    getMeta<number>("offlineMaxDays"),
  ]);
  let lock: OfflineStatus["lock"] = null;
  if (!lastSyncAt) lock = "never_synced";
  else if (!accessEndsAt || new Date(accessEndsAt).getTime() < now) lock = "subscription_ended";
  else if (now - new Date(lastSyncAt).getTime() > (maxDays ?? 14) * 86_400_000) lock = "sync_too_old";
  return { articleCount, lastSyncAt: lastSyncAt ?? null, accessEndsAt: accessEndsAt ?? null, lock };
}

/** Downloads changes. Returns how many articles were written/removed. Wipes the library on 402. */
export async function syncOffline(onProgress?: (done: number) => void): Promise<{ updated: number; removed: number }> {
  const d = getDb();
  const since = await getMeta<string>("nextSince");
  let cursor: string | null = null;
  let first: SyncPage | null = null;
  let updated = 0;
  let removed = 0;
  try {
    do {
      const params = new URLSearchParams({ limit: "200" });
      if (since) params.set("since", since);
      if (cursor) params.set("cursor", cursor);
      const page: SyncPage = await api<SyncPage>(`/clinical/offline/sync?${params.toString()}`);
      first ??= page;
      await d.transaction("rw", d.articles, async () => {
        if (page.articles.length) await d.articles.bulkPut(page.articles.map((a) => ({ ...a, searchText: toSearchText(a) })));
        if (page.removed.length) await d.articles.bulkDelete(page.removed);
      });
      updated += page.articles.length;
      removed += page.removed.length;
      onProgress?.(updated);
      cursor = page.nextCursor;
    } while (cursor);
  } catch (e) {
    if (e instanceof ApiError && e.status === 402) await clearOffline();
    throw e;
  }
  const categories = await api<CategoryNode[]>("/clinical/categories");
  const calculators = await api<OfflineCalculator[]>("/calculators").catch(() => [] as OfflineCalculator[]);
  // Only after every page arrived: an interrupted sync repeats from the same `since`.
  await d.meta.bulkPut([
    { key: "nextSince", value: first!.nextSince },
    { key: "accessEndsAt", value: first!.accessEndsAt },
    { key: "offlineMaxDays", value: first!.offlineMaxDays },
    { key: "lastSyncAt", value: new Date().toISOString() },
    { key: "categories", value: categories },
    { key: "calculators", value: calculators },
  ]);
  return { updated, removed };
}

export async function clearOffline(): Promise<void> {
  const d = getDb();
  await d.transaction("rw", d.articles, d.meta, async () => {
    await d.articles.clear();
    await d.meta.clear();
  });
}

export interface OfflineCalculator {
  id: string;
  slug: string;
  title: string;
  definition: CalculatorDefinition;
}

/** Calculators run fully on the device (formula engine in @tebyad/shared). */
export const offlineCalculators = async () => (await getMeta<OfflineCalculator[]>("calculators")) ?? [];

/** Keeps the latest calculator list for offline use (called by the calculators page when online). */
export async function rememberCalculators(list: OfflineCalculator[]) {
  await getDb().meta.put({ key: "calculators", value: list });
}

export const offlineCategories = async () => (await getMeta<CategoryNode[]>("categories")) ?? [];
export const offlineArticle = (id: string) => getDb().articles.get(id);
export const offlineArticlesIn = (categoryId: string) => getDb().articles.where("categoryId").equals(categoryId).sortBy("title");

/** Every word of the query must appear; title matches first. Scans locally (a few thousand articles is fast). */
export async function searchOffline(query: string, limit = 50): Promise<OfflineArticle[]> {
  const terms = normalizePersian(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const hits = await getDb()
    .articles.filter((a) => terms.every((t) => a.searchText.includes(t)))
    .toArray();
  const inTitle = (a: OfflineArticle) => terms.filter((t) => normalizePersian(a.title).includes(t)).length;
  return hits.sort((a, b) => inTitle(b) - inTitle(a) || a.title.localeCompare(b.title, "fa")).slice(0, limit);
}
