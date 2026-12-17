import { sql } from 'drizzle-orm';
import { bigserial, check, index, pgEnum, pgTable, text , uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, rial } from './_common.js';
import { users } from './identity.js';
import { payments } from './billing.js';

/**
 * Wallet = double-entry ledger (architecture row 16, DEC-052, DEC-053).
 *
 * - Every money movement is a `ledger_transactions` row with >= 2 `ledger_entries`.
 * - Entries of one transaction always sum to zero (enforced by a deferred
 *   constraint trigger in migration 0002_ledger_balance.sql).
 * - A user's wallet balance = -SUM(amount) of their `user_wallet` account
 *   entries (credit-normal liability; see LedgerService for the sign convention).
 * - Rows are append-only. Corrections are new reversing transactions.
 */
export const ledgerAccountType = pgEnum('ledger_account_type', [
  'user_wallet', // liability to the user
  'gateway_clearing', // money received from the payment gateway
  'promotion_expense', // profile-completion gifts and other promotions
  'subscription_revenue',
  'course_revenue',
  'withdrawal_payable', // future cash-out (disabled for now, DEC-052)
]);

export const ledgerAccounts = pgTable(
  'ledger_accounts',
  {
    id: id(),
    type: ledgerAccountType('type').notNull(),
    /** Only for user_wallet accounts. */
    userId: uuid('user_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('ledger_accounts_user_wallet_uq').on(t.userId).where(sql`${t.type} = 'user_wallet'`),
    uniqueIndex('ledger_accounts_system_uq').on(t.type).where(sql`${t.userId} IS NULL`),
    check(
      'ledger_account_owner',
      sql`(${t.type} = 'user_wallet' AND ${t.userId} IS NOT NULL) OR (${t.type} <> 'user_wallet' AND ${t.userId} IS NULL)`,
    ),
  ],
);

export const ledgerTxKind = pgEnum('ledger_tx_kind', [
  'wallet_topup',
  'profile_gift',
  'subscription_purchase',
  'course_purchase',
  'adjustment',
  'withdrawal',
]);

export const ledgerTransactions = pgTable(
  'ledger_transactions',
  {
    id: id(),
    kind: ledgerTxKind('kind').notNull(),
    /** Same key twice = same transaction (safe retries from gateway callbacks). */
    idempotencyKey: text('idempotency_key').notNull(),
    paymentId: uuid('payment_id').references(() => payments.id),
    description: text('description'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('ledger_transactions_idem_uq').on(t.idempotencyKey)],
);

export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => ledgerTransactions.id),
    accountId: uuid('account_id')
      .notNull()
      .references(() => ledgerAccounts.id),
    /** Signed Rial: positive = debit, negative = credit. */
    amountRial: rial('amount_rial').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('ledger_entries_account_idx').on(t.accountId),
    index('ledger_entries_tx_idx').on(t.transactionId),
    check('ledger_entry_nonzero', sql`${t.amountRial} <> 0`),
  ],
);
