/**
 * Copies the previous server's files (card pictures, order images, covers,
 * episode videos) into storage, then queues every video that now has its
 * source for HLS transcoding. See docs/engineering/legacy-import.md §6.
 *
 *   # from a copy of the old server's folders (uploads/, content/, videocourse/)
 *   pnpm --filter api legacy:media -- --list /secure/media.txt --from-dir /secure/old-www
 *   # or straight from the old server, while it is still up
 *   pnpm --filter api legacy:media -- --list /secure/media.txt --base-url https://old.example
 *
 * `--list` is the file written by `legacy:import --media-list`. Files already in
 * storage are skipped, so it can be resumed. Needs DATABASE_URL and STORAGE_DIR.
 */
import { createWriteStream, existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { and, eq, isNotNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { PgBoss } from 'pg-boss';
import type { Env } from '../config/env.js';
import { legacyMediaPath, legacyStorageKey } from '../legacy/mapping.js';
import { QUEUES } from '../modules/jobs/jobs.service.js';
import { LocalDiskStorage } from '../modules/storage/storage.js';
import * as schema from './schema/index.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const listFile = arg('list');
const fromDir = arg('from-dir');
const baseUrl = arg('base-url');
if (!listFile || (!fromDir && !baseUrl)) throw new Error('usage: legacy:media -- --list <file> (--from-dir <dir> | --base-url <https://...>)');
if (baseUrl && !baseUrl.startsWith('https://')) throw new Error('--base-url must be https');
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');

const storage = new LocalDiskStorage({ STORAGE_DIR: process.env.STORAGE_DIR ?? './data/storage' } as Env);
const paths = [...new Set(readFileSync(listFile, 'utf8').split('\n').map((l) => legacyMediaPath(`/${l.trim()}`)))].filter((p): p is string => !!p);
const tmp = await mkdtemp(join(tmpdir(), 'legacy-media-'));
const stats = { total: paths.length, alreadyThere: 0, copied: 0, missing: 0, failed: 0 };

async function fetchOne(path: string) {
  const key = legacyStorageKey(path);
  if (await storage.open(key).then((o) => (o?.stream.destroy(), !!o))) {
    stats.alreadyThere++;
    return;
  }
  const local = join(tmp, Math.random().toString(36).slice(2));
  try {
    if (fromDir) {
      const root = resolve(fromDir);
      const src = resolve(root, path);
      if (!src.startsWith(root + sep) || !existsSync(src)) {
        stats.missing++;
        return;
      }
      await storage.putFile(key, src); // copies, see below
    } else {
      const res = await fetch(`${baseUrl!.replace(/\/+$/, '')}/${path.split('/').map(encodeURIComponent).join('/')}`, { redirect: 'error' });
      if (res.status === 404) {
        stats.missing++;
        return;
      }
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      await pipeline(Readable.fromWeb(res.body as never), createWriteStream(local));
      await storage.putFile(key, local);
    }
    stats.copied++;
  } catch {
    stats.failed++;
    await rm(local, { force: true });
  }
}

// Copying (not moving) from a local folder: putFile renames, so give it a copy.
if (fromDir) {
  const { copyFile } = await import('node:fs/promises');
  const put = storage.putFile.bind(storage);
  storage.putFile = async (key: string, src: string) => {
    const copy = join(tmp, Math.random().toString(36).slice(2));
    await copyFile(src, copy);
    await put(key, copy);
  };
}

const queue = [...paths];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      await fetchOne(p);
      const done = stats.total - queue.length;
      if (done % 500 === 0) console.log(`${done}/${stats.total}`);
    }
  }),
);
await rm(tmp, { recursive: true, force: true });

// Videos whose source arrived: queue them for HLS.
const pool = new Pool({ connectionString: url, max: 2 });
const db = drizzle(pool, { schema });
const boss = new PgBoss(url);
let queued = 0;
try {
  await boss.start();
  await boss.createQueue(QUEUES.videoTranscode);
  const waiting = await db
    .select({ id: schema.courseVideos.id, sourcePath: schema.courseVideos.sourcePath })
    .from(schema.courseVideos)
    .where(and(eq(schema.courseVideos.status, 'awaiting_source'), isNotNull(schema.courseVideos.sourcePath)));
  for (const v of waiting) {
    const obj = await storage.open(v.sourcePath!);
    if (!obj) continue;
    obj.stream.destroy();
    await db.update(schema.courseVideos).set({ status: 'uploaded' }).where(eq(schema.courseVideos.id, v.id));
    await boss.send(QUEUES.videoTranscode, { videoId: v.id }, { singletonKey: v.id, expireInSeconds: 6 * 3600, retryLimit: 2 });
    queued++;
  }
} finally {
  await boss.stop();
  await pool.end();
}
console.log(JSON.stringify({ ...stats, videosQueuedForTranscode: queued }, null, 2));
