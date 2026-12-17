import { zipSync } from 'fflate';
import initSqlJs from 'sql.js';

/**
 * Builds a tiny synthetic .apkg in memory (legacy collection.anki2 layout), so no
 * binary fixture and no real deck is committed.
 */
export async function buildApkg(opts: {
  deckName: string;
  notes: { guid: string; fields: string[]; cloze?: boolean }[];
  media?: Record<string, Uint8Array>;
  extraFiles?: Record<string, Uint8Array>;
}): Promise<Buffer> {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run('CREATE TABLE col (id integer primary key, models text, decks text)');
  db.run('CREATE TABLE notes (id integer primary key, guid text, mid integer, flds text)');
  const models = {
    '1': { name: 'Basic', type: 0, flds: [{ name: 'Front', ord: 0 }, { name: 'Back', ord: 1 }] },
    '2': { name: 'Cloze', type: 1, flds: [{ name: 'Text', ord: 0 }] },
  };
  const decks = { '1': { name: 'Default' }, '2': { name: opts.deckName } };
  db.run('INSERT INTO col VALUES (1, ?, ?)', [JSON.stringify(models), JSON.stringify(decks)]);
  opts.notes.forEach((n, i) => db.run('INSERT INTO notes VALUES (?, ?, ?, ?)', [i + 1, n.guid, n.cloze ? 2 : 1, n.fields.join('\x1f')]));
  const collection = db.export();
  db.close();

  const files: Record<string, Uint8Array> = { 'collection.anki2': collection, ...(opts.extraFiles ?? {}) };
  const mediaMap: Record<string, string> = {};
  Object.entries(opts.media ?? {}).forEach(([name, data], i) => {
    mediaMap[String(i)] = name;
    files[String(i)] = data;
  });
  files['media'] = new TextEncoder().encode(JSON.stringify(mediaMap));
  return Buffer.from(zipSync(files));
}

/** 1×1 transparent PNG. */
export const TINY_PNG = Uint8Array.from(
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'),
);
