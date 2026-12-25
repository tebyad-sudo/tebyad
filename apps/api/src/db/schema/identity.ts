import { sql } from 'drizzle-orm';
import {
  index,
  inet,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  bigserial,
  date,
} from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from './_common.js';

export const userStatus = pgEnum('user_status', ['active', 'deactivated']);

/** DEC-061 roles from the reference doc (handoff D-61). Ads role kept for later (DEC-005). */
export const adminRole = pgEnum('admin_role', [
  'super_admin',
  'tech_admin',
  'finance_admin',
  'content_admin',
  'ads_admin',
  'support_agent',
]);

export const users = pgTable(
  'users',
  {
    id: id(),
    /** Canonical 09XXXXXXXXX (packages/shared normalizeIranMobile). Identity for OTP login. */
    mobile: text('mobile').notNull(),
    firstName: text('first_name'),
    lastName: text('last_name'),
    /** Free text until the owner gives the fixed list (open question). */
    academicLevel: text('academic_level'),
    university: text('university'),
    /** Field of study (رشته), e.g. پزشکی / پرستاری. Carried over from the previous system. */
    major: text('major'),
    /** Set when required profile fields are filled. Gates AI assistant (DEC-025) and profile gift (DEC-052). */
    profileCompletedAt: timestamp('profile_completed_at', { withTimezone: true }),
    /** First-run app tour finished or skipped (DEC-069). */
    onboardedAt: timestamp('onboarded_at', { withTimezone: true }),
    /** DEC-013: no hard delete, only deactivate. */
    status: userStatus('status').notNull().default('active'),
    deactivatedAt: timestamp('deactivated_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('users_mobile_uq').on(t.mobile)],
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    role: adminRole('role').notNull(),
    grantedBy: uuid('granted_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.role] })],
);

/**
 * One row per OTP request. Only an HMAC of the code is stored.
 * Rate limiting (cooldown, per-hour cap) is computed from this table.
 */
export const otpRequests = pgTable(
  'otp_requests',
  {
    id: id(),
    mobile: text('mobile').notNull(),
    codeHash: text('code_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    verifyAttempts: integer('verify_attempts').notNull().default(0),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    /** Which SMS adapter accepted the message (failover between two providers). */
    provider: text('provider'),
    ip: inet('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('otp_requests_mobile_created_idx').on(t.mobile, t.createdAt)],
);

/**
 * Server-side sessions (no Redis, architecture row 11). The token itself lives
 * only in the client cookie; we store its HMAC.
 * DEC-011: at most N active sessions per user, no mobile/desktop distinction.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull(),
    userAgent: text('user_agent'),
    /** Human friendly label derived from user agent, shown when choosing which session to close. */
    deviceLabel: text('device_label'),
    ip: inet('ip'),
    createdAt: createdAt(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokeReason: text('revoke_reason'),
    /** Set when an admin passed the TOTP check in this session (TASK-019). */
    mfaVerifiedAt: timestamp('mfa_verified_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('sessions_token_hash_uq').on(t.tokenHash),
    index('sessions_user_active_idx').on(t.userId).where(sql`${t.revokedAt} IS NULL`),
  ],
);

/**
 * DEC-012: when a third login happens, the user is asked which session to close.
 * The verified-but-not-yet-logged-in state is held by a short-lived ticket.
 */
export const loginTickets = pgTable(
  'login_tickets',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    ticketHash: text('ticket_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('login_tickets_hash_uq').on(t.ticketHash)],
);

/** Which version of the terms page each user accepted (rules page, DEC-051). */
export const termsAcceptances = pgTable(
  'terms_acceptances',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    termsVersion: text('terms_version').notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.termsVersion] })],
);

/**
 * General audit trail for admin and money-affecting actions (content edits,
 * price changes, discount codes, manual grants). Append only.
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    ip: inet('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_logs_entity_idx').on(t.entityType, t.entityId)],
);

/**
 * Months (Tehran calendar month, first day) in which a user used the app. Written at
 * most once per session touch; feeds the "super loyal" tier (reference spec §8.1).
 */
export const userActiveMonths = pgTable(
  'user_active_months',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    month: date('month').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.month] })],
);
