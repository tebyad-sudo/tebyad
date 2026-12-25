import { Global, Inject, Injectable, Module } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { ENV, type Env } from '../../config/env.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { appSettings } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';

/** What the admin panel can change (DEC-069, DEC-070). Rial values travel as strings. */
export interface AppSettings {
  /** Free trial for new accounts, in days. 0 = no trial. */
  trialDays: number;
  /** People from the previous system get the trial too (owner: no). */
  legacyUsersGetTrial: boolean;
  /** Wallet gift for completing the profile. 0 = off. */
  profileGiftRial: bigint;
  walletTopupMinRial: bigint;
  /** null = no upper limit. */
  walletTopupMaxRial: bigint | null;
  /** EXAM-01: everyone may take exams and see the right option (freemium hook). */
  examsFreeToTake: boolean;
  /** EXAM-01: explanation (text, picture, audio, video) only for active subscribers. */
  examExplanationRequiresSubscription: boolean;
  /** PAY-02 renewal funnel (owner: as in the reference spec). 0 turns a step off. */
  renewalReminderDays: number;
  renewalDiscountDaysBefore: number;
  renewalDiscountPercent: number;
  winbackDaysAfter: number;
  winbackDiscountPercent: number;
  /** Days an automatic renewal code stays valid. */
  renewalCodeValidDays: number;
  /** PAY-02: a subscription that ends while the user is in the app stays open this long. */
  expiryGraceHours: number;
  /** Smart assistant questions per day (Tehran day): active subscribers / everyone else. 0 = none. */
  assistantDailyLimitSubscriber: number;
  assistantDailyLimitFree: number;
  /** Default pass mark of an exam as a percent of its total points (owner: relative). */
  examPassPercent: number;
  /** SMS (and in-app) to support agents when a user opens a ticket. */
  supportNewTicketSms: boolean;
}

/** Number settings: key, min, max. */
const NUMBER_SETTINGS = {
  trialDays: [0, 365],
  renewalReminderDays: [0, 60],
  renewalDiscountDaysBefore: [0, 60],
  renewalDiscountPercent: [0, 100],
  winbackDaysAfter: [0, 365],
  winbackDiscountPercent: [0, 100],
  renewalCodeValidDays: [1, 90],
  expiryGraceHours: [0, 48],
  assistantDailyLimitSubscriber: [0, 500],
  assistantDailyLimitFree: [0, 100],
  examPassPercent: [0, 100],
} as const;
type NumberKey = keyof typeof NUMBER_SETTINGS;

const rialString = z.string().regex(/^\d{1,15}$/, 'مبلغ نامعتبر است');

/** Partial update from the admin panel; every key optional. */
export const settingsUpdateSchema = z
  .object({
    ...(Object.fromEntries(Object.entries(NUMBER_SETTINGS).map(([k, [min, max]]) => [k, z.number().int().min(min).max(max)])) as Record<NumberKey, z.ZodNumber>),
    legacyUsersGetTrial: z.boolean(),
    examExplanationRequiresSubscription: z.boolean(),
    examsFreeToTake: z.boolean(),
    supportNewTicketSms: z.boolean(),
    profileGiftRial: rialString,
    walletTopupMinRial: rialString,
    walletTopupMaxRial: rialString.nullable(),
  })
  .partial()
  .strict();
export type SettingsUpdate = z.infer<typeof settingsUpdateSchema>;

const CACHE_MS = 30_000;

/**
 * Settings are read on hot paths (login, checkout), so they are cached in
 * process for 30 s. A write clears this instance's cache at once; other API
 * instances pick it up within 30 s, which is fine for business values.
 */
@Injectable()
export class SettingsService {
  private cache: { at: number; value: AppSettings } | null = null;

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly audit: AuditService,
  ) {}

  private defaults(): AppSettings {
    return {
      trialDays: this.env.TRIAL_DAYS,
      legacyUsersGetTrial: false,
      profileGiftRial: this.env.PROFILE_GIFT_RIAL,
      walletTopupMinRial: this.env.WALLET_TOPUP_MIN_RIAL,
      walletTopupMaxRial: this.env.WALLET_TOPUP_MAX_RIAL ?? null,
      examExplanationRequiresSubscription: true,
      examsFreeToTake: true,
      renewalReminderDays: 5,
      renewalDiscountDaysBefore: 3,
      renewalDiscountPercent: 20,
      winbackDaysAfter: 3,
      winbackDiscountPercent: 50,
      renewalCodeValidDays: 7,
      expiryGraceHours: 3,
      supportNewTicketSms: true,
      assistantDailyLimitSubscriber: this.env.ASSISTANT_DAILY_LIMIT,
      assistantDailyLimitFree: 1,
      examPassPercent: 25,
    };
  }

  async get(): Promise<AppSettings> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const rows = await this.db.select().from(appSettings);
    const stored = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    const d = this.defaults();
    const big = (k: string, fallback: bigint) => (typeof stored[k] === 'string' ? BigInt(stored[k] as string) : fallback);
    const num = (k: NumberKey) => (typeof stored[k] === 'number' ? (stored[k] as number) : d[k]);
    const bool = (k: 'legacyUsersGetTrial' | 'examExplanationRequiresSubscription' | 'examsFreeToTake' | 'supportNewTicketSms') => (typeof stored[k] === 'boolean' ? (stored[k] as boolean) : d[k]);
    const value: AppSettings = {
      ...(Object.fromEntries(Object.keys(NUMBER_SETTINGS).map((k) => [k, num(k as NumberKey)])) as Record<NumberKey, number>),
      legacyUsersGetTrial: bool('legacyUsersGetTrial'),
      examExplanationRequiresSubscription: bool('examExplanationRequiresSubscription'),
      examsFreeToTake: bool('examsFreeToTake'),
      supportNewTicketSms: bool('supportNewTicketSms'),
      profileGiftRial: big('profileGiftRial', d.profileGiftRial),
      walletTopupMinRial: big('walletTopupMinRial', d.walletTopupMinRial),
      walletTopupMaxRial: 'walletTopupMaxRial' in stored ? (stored.walletTopupMaxRial === null ? null : BigInt(stored.walletTopupMaxRial as string)) : d.walletTopupMaxRial,
    };
    this.cache = { at: Date.now(), value };
    return value;
  }

  invalidate() {
    this.cache = null;
  }

  async update(input: SettingsUpdate, actor: { userId: string; ip: string | null }): Promise<AppSettings> {
    const before = await this.get();
    const entries = Object.entries(input).filter(([, v]) => v !== undefined);
    await this.db.transaction(async (tx) => {
      for (const [key, raw] of entries) {
        // JSON literal, so `null` ("no limit") is stored as JSON null, not SQL NULL.
        const value = sql`${JSON.stringify(raw)}::jsonb`;
        await tx
          .insert(appSettings)
          .values({ key, value, updatedBy: actor.userId })
          .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedBy: actor.userId, updatedAt: new Date() } });
      }
      await this.audit.log({ actorUserId: actor.userId, ip: actor.ip, action: 'settings.update', entityType: 'app_settings', before, after: input }, tx);
    });
    this.invalidate();
    return this.get();
  }
}

/** JSON shape for the panel. */
export function settingsView(s: AppSettings) {
  return {
    ...s,
    profileGiftRial: s.profileGiftRial.toString(),
    walletTopupMinRial: s.walletTopupMinRial.toString(),
    walletTopupMaxRial: s.walletTopupMaxRial?.toString() ?? null,
  };
}

@Global()
@Module({ providers: [SettingsService], exports: [SettingsService] })
export class SettingsModule {}
