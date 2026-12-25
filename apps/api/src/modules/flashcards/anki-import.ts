import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import { isClozeConfig, mediaNames, zstd } from './anki-new-format.js';

/**
 * Reads an Anki package (.apkg) without running Anki: it is a zip that holds a
 * SQLite collection plus numbered media files.
 *
 * Supported: `collection.anki21b` (current Anki, zstd-compressed), `collection.anki21` and
 * `collection.anki2` ("Support older Anki versions"); see docs/engineering/flashcards.md.
 *
 * Mapping (DEC-035, cards are only imported, never authored in-app):
 * - normal note types: front = first field, back = the other non-empty fields;
 * - cloze note types: front = text with clozes hidden, back = text with clozes marked.
 */

export interface ParsedCard {
  guid: string;
  frontHtml: string;
  backHtml: string;
  /** media names referenced by this card (original Anki names) */
  media: string[];
}

export interface ParsedMedia {
  name: string;
  ext: string;
  data: Uint8Array;
  sha256: string;
}

export interface ParsedDeck {
  title: string | null;
  cards: ParsedCard[];
  media: Map<string, ParsedMedia>;
  warnings: string[];
}

export class AnkiFormatError extends Error {}

/** Limits that protect the server from zip bombs and oversized collections. */
const MAX_UNZIPPED_BYTES = 600 * 1024 * 1024;
const MAX_NOTES = 50_000;
const MEDIA_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'mp3', 'ogg', 'm4a', 'wav']);

let sqlPromise: Promise<SqlJsStatic> | null = null;
const sqlJs = () => (sqlPromise ??= initSqlJs());

/** Note type id → is it a cloze type; plus the deck names. The two collection formats store them differently. */
function readTypes(db: Database, newFormat: boolean): { cloze: Map<string, boolean>; deckNames: string[] } {
  if (newFormat) {
    const types = db.exec('SELECT id, config FROM notetypes')[0]?.values ?? [];
    const decks = db.exec('SELECT name FROM decks')[0]?.values ?? [];
    return {
      cloze: new Map(types.map(([id, config]) => [String(id), isClozeConfig(config as Uint8Array)])),
      // The new format separates nested deck names with \x1f instead of «::».
      deckNames: decks.map(([name]) => String(name).replaceAll('\x1f', '::')),
    };
  }
  const col = db.exec('SELECT models, decks FROM col LIMIT 1')[0];
  if (!col) throw new AnkiFormatError('ساختار مجموعه Anki معتبر نیست');
  const models = JSON.parse(String(col.values[0]![0])) as Record<string, { type: number }>;
  const decks = JSON.parse(String(col.values[0]![1])) as Record<string, { name: string }>;
  return { cloze: new Map(Object.entries(models).map(([id, m]) => [id, m.type === 1])), deckNames: Object.values(decks).map((d) => d.name) };
}

export async function parseApkg(buffer: Uint8Array): Promise<ParsedDeck> {
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(buffer, {
      filter: (f) => {
        total += f.originalSize;
        if (total > MAX_UNZIPPED_BYTES) throw new AnkiFormatError('حجم بسته Anki بیش از حد مجاز است');
        return true;
      },
    });
  } catch (e) {
    if (e instanceof AnkiFormatError) throw e;
    throw new AnkiFormatError('فایل apkg معتبر نیست');
  }

  const packed = files['collection.anki21b'];
  const newFormat = packed !== undefined;
  /** One budget for everything unpacked from this package, including zstd output. */
  const unpack = (data: Uint8Array) => {
    const out = zstd(data, MAX_UNZIPPED_BYTES - total);
    total += out.length;
    return out;
  };
  let collection = files['collection.anki21'] ?? files['collection.anki2'];
  if (packed) {
    try {
      collection = unpack(packed);
    } catch {
      throw new AnkiFormatError('مجموعه کارت این فایل باز نشد؛ فایل خراب است یا بیش از حد بزرگ است');
    }
  }
  if (!collection) throw new AnkiFormatError('فایل apkg مجموعه کارت ندارد');

  const SQL = await sqlJs();
  const db = new SQL.Database(collection);
  const warnings: string[] = [];
  try {
    const { cloze, deckNames: allDecks } = readTypes(db, newFormat);
    const deckNames = allDecks.filter((n) => n && n !== 'Default');
    const title = deckNames.length > 0 ? deckNames.sort((a, b) => a.length - b.length)[0]!.split('::')[0]! : null;

    const count = Number(db.exec('SELECT count(*) FROM notes')[0]?.values[0]?.[0] ?? 0);
    if (count === 0) throw new AnkiFormatError('این بسته هیچ کارتی ندارد');
    if (count > MAX_NOTES) throw new AnkiFormatError(`حداکثر ${MAX_NOTES} یادداشت در هر بسته پذیرفته می‌شود`);
    if (collectionLooksLikePlaceholder(db)) {
      throw new AnkiFormatError('این فایل با قالب جدید Anki ساخته شده است. هنگام خروجی گرفتن گزینه «Support older Anki versions» را فعال کنید');
    }

    const cards: ParsedCard[] = [];
    const stmt = db.prepare('SELECT guid, mid, flds FROM notes ORDER BY id');
    const unknownModels = new Set<string>();
    while (stmt.step()) {
      const [guid, mid, flds] = stmt.get() as [string, number, string];
      const isCloze = cloze.get(String(mid));
      if (isCloze === undefined) unknownModels.add(String(mid));
      const fields = flds.split('\x1f');
      const card = isCloze ? clozeCard(fields[0] ?? '') : basicCard(fields);
      if (!card.front.trim()) continue;
      cards.push({ guid, frontHtml: card.front, backHtml: card.back, media: referencedMedia(card.front + card.back) });
    }
    stmt.free();
    if (unknownModels.size > 0) warnings.push(`${unknownModels.size} نوع یادداشت ناشناخته به‌صورت ساده (فیلد اول/بقیه) وارد شد`);

    return { title, cards, media: readMedia(files, warnings, newFormat ? unpack : null), warnings };
  } finally {
    db.close();
  }
}

