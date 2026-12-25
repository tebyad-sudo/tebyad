import { readSheet } from 'read-excel-file/node';
import { normalizePersian } from '@tebyad/shared';
import { HttpStatus } from '@nestjs/common';
import { ApiError } from './errors.js';
import { sanitizeRichHtml } from './sanitize.js';

/** Most rows one Excel import accepts (keeps one request and one transaction small). */
export const EXCEL_MAX_ROWS = 5000;

export interface RowError {
  /** Row number as Excel shows it (header = 1). */
  row: number;
  message: string;
}

/**
 * Reads the first sheet of an .xlsx. Header cells are matched against `columns`
 * (each key lists Persian and English names); unknown headers are ignored.
 * Returns one record per non-empty row with `__row` = the Excel row number.
 * `positional`: column order used when the first row has no known header at all.
 */
export async function readExcelRows<K extends string>(buffer: Buffer, columns: Record<K, string[]>, positional?: NoInfer<K>[]): Promise<(Partial<Record<K, string>> & { __row: number })[]> {
  if (!buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    throw new ApiError(HttpStatus.BAD_REQUEST, 'INVALID_FILE', 'فقط فایل اکسل (xlsx) پذیرفته می‌شود');
  }
  let data: unknown[][];
  try {
    data = (await readSheet(buffer)) as unknown[][];
  } catch {
    throw new ApiError(HttpStatus.BAD_REQUEST, 'INVALID_FILE', 'فایل اکسل خوانده نشد');
  }
  let [header, ...body] = data;
  if (!header) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'EXCEL_EMPTY', 'فایل اکسل خالی است');
  const norm = (s: unknown) => normalizePersian(String(s ?? '')).replace(/[\s_-]+/g, '').toLowerCase();
  const lookup = new Map<string, K>();
  for (const [key, names] of Object.entries(columns) as [K, string[]][]) for (const n of [key, ...names]) lookup.set(norm(n), key);
  let keys = header.map((h) => lookup.get(norm(h)) ?? null);
  let firstRow = 2;
  if (positional && keys.every((k) => k === null)) {
    keys = positional;
    body = data;
    firstRow = 1;
  }
  if (body.length > EXCEL_MAX_ROWS) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'EXCEL_TOO_MANY_ROWS', `حداکثر ${EXCEL_MAX_ROWS} ردیف در هر فایل`);
  const rows: (Partial<Record<K, string>> & { __row: number })[] = [];
  body.forEach((cells, i) => {
    const r = { __row: i + firstRow } as Partial<Record<K, string>> & { __row: number };
    let any = false;
    keys.forEach((k, j) => {
      const v = cells[j];
      if (!k || v === null || v === undefined) return;
      const s = String(v instanceof Date ? v.toISOString().slice(0, 10) : v).trim();
      if (s) {
        (r as Record<string, unknown>)[k] = s;
        any = true;
      }
    });
    if (any) rows.push(r);
  });
  return rows;
}

/** Cell text to safe HTML: newlines become <br>, simple tags (b, i, sub, sup…) survive the sanitizer. */
export const cellHtml = (s: string) => sanitizeRichHtml(s.replace(/\r?\n/g, '<br>'));

export function failIfErrors(errors: RowError[]) {
  if (errors.length > 0) {
    throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'EXCEL_ROWS_INVALID', `${errors.length} ردیف خطا دارد؛ چیزی وارد نشد`, { errors: errors.slice(0, 200) });
  }
}
