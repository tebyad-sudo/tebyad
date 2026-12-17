import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, rial } from './_common.js';
import { users } from './identity.js';

/**
 * Staging area for the previous system's export (DEC-060).
 *
 * Flow (see docs/engineering/legacy-import.md):
 *   1. An import batch loads the export file AS-IS into `legacy_users` /
 *      `legacy_purchases` (raw JSON kept for traceability).
 *   2. Mobiles are normalized; duplicates and invalid rows are reported.
 *   3. When a user logs in with OTP for the first time, the matching legacy
 *      row is linked (`matched_user_id`) and their purchases are applied as
 *      subscription periods / enrollments with source = 'legacy_import'.
 *
 * Real data is never committed to git, never used in tests, and a real import
 * runs only with the owner's explicit approval (DEC-061).
 * The column list is provisional until the real export's headers arrive.
 */
export const legacyBatchStatus = pgEnum('legacy_batch_status', ['loaded', 'validated', 'applied', 'rolled_back']);

export const legacyImportBatches = pgTable('legacy_import_batches', {
  id: id(),
  fileName: text('file_name').notNull(),
  fileSha256: text('file_sha256').notNull(),
  rowCount: integer('row_count').notNull().default(0),
  invalidRowCount: integer('invalid_row_count').notNull().default(0),
  status: legacyBatchStatus('status').notNull().default('loaded'),
  report: jsonb('report'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
});

export const legacyUsers = pgTable(
  'legacy_users',
  {
    id: id(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => legacyImportBatches.id),
    legacyId: text('legacy_id').notNull(),
    /** Normalized 09XXXXXXXXX or null when the source value is invalid. */
    mobile: text('mobile'),
    firstName: text('first_name'),
    lastName: text('last_name'),
    raw: jsonb('raw').notNull(),
    matchedUserId: uuid('matched_user_id').references(() => users.id),
    matchedAt: timestamp('matched_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('legacy_users_batch_legacy_uq').on(t.batchId, t.legacyId), index('legacy_users_mobile_idx').on(t.mobile)],
);

export const legacyPurchases = pgTable(
  'legacy_purchases',
  {
    id: id(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => legacyImportBatches.id),
    legacyUserId: uuid('legacy_user_id')
      .notNull()
      .references(() => legacyUsers.id),
    legacyPurchaseId: text('legacy_purchase_id'),
    /** e.g. subscription / package / course, as named in the export. Mapping rules are open. */
    itemType: text('item_type').notNull(),
    itemRef: text('item_ref'),
    amountRial: rial('amount_rial'),
    purchasedAt: timestamp('purchased_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    raw: jsonb('raw').notNull(),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('legacy_purchases_user_idx').on(t.legacyUserId)],
);