/** New Anki versions put a one-note "please update" collection in collection.anki2. */
function collectionLooksLikePlaceholder(db: import('sql.js').Database): boolean {
  const row = db.exec('SELECT flds FROM notes LIMIT 2')[0];
  return row?.values.length === 1 && /update to the latest version of anki/i.test(String(row.values[0]![0]));
}

function basicCard(fields: string[]) {
  const [front = '', ...rest] = fields;
  return { front: convertSound(front), back: convertSound(rest.filter((f) => f.trim()).join('<hr>')) };
}

const CLOZE = /\{\{c\d+::(.*?)(?:::(.*?))?\}\}/gs;

function clozeCard(text: string) {
  const front = text.replace(CLOZE, (_m, _answer: string, hint?: string) => `<mark>[${hint ?? '...'}]</mark>`);
  const back = text.replace(CLOZE, (_m, answer: string) => `<mark>${answer}</mark>`);
  return { front: convertSound(front), back: convertSound(back) };
}

/** `[sound:x.mp3]` → an <audio> placeholder the web app renders. */
function convertSound(html: string): string {
  return html.replace(/\[sound:([^\]]+)\]/g, (_m, name: string) => `<audio data-media="${escapeAttr(name)}"></audio>`);
}

function referencedMedia(html: string): string[] {
  const names = new Set<string>();
  for (const m of html.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) names.add(decodeEntities(m[1]!));
  for (const m of html.matchAll(/data-media="([^"]+)"/g)) names.add(decodeEntities(m[1]!));
  return [...names].filter((n) => !/^[a-z]+:/i.test(n));
}

function readMedia(files: Record<string, Uint8Array>, warnings: string[], unpack: ((data: Uint8Array) => Uint8Array) | null): Map<string, ParsedMedia> {
  const out = new Map<string, ParsedMedia>();
  const raw = files['media'];
  if (!raw || raw.length === 0) return out;
  let map: Record<string, string>;
  try {
    if (unpack) map = Object.fromEntries(mediaNames(unpack(raw)).map((name, i) => [String(i), name]));
    else map = JSON.parse(new TextDecoder().decode(raw)) as Record<string, string>;
  } catch {
    warnings.push('فهرست فایل‌های رسانه قابل خواندن نبود؛ کارت‌ها بدون تصویر/صدا وارد شدند');
    return out;
  }
  let skipped = 0;
  for (const [index, name] of Object.entries(map)) {
    const stored = files[index];
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    if (!stored || !MEDIA_EXT.has(ext)) {
      skipped++;
      continue;
    }
    let data = stored;
    if (unpack) {
      try {
        data = unpack(stored);
      } catch {
        throw new AnkiFormatError('یکی از فایل‌های رسانه باز نشد؛ فایل خراب است یا بیش از حد بزرگ است');
      }
    }
    out.set(name, { name, ext: ext === 'jpeg' ? 'jpg' : ext, data, sha256: createHash('sha256').update(data).digest('hex') });
  }
  if (skipped > 0) warnings.push(`${skipped} فایل رسانه با قالب پشتیبانی‌نشده نادیده گرفته شد`);
  return out;
}

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const decodeEntities = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Rewrites media references to stored URLs; unknown references are dropped by the sanitizer. */
export function rewriteMedia(html: string, urlFor: (name: string) => string | null): string {
  return html
    .replace(/(<img[^>]+src=["'])([^"']+)(["'])/gi, (m, a: string, name: string, b: string) => {
      const url = urlFor(decodeEntities(name));
      return url ? `${a}${url}${b}` : m;
    })
    .replace(/<audio data-media="([^"]+)"><\/audio>/g, (_m, name: string) => {
      const url = urlFor(decodeEntities(name));
      return url ? `<audio controls src="${url}"></audio>` : '';
    });
}
