/**
 * Imports the previous system's export (one .xlsx per MongoDB collection) into
 * this database. See docs/engineering/legacy-import.md.
 *
 *   pnpm --filter api legacy:import -- --dir /secure/legacy-export \
 *        [--report /secure/report.json] [--media-list /secure/media.txt]
 *
 * Safe to run again: rows are matched by their old ids and updated.
 * The export holds real personal data: keep it OUTSIDE the repository, and the
 * output here prints counts only (no mobiles, names or amounts).
 * Against production it runs only with the owner's approval (DEC-061), and then
 * needs --i-have-owner-approval.
 */
import { writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { LegacyImporter } from '../legacy/importer.js';
import * as schema from './schema/index.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const dir = arg('dir');
if (!dir) throw new Error('usage: legacy:import -- --dir <export folder> [--report file] [--media-list file]');
const repoRoot = resolve(import.meta.dirname, '../../../..');
const rel = relative(repoRoot, resolve(dir));
if (!rel.startsWith('..') && !rel.startsWith('/')) throw new Error('the export must not live inside the repository (DEC-061)');
if (process.env.NODE_ENV === 'production' && !process.argv.includes('--i-have-owner-approval')) {
  throw new Error('production import needs the owner approval flag (DEC-061)');
}
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');

const pool = new Pool({ connectionString: url, max: 2 });
try {
  const importer = new LegacyImporter(drizzle(pool, { schema }), { dir: resolve(dir), log: (m) => console.log(m) });
  const report = await importer.run();
  const reportFile = arg('report');
  if (reportFile) writeFileSync(reportFile, JSON.stringify(report, null, 2));
  const mediaFile = arg('media-list');
  if (mediaFile) writeFileSync(mediaFile, importer.mediaPaths().join('\n') + '\n');
  console.log(JSON.stringify({ content: report.content, people: report.people, media: report.media, warnings: report.warnings.length }, null, 2));
} finally {
  await pool.end();
}
