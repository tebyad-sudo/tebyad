import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSheet } from 'read-excel-file/node';
import { legacyId } from './mapping.js';

/** Cell values after reading: dates become ISO strings, empty cells null. */
export type LegacyCell = string | number | boolean | null | undefined;
export type LegacyRow = Record<string, LegacyCell>;

/**
 * Collections of the previous system's export (one .xlsx per Mongo collection).
 * `secret` columns are dropped before anything is stored: plaintext passwords of the
 * old admin panel and publishers, and app device/push tokens that mean nothing on the web.
 */
export const LEGACY_COLLECTIONS: Record<string, { secret?: string[] }> = {
  customers: { secret: ['PushToken', 'UIId'] },
  memberships: {},
  transactionmemberships: {},
  transactions: {},
  transactionvideos: {},
  transactionvideocourses: {},
  stores: {},
  storebooks: {},
  storepodcasts: {},
  storevideos: {},
  storevideocourses: {},
  courses: {},
  contents: {},
  categories: {},
  fullcourses: {},
  orders: {},
  orderfails: {},
  chvideocourses: {},
  epvideocourses: {},
  chvideos: {},
  epvideos: {},
  categoryvideos: {},
  categoryvideocourses: {},
  chpodcasts: {},
  eppodcasts: {},
  categorypodcasts: {},
  books: {},
  categorybooks: {},
  publishers: { secret: ['Password'] },
  users: { secret: ['Password'] },
  comments: {},
  discountcodes: {},
  customerdiscounts: {},
  messages: {},
  games: {},
  versions: {},
  bannerhomes: {},
  bannerstores: {},
  advertisehomes: {},
  widgets: {},
  TebyadDB: {},
};

export interface LoadedCollection {
  name: string;
  fileName: string;
  sha256: string;
  rows: LegacyRow[];
}

/** Reads one collection file. Missing files return null (the export may be partial). */
export async function readCollection(dir: string, name: string): Promise<LoadedCollection | null> {
  const fileName = `${name}.xlsx`;
  const path = join(dir, fileName);
  if (!existsSync(path)) return null;
  const sha256 = createHash('sha256').update(readFileSync(path)).digest('hex');
  const data = await readSheet(path);
  const [header, ...body] = data;
  if (!header || header.length === 0 || header[0] === 'Collection is empty') return { name, fileName, sha256, rows: [] };
  const keys = header.map((h) => String(h ?? '').trim());
  const secret = new Set(LEGACY_COLLECTIONS[name]?.secret ?? []);
  const rows: LegacyRow[] = [];
  for (const cells of body) {
    const row: LegacyRow = {};
    keys.forEach((k, i) => {
      if (!k || k === '__v' || secret.has(k)) return;
      const v = cells[i];
      row[k] = v instanceof Date ? v.toISOString() : (v ?? null);
    });
    if (legacyId(row._id)) {
      row._id = legacyId(row._id);
      rows.push(row);
    }
  }
  return { name, fileName, sha256, rows };
}
