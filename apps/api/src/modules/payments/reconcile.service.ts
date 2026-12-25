import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { InjectDb, type Db } from '../../db/database.module.js';
import { AuditService } from '../audit/audit.service.js';
import { JobsService, QUEUES } from '../jobs/jobs.service.js';
import { PaymentsService } from './payments.service.js';

export interface ReconcileReport {
  checkedAt: string;
  ok: boolean;
  /** Sum of every ledger entry; must be 0. */
  ledgerTotalRial: string;
  /** Paid payments that moved money but have no ledger transaction. */
  paidWithoutLedger: string[];
  /** Ledger transactions linked to a payment that is not paid. */
  ledgerWithoutPaid: string[];
  /** Wallets below zero (must never happen). */
  negativeWallets: string[];
  /** Discount codes used more than max_uses (possible after a late callback). */
  overusedDiscounts: string[];
  /** Per-day gateway totals for matching against the gateway's settlement report. */
  gatewayDaily: { day: string; gateway: string; count: number; totalRial: string }[];
}

/**
 * Daily financial reconciliation (DEC-053). Read-only checks; the result is
 * written to audit_logs (action `ledger.reconcile`) and returned to finance admins.
 */
@Injectable()
export class ReconcileService implements OnModuleInit {
  private readonly log = new Logger(ReconcileService.name);

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly payments: PaymentsService,
  ) {}

  onModuleInit() {
    this.jobs.handle(QUEUES.ledgerReconcile, async () => {
      await this.run();
    }, '30 0 * * *');
    this.jobs.handle(QUEUES.paymentExpire, async () => {
      await this.payments.expirePending();
    }, '*/5 * * * *');
    this.jobs.handle(QUEUES.paymentRecover, async () => {
      await this.payments.recoverVerified();
    }, '*/10 * * * *');
  }

  async run(): Promise<ReconcileReport> {
    const q = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => (await this.db.execute<T>(query)).rows;
    const [total] = await q<{ total: string }>(sql`SELECT coalesce(sum(amount_rial), 0)::text AS total FROM ledger_entries`);
    const paidWithoutLedger = await q<{ id: string }>(sql`
      SELECT p.id FROM payments p
      WHERE p.status = 'paid' AND p.amount_rial - p.discount_rial > 0
        AND NOT EXISTS (SELECT 1 FROM ledger_transactions t WHERE t.payment_id = p.id)`);
    const ledgerWithoutPaid = await q<{ id: string }>(sql`
      SELECT t.id FROM ledger_transactions t JOIN payments p ON p.id = t.payment_id WHERE p.status <> 'paid'`);
    const negativeWallets = await q<{ user_id: string }>(sql`
      SELECT a.user_id FROM ledger_accounts a JOIN ledger_entries e ON e.account_id = a.id
      WHERE a.type = 'user_wallet' GROUP BY a.user_id HAVING sum(e.amount_rial) > 0`);
    const overused = await q<{ code: string }>(sql`
      SELECT d.code FROM discount_codes d
      JOIN discount_redemptions r ON r.discount_code_id = d.id
      JOIN payments p ON p.id = r.payment_id AND p.status = 'paid'
      WHERE d.max_uses IS NOT NULL GROUP BY d.id HAVING count(*) > d.max_uses`);
    const daily = await q<{ day: string; gateway: string; count: number; total: string }>(sql`
      SELECT to_char(date_trunc('day', paid_at AT TIME ZONE 'Asia/Tehran'), 'YYYY-MM-DD') AS day, gateway,
             count(*)::int AS count, sum(amount_rial - discount_rial)::text AS total
      FROM payments WHERE status = 'paid' AND paid_at > now() - interval '2 days' AND gateway NOT IN ('wallet', 'none')
      GROUP BY 1, 2 ORDER BY 1, 2`);

    const report: ReconcileReport = {
      checkedAt: new Date().toISOString(),
      ok: false,
      ledgerTotalRial: total?.total ?? '0',
      paidWithoutLedger: paidWithoutLedger.map((r) => r.id),
      ledgerWithoutPaid: ledgerWithoutPaid.map((r) => r.id),
      negativeWallets: negativeWallets.map((r) => r.user_id),
      overusedDiscounts: overused.map((r) => r.code),
      gatewayDaily: daily.map((d) => ({ day: d.day, gateway: d.gateway, count: d.count, totalRial: d.total })),
    };
    report.ok =
      report.ledgerTotalRial === '0' &&
      report.paidWithoutLedger.length === 0 &&
      report.ledgerWithoutPaid.length === 0 &&
      report.negativeWallets.length === 0 &&
      report.overusedDiscounts.length === 0;
    if (!report.ok) this.log.error(`reconcile found problems: ${JSON.stringify(report)}`);
    await this.audit.log({ actorUserId: null, action: 'ledger.reconcile', entityType: 'ledger', after: report });
    return report;
  }
}
