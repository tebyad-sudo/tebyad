import { Global, Inject, Injectable, Logger, Module, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { PgBoss } from 'pg-boss';
import { ENV, type Env } from '../../config/env.js';
import { ErrorReporter } from '../monitoring/error-reporter.js';

/**
 * Background jobs on Postgres with pg-boss (architecture row 11: no Redis).
 *
 * JOBS_MODE:
 *  - "worker": send jobs AND run handlers/schedules (the `worker` container)
 *  - "send":   only enqueue (the API containers; scale them freely)
 *  - "off":    no queue at all (unit/e2e tests); send() is a no-op
 *
 * Handlers register themselves with `handle()` at module init; they only run in worker mode.
 */
export const QUEUES = {
  questionStatsRefresh: 'question-stats-refresh',
  articleReindex: 'article-reindex',
  notificationSend: 'notification-send',
  videoTranscode: 'video-transcode',
  ledgerReconcile: 'ledger-reconcile',
  cleanup: 'cleanup',
  paymentExpire: 'payment-expire',
  subscriptionReminder: 'subscription-reminder',
  renewalFunnel: 'renewal-funnel',
  paymentRecover: 'payment-recover',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

type Handler = (data: Record<string, unknown>) => Promise<void>;

@Injectable()
export class JobsService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(JobsService.name);
  private boss: PgBoss | null = null;
  private readonly handlers = new Map<QueueName, { fn: Handler; cron?: string }>();

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly reporter: ErrorReporter,
  ) {}

  get mode() {
    return this.env.JOBS_MODE;
  }

  /** Register a handler (and optional cron schedule, server time zone UTC). */
  handle(queue: QueueName, fn: Handler, cron?: string) {
    this.handlers.set(queue, { fn, cron });
  }

  async onModuleInit() {
    if (this.env.JOBS_MODE === 'off') return;
    this.boss = new PgBoss(this.env.DATABASE_URL);
    this.boss.on('error', (err: unknown) => this.logger.error(String(err)));
    await this.boss.start();
    for (const q of Object.values(QUEUES)) await this.boss.createQueue(q);
  }

  /** Called by the worker entrypoint after all modules registered their handlers. */
  async startWorkers() {
    if (!this.boss || this.env.JOBS_MODE !== 'worker') return;
    for (const [queue, { fn, cron }] of this.handlers) {
      await this.boss.work<Record<string, unknown>>(queue, async (jobs) => {
        for (const job of jobs) {
          try {
            await fn(job.data ?? {});
          } catch (err) {
            // Reported, then rethrown so pg-boss retries with backoff.
            this.reporter.report(err, { source: 'worker', job: queue });
            throw err;
          }
        }
      });
      if (cron) await this.boss.schedule(queue, cron);
      this.logger.log(`worker started for ${queue}${cron ? ` (cron ${cron})` : ''}`);
    }
  }

  /**
   * Enqueue a job. `singletonKey` collapses duplicates (e.g. many edits of one
   * article -> one reindex).
   */
  async send(queue: QueueName, data: Record<string, unknown>, opts: { singletonKey?: string; startAfterSeconds?: number; expireInSeconds?: number; retryLimit?: number } = {}) {
    if (!this.boss) return null;
    return this.boss.send(queue, data, {
      singletonKey: opts.singletonKey,
      startAfter: opts.startAfterSeconds,
      retryLimit: opts.retryLimit ?? 5,
      retryBackoff: true,
      ...(opts.expireInSeconds ? { expireInSeconds: opts.expireInSeconds } : {}),
    });
  }

  /** Runs a registered handler inline (tests and admin "run now"). */
  async runNow(queue: QueueName, data: Record<string, unknown> = {}) {
    const h = this.handlers.get(queue);
    if (!h) throw new Error(`no handler for ${queue}`);
    await h.fn(data);
  }

  /** Queue sizes for /api/health/ready and monitoring (null when the queue is off). */
  async backlog(): Promise<Record<string, number> | null> {
    if (!this.boss) return null;
    const out: Record<string, number> = {};
    for (const q of Object.values(QUEUES)) out[q] = (await this.boss.getQueueStats(q)).reduce((n, s) => n + s.queuedCount, 0);
    return out;
  }

  async onApplicationShutdown() {
    await this.boss?.stop({ graceful: true, timeout: 20_000 });
  }
}

@Global()
@Module({ providers: [JobsService], exports: [JobsService] })
export class JobsModule {}
