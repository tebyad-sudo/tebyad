import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { ledgerAccounts, ledgerEntries, ledgerTransactions } from '../../db/schema/index.js';

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type SystemAccountType = Exclude<(typeof ledgerAccounts.$inferInsert)['type'], 'user_wallet'>;
type TxKind = (typeof ledgerTransactions.$inferInsert)['kind'];

export interface PostingLine {
  accountId: string;
  /** Signed Rial: positive = debit, negative = credit. Lines must sum to 0. */
  amountRial: bigint;
}

/**
 * Double-entry wallet ledger (architecture row 16).
 *
 * Sign convention: debit = +, credit = -. The user wallet is a liability, so
 * money owed to the user is a CREDIT; balance = -(sum of entries).
 *
 *   top-up 100:        DR gateway_clearing +100 / CR user_wallet -100
 *   profile gift 50:   DR promotion_expense +50 / CR user_wallet  -50
 *   buy plan with 120: DR user_wallet      +120 / CR subscription_revenue -120
 *
 * The database rejects unbalanced or edited transactions (migration 0002).
 */
@Injectable()
export class LedgerService {
  constructor(@InjectDb() private readonly db: Db) {}

  /** Runs inside the caller's transaction when given, so ledger + business rows commit together. */
  private inTx<T>(outer: Tx | undefined, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return outer ? fn(outer) : this.db.transaction(fn);
  }

  async userWalletAccountId(userId: string, tx: Tx | Db = this.db): Promise<string> {
    await tx.insert(ledgerAccounts).values({ type: 'user_wallet', userId }).onConflictDoNothing();
    const [a] = await tx
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.type, 'user_wallet'), eq(ledgerAccounts.userId, userId)));
    return a!.id;
  }

  async systemAccountId(type: SystemAccountType, tx: Tx | Db = this.db): Promise<string> {
    await tx.insert(ledgerAccounts).values({ type }).onConflictDoNothing();
    const [a] = await tx
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.type, type), isNull(ledgerAccounts.userId)));
    return a!.id;
  }

  async balanceRial(userId: string, tx: Tx | Db = this.db): Promise<bigint> {
    const [row] = await tx
      .select({ sum: sql<string>`coalesce(sum(${ledgerEntries.amountRial}), 0)::text` })
      .from(ledgerEntries)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerEntries.accountId))
      .where(and(eq(ledgerAccounts.type, 'user_wallet'), eq(ledgerAccounts.userId, userId)));
    return -BigInt(row?.sum ?? '0');
  }

  /**
   * Posts one balanced transaction. Idempotent: posting the same key again
   * returns the existing transaction id without new entries.
   */
  async post(input: {
    kind: TxKind;
    idempotencyKey: string;
    lines: PostingLine[];
    paymentId?: string;
    description?: string;
    createdBy?: string;
  }, outer?: Tx): Promise<{ transactionId: string; duplicate: boolean }> {
    const sum = input.lines.reduce((s, l) => s + l.amountRial, 0n);
    if (input.lines.length < 2 || sum !== 0n || input.lines.some((l) => l.amountRial === 0n)) {
      throw new Error('Unbalanced ledger posting');
    }
    return this.inTx(outer, async (tx) => {
      const [created] = await tx
        .insert(ledgerTransactions)
        .values({
          kind: input.kind,
          idempotencyKey: input.idempotencyKey,
          paymentId: input.paymentId,
          description: input.description,
          createdBy: input.createdBy,
        })
        .onConflictDoNothing({ target: ledgerTransactions.idempotencyKey })
        .returning({ id: ledgerTransactions.id });
      if (!created) {
        const [existing] = await tx
          .select({ id: ledgerTransactions.id })
          .from(ledgerTransactions)
          .where(eq(ledgerTransactions.idempotencyKey, input.idempotencyKey));
        return { transactionId: existing!.id, duplicate: true };
      }
      await tx.insert(ledgerEntries).values(input.lines.map((l) => ({ transactionId: created.id, ...l })));
      return { transactionId: created.id, duplicate: false };
    });
  }

  /** Spends from the wallet, refusing to go below zero (row lock on the wallet account). */
  async spend(input: {
    userId: string;
    amountRial: bigint;
    revenueAccount: 'subscription_revenue' | 'course_revenue';
    kind: 'subscription_purchase' | 'course_purchase';
    idempotencyKey: string;
    paymentId?: string;
  }, outer?: Tx) {
    if (input.amountRial <= 0n) throw new Error('amount must be positive');
    return this.inTx(outer, async (tx) => {
      const walletId = await this.userWalletAccountId(input.userId, tx);
      await tx.execute(sql`SELECT 1 FROM ${ledgerAccounts} WHERE ${ledgerAccounts.id} = ${walletId} FOR UPDATE`);
      const balance = await this.balanceRial(input.userId, tx);
      if (balance < input.amountRial) {
        throw new ApiError(HttpStatus.PAYMENT_REQUIRED, 'WALLET_INSUFFICIENT', 'موجودی کیف پول کافی نیست');
      }
      const revenueId = await this.systemAccountId(input.revenueAccount, tx);
      const [created] = await tx
        .insert(ledgerTransactions)
        .values({ kind: input.kind, idempotencyKey: input.idempotencyKey, paymentId: input.paymentId })
        .onConflictDoNothing({ target: ledgerTransactions.idempotencyKey })
        .returning({ id: ledgerTransactions.id });
      if (!created) return { duplicate: true as const };
      await tx.insert(ledgerEntries).values([
        { transactionId: created.id, accountId: walletId, amountRial: input.amountRial },
        { transactionId: created.id, accountId: revenueId, amountRial: -input.amountRial },
      ]);
      return { duplicate: false as const, transactionId: created.id };
    });
  }
}
