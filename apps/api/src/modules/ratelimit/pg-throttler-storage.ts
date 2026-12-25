import type { ThrottlerStorage } from '@nestjs/throttler';
import type { Pool } from 'pg';

interface Row {
  hits: number;
  expires_ms: string;
  blocked_ms: string | null;
}

/**
 * ThrottlerStorage on Postgres so every API instance shares the same counters (TASK-016).
 *
 * One round trip per request: an UPSERT on an UNLOGGED table implements a fixed
 * window per (throttler, key). When the hit count passes the limit the key is
 * blocked for `blockDuration` (defaults to the window). Uses the pool directly
 * (not Drizzle) because it runs on every request.
 */
export class PgThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly pool: Pool) {}

  async increment(key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string) {
    const block = blockDuration > 0 ? blockDuration : ttl;
    const { rows } = await this.pool.query<Row>(
      `INSERT INTO rate_limits AS r (key, hits, expires_at)
       VALUES ($1, 1, now() + make_interval(secs => $2::float8 / 1000))
       ON CONFLICT (key) DO UPDATE SET
         hits = CASE WHEN r.expires_at <= now() THEN 1 ELSE r.hits + 1 END,
         expires_at = CASE WHEN r.expires_at <= now() THEN now() + make_interval(secs => $2::float8 / 1000) ELSE r.expires_at END,
         blocked_until = CASE
           WHEN r.blocked_until > now() THEN r.blocked_until
           WHEN (CASE WHEN r.expires_at <= now() THEN 1 ELSE r.hits + 1 END) > $3 THEN now() + make_interval(secs => $4::float8 / 1000)
           ELSE NULL END
       RETURNING hits,
         (extract(epoch FROM expires_at - now()) * 1000)::bigint::text AS expires_ms,
         CASE WHEN blocked_until > now() THEN (extract(epoch FROM blocked_until - now()) * 1000)::bigint::text END AS blocked_ms`,
      [`${throttlerName}:${key}`, ttl, limit, block],
    );
    const r = rows[0]!;
    const blockedMs = r.blocked_ms === null ? 0 : Number(r.blocked_ms);
    return {
      totalHits: r.hits,
      timeToExpire: Math.max(0, Math.ceil(Number(r.expires_ms) / 1000)),
      isBlocked: blockedMs > 0,
      timeToBlockExpire: Math.ceil(blockedMs / 1000),
    };
  }
}
