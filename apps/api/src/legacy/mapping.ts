/**
 * Pure conversion rules from the previous system (MongoDB export as .xlsx) to the
 * new model. No I/O here, so every rule is unit tested (mapping.spec.ts) with FAKE values.
 * Decisions behind each rule: docs/engineering/legacy-import.md.
 */
import { createHash } from 'node:crypto';
import { normalizeIranMobile, toEnglishDigits, tomanToRial } from '@tebyad/shared';
import type { ArticleSection } from '../modules/clinical/search-text.js';

/** Text of a spreadsheet cell; objects (never expected) become ''. */
export function cellText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return v.toString();
  if (v instanceof Date) return v.toISOString();
  return '';
}

/** Mongo ObjectId as exported: sometimes wrapped in double quotes. */
export function legacyId(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = cellText(v).trim().replace(/^"+|"+$/g, '');
  return /^[a-f0-9]{24}$/i.test(s) ? s.toLowerCase() : null;
}

/** Mobiles were stored as numbers (leading 0 lost, sometimes as float). */
export function legacyMobile(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  let s = typeof v === 'number' ? Math.trunc(v).toString() : toEnglishDigits(cellText(v)).trim();
  s = s.replace(/\.0+$/, '');
  return normalizeIranMobile(s);
}

/** All prices and amounts in the previous system are Toman; the new system stores Rial. */
export function legacyToman(v: unknown): bigint | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return tomanToRial(Math.round(n));
}

export function legacyDate(v: unknown): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(cellText(v));
  // Year 761 and similar garbage exist in the export.
  return Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2015 ? null : d;
}

/** JSON array cells: either ids (`["5f..","5f.."]`) or objects with `_id` (`[{"_id":"5f..",...}]`). */
export function legacyIdList(v: unknown): string[] {
  if (v === null || v === undefined || v === '') return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(cellText(v));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: string[] = [];
  for (const item of parsed) {
    const id = legacyId(typeof item === 'object' && item !== null ? (item as { _id?: unknown })._id : item);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

export function cleanText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = cellText(v).replace(/\s+/g, ' ').trim();
  return s && s !== '-' && s !== 'undefined' && s !== 'no' ? s : null;
}

/** "علی رضا محمدی" -> first "علی", last "رضا محمدی". One word -> first name only. */
export function splitName(v: unknown): { firstName: string | null; lastName: string | null } {
  const s = cleanText(v);
  if (!s) return { firstName: null, lastName: null };
  const i = s.indexOf(' ');
  return i < 0 ? { firstName: s.slice(0, 100), lastName: null } : { firstName: s.slice(0, i).slice(0, 100), lastName: s.slice(i + 1).slice(0, 100) };
}

/** "13:03", "۰۱:۳۴:۳۶" -> seconds. */
export function durationSeconds(v: unknown): number | null {
  const s = cleanText(v);
  if (!s) return null;
  const parts = toEnglishDigits(s).split(':').map((p) => Number(p.trim()));
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !Number.isInteger(p) || p < 0)) return null;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

// ------------------------------------------------------------------ media

/**
 * Files of the old server are referenced as `/uploads/x.png`, `https://tebyad.ir/uploads/x.png`
 * or `https://www.tebyad.ir/content/...`. They are copied into storage under `legacy/<path>`
 * (scripts: legacy-media.ts) and served by GET /api/media/legacy/<path>.
 */
