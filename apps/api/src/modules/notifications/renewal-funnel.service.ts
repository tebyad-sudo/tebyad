import { randomInt } from 'node:crypto';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { InjectDb, type Db } from '../../db/database.module.js';
import { discountCodes } from '../../db/schema/index.js';
import { JobsService, QUEUES } from '../jobs/jobs.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { NotificationsService } from './notifications.service.js';

/** No look-alike characters (0/O, 1/I) so a code read from an SMS is typed right. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function personalCode(prefix: 'RN' | 'WB'): string {
  let s = prefix;
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

/**
 * Renewal funnel (reference spec §5.6, PAY-02, DEC-076). Runs hourly during the day and is
 * idempotent: each step looks for its own earlier code before making one.
 *  - `renewalDiscountDaysBefore` days before the end: a personal renewal code
 *    (`renewalDiscountPercent`, default 20%).
 *  - `winbackDaysAfter` days after the end with no new period: a personal
 *    win-back code (`winbackDiscountPercent`, default 50%).
 * Codes are single-use, subscription-only, bound to the user and valid for
 * `renewalCodeValidDays`. A percent of 0 turns that step off.
 */
@Injectable()
export class RenewalFunnelService implements OnModuleInit {
  private readonly log = new Logger(RenewalFunnelService.name);

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly jobs: JobsService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.jobs.handle(QUEUES.renewalFunnel, async () => {
      await this.run();
    }, '15 6-14 * * *'); // UTC: 9:45 to 17:45 in Tehran, so no offer SMS arrives at night
  }

  async run(): Promise<{ renewal: number; winback: number }> {
    const s = await this.settings.get();
    const renewal = s.renewalDiscountPercent > 0 ? await this.renewalOffers(s.renewalDiscountDaysBefore, s.renewalDiscountPercent, s.renewalCodeValidDays) : 0;
    const winback = s.winbackDiscountPercent > 0 ? await this.winbackOffers(s.winbackDaysAfter, s.winbackDiscountPercent, s.renewalCodeValidDays) : 0;
    if (renewal || winback) this.log.log(`renewal funnel: ${renewal} renewal, ${winback} win-back codes`);
    return { renewal, winback };
  }

  /** Paid subscribers (not trial-only) whose access ends within `daysBefore` days. */
  private async renewalOffers(daysBefore: number, percent: number, validDays: number) {
    const due = await this.db.execute<{ user_id: string; ends_at: Date }>(sql`
      SELECT p.user_id, max(p.ends_at) AS ends_at FROM subscription_periods p
      WHERE p.revoked_at IS NULL AND p.source <> 'trial'
        AND p.ends_at > now() AND p.ends_at <= now() + make_interval(days => ${daysBefore})
        AND NOT EXISTS (SELECT 1 FROM subscription_periods q WHERE q.user_id = p.user_id AND q.revoked_at IS NULL AND q.ends_at > p.ends_at)
        AND NOT EXISTS (SELECT 1 FROM discount_codes d WHERE d.user_id = p.user_id AND d.origin = 'renewal'
                        AND d.created_at > p.ends_at - make_interval(days => ${daysBefore + 1}))
      GROUP BY p.user_id
      LIMIT 5000`);
    for (const r of due.rows) await this.issue(r.user_id, 'renewal', percent, validDays);
    return due.rows.length;
  }

  /** Anyone whose last period ended `daysAfter`..`daysAfter + 7` days ago and has not come back. */
  private async winbackOffers(daysAfter: number, percent: number, validDays: number) {
    const due = await this.db.execute<{ user_id: string; ends_at: Date }>(sql`
      SELECT p.user_id, max(p.ends_at) AS ends_at FROM subscription_periods p
      WHERE p.revoked_at IS NULL
      GROUP BY p.user_id
      HAVING max(p.ends_at) <= now() - make_interval(days => ${daysAfter})
         AND max(p.ends_at) > now() - make_interval(days => ${daysAfter + 7})
         AND NOT EXISTS (SELECT 1 FROM discount_codes d WHERE d.user_id = p.user_id AND d.origin = 'winback'
                         AND d.created_at > max(p.ends_at))
      LIMIT 5000`);
    for (const r of due.rows) await this.issue(r.user_id, 'winback', percent, validDays);
    return due.rows.length;
  }

  private async issue(userId: string, origin: 'renewal' | 'winback', percent: number, validDays: number) {
    const validTo = new Date(Date.now() + validDays * 86_400_000);
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = personalCode(origin === 'renewal' ? 'RN' : 'WB');
      const rows = await this.db
        .insert(discountCodes)
        .values({ code, percentOff: percent, maxUses: 1, maxUsesPerUser: 1, validTo, scope: 'subscription', userId, origin })
        .onConflictDoNothing()
        .returning({ code: discountCodes.code });
      if (rows.length === 0) continue; // code collision, try another
      await this.notifications.notify(userId, origin === 'renewal' ? 'renewal_offer' : 'winback_offer', { percent, code, days: validDays }, ['in_app', 'sms', 'web_push']);
      return;
    }
    this.log.warn(`could not make a unique ${origin} code`);
  }
}
