import { zstdCompressSync } from 'node:zlib';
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

  const files: Record<string, Uint8Array> = { 'collection.anki2': collection, ...opts.extraFiles };
  const mediaMap: Record<string, string> = {};
  Object.entries(opts.media ?? {}).forEach(([name, data], i) => {
    mediaMap[String(i)] = name;
    files[String(i)] = data;
  });
  files['media'] = new TextEncoder().encode(JSON.stringify(mediaMap));
  return Buffer.from(zipSync(files));
}

const varint = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...varint(n >>> 7)]);
const field = (no: number, bytes: Uint8Array) => Buffer.from([(no << 3) | 2, ...varint(bytes.length), ...bytes]);

/** Same idea in the current Anki layout: collection.anki21b, everything zstd-compressed, media list in protobuf. */
export async function buildNewApkg(opts: { deckName: string; notes: { guid: string; fields: string[]; cloze?: boolean }[]; media?: Record<string, Uint8Array> }): Promise<Buffer> {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run('CREATE TABLE col (id integer primary key, models text, decks text)');
  db.run("INSERT INTO col VALUES (1, '', '')");
  db.run('CREATE TABLE notes (id integer primary key, guid text, mid integer, flds text)');
  db.run('CREATE TABLE notetypes (id integer primary key, name text, config blob)');
  db.run('CREATE TABLE decks (id integer primary key, name text)');
  const css = field(3, new TextEncoder().encode('.card{}'));
  db.run('INSERT INTO notetypes VALUES (1, ?, ?), (2, ?, ?)', ['Basic', new Uint8Array(css), 'Cloze', new Uint8Array([0x08, 0x01, ...css])]);
  db.run('INSERT INTO decks VALUES (1, ?), (2, ?)', ['Default', opts.deckName]);
  opts.notes.forEach((n, i) => db.run('INSERT INTO notes VALUES (?, ?, ?, ?)', [i + 1, n.guid, n.cloze ? 2 : 1, n.fields.join('\x1f')]));
  // Anki declares a collation sql.js does not have; it cannot run DDL with it, so the stored schema is edited.
  db.run("PRAGMA writable_schema = ON; UPDATE sqlite_master SET sql = replace(sql, 'name text', 'name text COLLATE unicase') WHERE name IN ('notetypes', 'decks')");
  const collection = db.export();
  db.close();
  const zstd = (b: Uint8Array) => new Uint8Array(zstdCompressSync(b));
  const media = Object.entries(opts.media ?? {});
  const list = Buffer.concat(media.map(([name, data]) => field(1, Buffer.concat([field(1, new TextEncoder().encode(name)), Buffer.from([0x10, ...varint(data.length)])]))));
  const legacy = Buffer.from('placeholder');
  return Buffer.from(
    zipSync({ meta: new Uint8Array([8, 3]), 'collection.anki2': new Uint8Array(legacy), 'collection.anki21b': zstd(collection), media: zstd(list), ...Object.fromEntries(media.map(([, data], i) => [String(i), zstd(data)])) }),
  );
}

/** 1×1 transparent PNG. */
export const TINY_PNG = Uint8Array.from(
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'),
);