export function legacyMediaPath(v: unknown): string | null {
  const s = cleanText(v);
  if (!s) return null;
  const m = /^(?:https?:\/\/(?:www\.)?tebyad\.ir)?(\/(?:uploads|content|videocourse)\/[^?#]+)$/i.exec(s);
  if (!m) return null;
  const path = decodeSafe(m[1]!).replace(/\\/g, '/');
  if (path.split('/').some((seg) => seg === '..')) return null;
  return path.replace(/^\//, '');
}

function decodeSafe(s: string): string {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
}

export const LEGACY_MEDIA_ROUTE = '/api/media/legacy/';

/** Storage key for a legacy file. */
/**
 * Storage key of a legacy file. Old names can hold spaces or Persian letters,
 * which storage keys do not allow, so those get a stable hashed name instead.
 */
export function legacyStorageKey(path: string): string {
  if (/^[a-z0-9][a-z0-9/_.-]*$/i.test(path) && !path.includes('..')) return `legacy/${path}`;
  const ext = /\.([a-z0-9]{1,5})$/i.exec(path)?.[1]?.toLowerCase();
  const hash = createHash('sha256').update(path).digest('hex').slice(0, 32);
  return `legacy/h/${hash}${ext ? `.${ext}` : ''}`;
}

/** URL the web app uses for a legacy file (spaces etc. encoded). */
export function legacyMediaUrl(path: string): string {
  return LEGACY_MEDIA_ROUTE + path.split('/').map(encodeURIComponent).join('/');
}

/** Rewrites old-server image URLs inside HTML to the new media route; other https images stay. */
export function rewriteLegacyMedia(html: string, found?: Set<string>): string {
  return html.replace(/(<img\b[^>]*?\bsrc=)(["'])([^"']+)\2/gi, (all, pre: string, q: string, src: string) => {
    const path = legacyMediaPath(src.replace(/&amp;/g, '&'));
    if (!path) return all;
    found?.add(path);
    return `${pre}${q}${legacyMediaUrl(path)}${q}`;
  });
}

// ------------------------------------------------------------------ flashcards

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Card text was mostly plain text with newlines; a few cards contain HTML.
 * Plain text is escaped and newlines become <br>; HTML is kept (sanitized later).
 * An optional picture is appended below the text.
 */
export function cardHtml(text: unknown, picture: unknown, found?: Set<string>): string {
  const raw = text === null || text === undefined ? '' : cellText(text).trim();
  const looksHtml = /<\/?(p|br|b|strong|i|em|ul|ol|li|span|div|img|sub|sup)\b/i.test(raw);
  let html = looksHtml ? rewriteLegacyMedia(raw, found) : escapeHtml(raw).replace(/\r?\n/g, '<br>');
  const pic = legacyMediaPath(picture);
  if (pic) {
    found?.add(pic);
    html += `${html ? '<br>' : ''}<img src="${legacyMediaUrl(pic)}" alt="">`;
  }
  return html;
}

// ------------------------------------------------------------------ clinical orders

/** Category codes of the old "orders" collection -> clinical tree (top group, Persian title). */
export const ORDER_CATEGORIES: Record<string, { group: 'orders' | 'drugs' | 'approach'; title: string }> = {
  DRUG: { group: 'drugs', title: 'اطلاعات دارویی' },
  APP: { group: 'approach', title: 'اپروچ‌ها' },
  EM: { group: 'orders', title: 'طب اورژانس' },
  PED: { group: 'orders', title: 'کودکان' },
  DERM: { group: 'orders', title: 'پوست' },
  INF: { group: 'orders', title: 'عفونی' },
  TOX: { group: 'orders', title: 'مسمومیت‌ها' },
  ENT: { group: 'orders', title: 'گوش، حلق و بینی' },
  GYN: { group: 'orders', title: 'زنان و مامایی' },
  GI: { group: 'orders', title: 'گوارش' },
  HEM: { group: 'orders', title: 'خون' },
  ORTH: { group: 'orders', title: 'ارتوپدی' },
  RESP: { group: 'orders', title: 'ریه' },
  CARD: { group: 'orders', title: 'قلب و عروق' },
  NEPH: { group: 'orders', title: 'کلیه' },
  OPH: { group: 'orders', title: 'چشم' },
  PSY: { group: 'orders', title: 'روان‌پزشکی' },
  NEUR: { group: 'orders', title: 'مغز و اعصاب' },
  SURG: { group: 'orders', title: 'جراحی' },
  DENT: { group: 'orders', title: 'دندان و دهان' },
  END: { group: 'orders', title: 'غدد' },
  URO: { group: 'orders', title: 'اورولوژی' },
  RHEU: { group: 'orders', title: 'روماتولوژی' },
  NUT: { group: 'orders', title: 'تغذیه' },
};

export const ORDER_GROUPS = {
  orders: { slug: 'orders', title: 'اوردرها و نسخه‌ها', sortOrder: 1 },
  drugs: { slug: 'drugs', title: 'اطلاعات دارویی', sortOrder: 2 },
  approach: { slug: 'approach', title: 'اپروچ و گایدلاین', sortOrder: 5 },
} as const;

/** Typos in the export: Arabic kasra before the code, lower case, "Den" for "Dent". */
export function orderCategoryCode(v: unknown): string {
  const c = cellText(v).replace(/[\u064B-\u065F\u200c\s]/g, '').toUpperCase();
  if (c === 'DEN') return 'DENT';
  return ORDER_CATEGORIES[c] ? c : 'OTHER';
}

/**
 * Columns of an order become article sections. The same columns mean different
 * things for drug monographs, so headings depend on the group.
 */
const ORDER_SECTIONS: Record<'orders' | 'drugs' | 'approach', [string, string][]> = {
  orders: [
    ['Symptom', 'علائم و نشانه‌ها'],
    ['OrderBody', 'اوردر / نسخه'],
    ['Drug', 'داروها'],
    ['Disc', 'توضیحات'],
    ['Recommend', 'توصیه‌ها'],
    ['More', 'بیشتر بدانید'],
  ],
  drugs: [
    ['OrderBody', 'اشکال دارویی'],
    ['Disc', 'دوز و نحوه مصرف'],
    ['More', 'موارد منع مصرف'],
    ['Symptom', 'عوارض جانبی'],
    ['Drug', 'رده بارداری'],
    ['Recommend', 'نکات'],
  ],
  approach: [
    ['OrderBody', 'اپروچ'],
    ['Disc', 'توضیحات'],
    ['Symptom', 'علائم و نشانه‌ها'],
    ['Drug', 'داروها'],
    ['Recommend', 'توصیه‌ها'],
    ['More', 'بیشتر بدانید'],
  ],
};

/** No text and no picture (placeholders such as "-" count as empty). */
const isEmptyHtml = (html: string) =>
  cleanText(
    html
      .replace(/<img\b/gi, 'IMG')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;|&zwnj;/g, ''),
  ) === null;

export function orderSections(row: Record<string, unknown>, group: 'orders' | 'drugs' | 'approach', found?: Set<string>): ArticleSection[] {
  const out: ArticleSection[] = [];
  for (const [col, heading] of ORDER_SECTIONS[group]) {
    const v = row[col];
    if (v === null || v === undefined) continue;
    const html = rewriteLegacyMedia(cellText(v), found);
    if (!isEmptyHtml(html)) out.push({ heading, html });
  }
  return out;
}

/** Plan code from its length in days (memberships collection). */
export function planCode(days: number): string {
  return `legacy-${days}d`;
}
