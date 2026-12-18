import { Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { InjectDb, type Db } from '../../db/database.module.js';
import { JobsService, QUEUES } from '../jobs/jobs.service.js';

/**
 * Daily housekeeping in the worker. Only short-lived security records are removed;
 * audit logs, payments and the ledger are never deleted.
 */
@Injectable()
export class CleanupService implements OnModuleInit {
  private readonly log = new Logger(CleanupService.name);

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly jobs: JobsService,
  ) {}

  onModuleInit() {
    this.jobs.handle(QUEUES.cleanup, async () => {
      await this.run();
    }, '15 3 * * *');
  }

  async run() {
    const otp = await this.db.execute(sql`DELETE FROM otp_requests WHERE created_at < now() - interval '2 days'`);
    const tickets = await this.db.execute(sql`DELETE FROM login_tickets WHERE expires_at < now() - interval '1 day'`);
    const sessions = await this.db.execute(sql`DELETE FROM sessions WHERE (expires_at < now() OR revoked_at IS NOT NULL) AND created_at < now() - interval '90 days'`);
    const limits = await this.db.execute(sql`DELETE FROM rate_limits WHERE expires_at < now() AND (blocked_until IS NULL OR blocked_until < now())`);
    const result = {
      otpRequests: otp.rowCount ?? 0,
      loginTickets: tickets.rowCount ?? 0,
      sessions: sessions.rowCount ?? 0,
      rateLimits: limits.rowCount ?? 0,
    };
    this.log.log(`cleanup: ${JSON.stringify(result)}`);
    return result;
  }
}

@Module({ providers: [CleanupService], exports: [CleanupService] })
export class MaintenanceModule {}
