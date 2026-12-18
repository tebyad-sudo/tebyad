import { bigint, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { createdAt, updatedAt } from './_common.js';
import { users } from './identity.js';

/**
 * Shared rate-limit counters for every API instance (TASK-016).
 * Fixed window per key; rows are tiny and short-lived, so the table is
 * UNLOGGED (set in migration 0003): fast writes, emptied on a crash, which is fine
 * for counters. Expired rows are removed by the cleanup job.
 */
export const rateLimits = pgTable(
  'rate_limits',
  {
    key: text('key').primaryKey(),
    hits: integer('hits').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    blockedUntil: timestamp('blocked_until', { withTimezone: true }),
  },
  (t) => [index('rate_limits_expires_idx').on(t.expiresAt)],
);

/**
 * TOTP second factor for admin accounts (TASK-019, RFC 6238).
 * The secret is encrypted with AES-256-GCM (key derived from AUTH_PEPPER, see
 * modules/admin/totp.ts); recovery codes are stored only as HMACs.
 */
export const adminMfa = pgTable('admin_mfa', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id),
  secretEnc: text('secret_enc').notNull(),
  /** Null until the admin proves the authenticator app works with one code. */
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  /** Highest accepted 30-second step: the same code can never be used twice. */
  lastUsedStep: bigint('last_used_step', { mode: 'number' }),
  recoveryCodeHashes: jsonb('recovery_code_hashes').$type<string[]>().notNull().default([]),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
