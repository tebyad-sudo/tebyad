/**
 * Load-test users (TASK-018). Creates N FAKE users (mobiles 09998xxxxxx), gives each
 * an active subscription period and one session, and writes the raw session tokens to
 * loadtest/.tokens.json (gitignored) for the k6 scripts.
 *
 * Usage (from the repo root, against a NON-production database):
 *   pnpm --filter api loadtest:seed -- 200
 * Cleanup: pnpm --filter api loadtest:seed -- --clean
 *
 * Refuses to run when NODE_ENV=production. OTP login is not used because the load
 * test must not send SMS and must not depend on reading codes from logs.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { like, inArray } from 'drizzle-orm';
import { Pool } from 'pg';
import { hmac, randomToken } from '../common/crypto.js';
import { loadEnv } from '../config/env.js';
import * as s from './schema/index.js';

const PREFIX = '09998';
const TOKENS_FILE = resolve(import.meta.dirname, '../../../../loadtest/.tokens.json');

async function main() {
  const env = loadEnv();
  if (env.NODE_ENV === 'production') throw new Error('loadtest-seed refuses to run with NODE_ENV=production');
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 2 });
  const db = drizzle(pool, { schema: s });
  try {
    const existing = await db.select({ id: s.users.id }).from(s.users).where(like(s.users.mobile, `${PREFIX}%`));
    const ids = existing.map((u) => u.id);
    if (ids.length) {
      // Only rows owned by load-test users; everything they created during a run goes too.
      await db.delete(s.sessions).where(inArray(s.sessions.userId, ids));
      await db.delete(s.subscriptionPeriods).where(inArray(s.subscriptionPeriods.userId, ids));
      await db.delete(s.examAttempts).where(inArray(s.examAttempts.userId, ids));
    }
    if (args[0] === '--clean') {
      if (ids.length) await db.delete(s.users).where(inArray(s.users.id, ids)).catch(() => console.warn('some load-test users still have rows; left in place'));
      console.log(`removed load-test data for ${ids.length} users`);
      return;
    }
    const count = Math.min(Math.max(Number(args[0] ?? 100), 1), 99_999);
    const now = new Date();
    const end = new Date(now.getTime() + 7 * 86_400_000);
    const tokens: string[] = [];
    for (let start = 0; start < count; start += 500) {
      const batch = Array.from({ length: Math.min(500, count - start) }, (_, i) => `${PREFIX}${String(start + i).padStart(6, '0')}`);
      const rows = await db
        .insert(s.users)
        .values(batch.map((mobile) => ({ mobile, firstName: 'کاربر', lastName: 'آزمون بار' })))
        .onConflictDoUpdate({ target: s.users.mobile, set: { status: 'active' } })
        .returning({ id: s.users.id });
      await db.insert(s.subscriptionPeriods).values(rows.map((r) => ({ userId: r.id, source: 'admin_grant' as const, startsAt: now, endsAt: end, note: 'load test' })));
      const batchTokens = rows.map(() => randomToken());
      await db.insert(s.sessions).values(
        rows.map((r, i) => ({ userId: r.id, tokenHash: hmac(env.AUTH_PEPPER, batchTokens[i]!), userAgent: 'k6', deviceLabel: 'load test', expiresAt: end })),
      );
      tokens.push(...batchTokens);
    }
    writeFileSync(TOKENS_FILE, JSON.stringify(tokens));
    console.log(`created ${count} load-test users; tokens in ${TOKENS_FILE}`);
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
