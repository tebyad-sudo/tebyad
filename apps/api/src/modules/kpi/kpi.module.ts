import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Injectable, Module, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { buildXlsx, XLSX_MIME } from '../../common/xlsx.js';
import { ApiError } from '../../common/errors.js';
import { clientIp } from '../../common/request-info.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { manualFinancialEntries } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { type AuthContext, CurrentAuth } from '../auth/auth.guard.js';
import { type AdminRole, Roles } from '../auth/roles.js';
import { type Breakdown, financeExtra, lifetimeValue, ltvCac, opsSection, productExtra, supportExtra } from './kpi-extra.js';

/**
 * Management dashboard (reference spec §8.2). Each section is shown only to the
 * roles the spec names; super_admin sees all. Only aggregates, never personal
 * data. Figures come from live tables; DAU/MAU use session activity, so they
 * describe "now" (last 24 h / 30 days) and do not follow the date range.
 */
export type KpiSection = 'finance' | 'marketing' | 'product' | 'support' | 'tech' | 'ops';
export interface Kpi {
  key: string;
  label: string;
  value: number | null;
  unit?: 'rial' | 'percent' | 'hours' | 'count';
}

const SECTION_ROLES: Record<KpiSection, AdminRole[]> = {
  finance: ['finance_admin'],
  marketing: ['ads_admin', 'finance_admin'],
  product: ['content_admin'],
  support: ['support_agent'],
  tech: ['tech_admin'],
  ops: ['tech_admin'],
};

const rangeSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  /** Instead of `from`: the last N days up to `to`. */
  days: z.coerce.number().int().min(1).max(3660).optional(),
});

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

@Injectable()
export class KpiService {
  constructor(@InjectDb() private readonly db: Db) {}

  sectionsFor(roles: string[]): KpiSection[] {
    if (roles.includes('super_admin')) return Object.keys(SECTION_ROLES) as KpiSection[];
    return (Object.entries(SECTION_ROLES) as [KpiSection, AdminRole[]][]).filter(([, r]) => r.some((x) => roles.includes(x))).map(([s]) => s);
  }

  async dashboard(roles: string[], from: Date, to: Date) {
    const sections = this.sectionsFor(roles);
    const out: Partial<Record<KpiSection, Kpi[]>> = {};
    const breakdowns: Partial<Record<KpiSection, Breakdown[]>> = {};
    const withExtra = async (base: Kpi[], extra: { kpis: Kpi[]; breakdowns: Breakdown[] }, s: KpiSection) => {
      breakdowns[s] = extra.breakdowns;
      return [...base, ...extra.kpis];
    };
    const compute: Record<KpiSection, () => Promise<Kpi[]>> = {
      finance: async () => withExtra(await this.finance(from, to), await financeExtra(this.db, from, to), 'finance'),
      marketing: async () => {
        const list = await this.marketing(from, to);
        return [...list, ltvCac(await lifetimeValue(this.db), list.find((k) => k.key === 'cac')?.value ?? null)];
      },
      product: async () => withExtra(await this.product(from, to), await productExtra(this.db, from, to), 'product'),
      support: async () => [...(await this.support(from, to)), ...(await supportExtra(this.db, from, to))],
      tech: () => this.tech(from, to),
      ops: async () => withExtra([], await opsSection(this.db, from, to), 'ops'),
    };
    for (const s of sections) out[s] = await compute[s]();
    return { from, to, sections: out, breakdowns };
  }

  private async one<T extends Record<string, unknown>>(q: ReturnType<typeof sql>): Promise<T> {
    const r = await this.db.execute<T>(q);
    return r.rows[0] as T;
  }

  private async finance(from: Date, to: Date): Promise<Kpi[]> {
    // MRR: paid subscription periods active now, payable amount spread per 30 days.
    const mrr = await this.one<{ mrr: string | null }>(sql`
      SELECT sum((p.amount_rial - p.discount_rial)::numeric * 30 / greatest(1, extract(epoch FROM (sp.ends_at - sp.starts_at)) / 86400))::bigint AS mrr
      FROM subscription_periods sp JOIN payments p ON p.id = sp.payment_id
      WHERE sp.revoked_at IS NULL AND sp.starts_at <= now() AND sp.ends_at > now() AND p.status = 'paid'`);
    const rev = await this.one<{ total: string | null; subs: string | null; products: string | null; buyers: number; users: number }>(sql`
      SELECT sum(amount_rial - discount_rial) FILTER (WHERE purpose <> 'wallet_topup') AS total,
             sum(amount_rial - discount_rial) FILTER (WHERE purpose = 'subscription') AS subs,
             sum(amount_rial - discount_rial) FILTER (WHERE purpose IN ('product', 'course')) AS products,
             count(DISTINCT user_id) FILTER (WHERE purpose <> 'wallet_topup')::int AS buyers,
             (SELECT count(*)::int FROM users WHERE created_at < ${to}) AS users
      FROM payments WHERE status = 'paid' AND paid_at >= ${from} AND paid_at < ${to}`);
    const funnel = await this.one<{ paid: number; failed: number; abandoned: number; total: number }>(sql`
      SELECT count(*) FILTER (WHERE status = 'paid')::int AS paid, count(*) FILTER (WHERE status = 'failed')::int AS failed,
             count(*) FILTER (WHERE status = 'cancelled')::int AS abandoned, count(*)::int AS total
      FROM payments WHERE created_at >= ${from} AND created_at < ${to} AND gateway NOT IN ('wallet', 'none')`);
    // Renewal: users whose paid access ended in the range, and how many bought again by 30 days after.
    const renew = await this.one<{ ended: number; renewed: number }>(sql`
      WITH ended AS (
        SELECT sp.user_id, max(sp.ends_at) AS ends_at FROM subscription_periods sp
        WHERE sp.revoked_at IS NULL AND sp.source IN ('purchase', 'wallet_purchase')
        GROUP BY sp.user_id HAVING max(sp.ends_at) >= ${from} AND max(sp.ends_at) < ${to}
      )
      SELECT count(*)::int AS ended,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM payments p WHERE p.user_id = e.user_id AND p.purpose = 'subscription' AND p.status = 'paid'
                                       AND p.paid_at >= e.ends_at - interval '30 days' AND p.paid_at < e.ends_at + interval '30 days'))::int AS renewed
      FROM ended e`);
    const manual = await this.one<{ income: string | null; expense: string | null }>(sql`
      SELECT sum(amount_rial) FILTER (WHERE kind IN ('ads_income', 'b2b_income', 'other_income')) AS income,
             sum(amount_rial) FILTER (WHERE kind IN ('ad_spend', 'other_expense')) AS expense
      FROM manual_financial_entries WHERE occurred_on >= ${from}::date AND occurred_on <= ${to}::date`);
    const total = Number(rev.total ?? 0);
    return [
      { key: 'other_income', label: 'درآمد خارج از اپ (تبلیغات، سازمانی؛ ثبت دستی)', value: Number(manual.income ?? 0), unit: 'rial' },
      { key: 'manual_expense', label: 'هزینه‌های ثبت‌شده (تبلیغات و سایر)', value: Number(manual.expense ?? 0), unit: 'rial' },
      { key: 'mrr', label: 'MRR (درآمد ماهانه تکرارشونده)', value: Number(mrr.mrr ?? 0), unit: 'rial' },
      { key: 'arr', label: 'ARR (سالانه)', value: Number(mrr.mrr ?? 0) * 12, unit: 'rial' },
      { key: 'revenue', label: 'درآمد بازه (بدون شارژ کیف پول)', value: total, unit: 'rial' },
      { key: 'revenue_subscription', label: 'سهم اشتراک', value: Number(rev.subs ?? 0), unit: 'rial' },
      { key: 'revenue_products', label: 'سهم دوره و محتوای تکی', value: Number(rev.products ?? 0), unit: 'rial' },
      { key: 'arpu', label: 'ARPU', value: rev.users > 0 ? Math.round(total / rev.users) : null, unit: 'rial' },
      { key: 'arppu', label: 'ARPPU', value: rev.buyers > 0 ? Math.round(total / rev.buyers) : null, unit: 'rial' },
      { key: 'payments_paid', label: 'پرداخت موفق درگاه', value: funnel.paid, unit: 'count' },
      { key: 'payments_failed', label: 'پرداخت ناموفق', value: funnel.failed, unit: 'count' },
      { key: 'payments_abandoned', label: 'ورود به درگاه بدون پرداخت', value: funnel.abandoned, unit: 'count' },
      { key: 'payment_success_rate', label: 'نرخ موفقیت درگاه', value: pct(funnel.paid, funnel.total), unit: 'percent' },
      { key: 'renewal_rate', label: 'نرخ تمدید', value: pct(renew.renewed, renew.ended), unit: 'percent' },
      { key: 'churn_rate', label: 'نرخ ریزش', value: renew.ended > 0 ? Math.round((1 - renew.renewed / renew.ended) * 1000) / 10 : null, unit: 'percent' },
    ];
  }

  private async marketing(from: Date, to: Date): Promise<Kpi[]> {
    const promo = await this.one<{ used: number; paid: number }>(sql`
      SELECT count(*)::int AS used, count(*) FILTER (WHERE p.status = 'paid')::int AS paid
      FROM discount_redemptions r JOIN payments p ON p.id = r.payment_id
      WHERE r.created_at >= ${from} AND r.created_at < ${to}`);
    const funnel = await this.one<{ renewal: number; renewal_paid: number; winback: number; winback_paid: number }>(sql`
      SELECT count(*) FILTER (WHERE d.origin = 'renewal')::int AS renewal,
             count(*) FILTER (WHERE d.origin = 'renewal' AND EXISTS (SELECT 1 FROM discount_redemptions r JOIN payments p ON p.id = r.payment_id WHERE r.discount_code_id = d.id AND p.status = 'paid'))::int AS renewal_paid,
             count(*) FILTER (WHERE d.origin = 'winback')::int AS winback,
             count(*) FILTER (WHERE d.origin = 'winback' AND EXISTS (SELECT 1 FROM discount_redemptions r JOIN payments p ON p.id = r.payment_id WHERE r.discount_code_id = d.id AND p.status = 'paid'))::int AS winback_paid
      FROM discount_codes d WHERE d.created_at >= ${from} AND d.created_at < ${to}`);
    const sms = await this.one<{ total: number; sent: number }>(sql`
      SELECT count(*)::int AS total, count(*) FILTER (WHERE status IN ('sent', 'read'))::int AS sent
      FROM notifications WHERE channel = 'sms' AND created_at >= ${from} AND created_at < ${to}`);
    const utm = await this.one<{ touches: number; paid: number }>(sql`
      SELECT (SELECT count(*)::int FROM utm_touches WHERE created_at >= ${from} AND created_at < ${to}) AS touches,
             (SELECT count(*)::int FROM payments WHERE utm_touch_id IS NOT NULL AND status = 'paid' AND paid_at >= ${from} AND paid_at < ${to}) AS paid`);
    // Advertising spend is entered by hand (manual_financial_entries); CAC and ROAS need it.
    const ads = await this.one<{ spend: string | null; new_buyers: number; revenue: string | null; utm_revenue: string | null }>(sql`
      SELECT (SELECT sum(amount_rial) FROM manual_financial_entries WHERE kind = 'ad_spend' AND occurred_on >= ${from}::date AND occurred_on <= ${to}::date) AS spend,
             (SELECT count(*)::int FROM (SELECT user_id FROM payments WHERE status = 'paid' AND purpose <> 'wallet_topup' AND amount_rial > discount_rial
                GROUP BY user_id HAVING min(paid_at) >= ${from} AND min(paid_at) < ${to}) f) AS new_buyers,
             (SELECT sum(amount_rial - discount_rial) FROM payments WHERE status = 'paid' AND purpose <> 'wallet_topup' AND paid_at >= ${from} AND paid_at < ${to}) AS revenue,
             (SELECT sum(amount_rial - discount_rial) FROM payments WHERE status = 'paid' AND purpose <> 'wallet_topup' AND utm_touch_id IS NOT NULL AND paid_at >= ${from} AND paid_at < ${to}) AS utm_revenue`);
    const spend = Number(ads.spend ?? 0);
    const ratio = (n: number) => (spend > 0 ? Math.round((n / spend) * 100) / 100 : null);
    return [
      { key: 'ad_spend', label: 'هزینه تبلیغات (ثبت دستی)', value: spend, unit: 'rial' },
      { key: 'cac', label: 'CAC (هزینه جذب هر خریدار جدید)', value: spend > 0 && ads.new_buyers > 0 ? Math.round(spend / ads.new_buyers) : null, unit: 'rial' },
      { key: 'new_buyers', label: 'خریدار جدید (اولین خرید)', value: ads.new_buyers, unit: 'count' },
      { key: 'roas', label: 'ROAS کل (درآمد ÷ هزینه تبلیغات)', value: ratio(Number(ads.revenue ?? 0)) },
      { key: 'roas_utm', label: 'ROAS کمپین‌ها (درآمد منتسب به UTM ÷ هزینه)', value: ratio(Number(ads.utm_revenue ?? 0)) },
      { key: 'promo_conversion', label: 'نرخ تبدیل کد تخفیف', value: pct(promo.paid, promo.used), unit: 'percent' },
      { key: 'promo_paid', label: 'خرید موفق با کد تخفیف', value: promo.paid, unit: 'count' },
      { key: 'renewal_codes', label: 'کد تمدید خودکار صادرشده', value: funnel.renewal, unit: 'count' },
      { key: 'renewal_codes_rate', label: 'نرخ استفاده از کد تمدید', value: pct(funnel.renewal_paid, funnel.renewal), unit: 'percent' },
      { key: 'winback_codes', label: 'کد بازگشت صادرشده', value: funnel.winback, unit: 'count' },
      { key: 'winback_codes_rate', label: 'نرخ استفاده از کد بازگشت', value: pct(funnel.winback_paid, funnel.winback), unit: 'percent' },
      { key: 'sms_delivery', label: 'نرخ ارسال موفق پیامک', value: pct(sms.sent, sms.total), unit: 'percent' },
      { key: 'utm_touches', label: 'ورود از لینک‌های کمپین (UTM)', value: utm.touches, unit: 'count' },
      { key: 'utm_paid', label: 'خرید موفق منتسب به کمپین', value: utm.paid, unit: 'count' },
    ];
  }

  private async product(from: Date, to: Date): Promise<Kpi[]> {
    const active = await this.one<{ dau: number; mau: number; new_users: number }>(sql`
      SELECT (SELECT count(DISTINCT user_id)::int FROM sessions WHERE last_seen_at > now() - interval '1 day') AS dau,
             (SELECT count(DISTINCT user_id)::int FROM sessions WHERE last_seen_at > now() - interval '30 days') AS mau,
             (SELECT count(*)::int FROM users WHERE created_at >= ${from} AND created_at < ${to}) AS new_users`);
    const use = await this.one<{ attempts: number; answers: number; reviews: number; reviewers: number; certs: number; searches: number; zero: number; views: string | null }>(sql`
      SELECT (SELECT count(*)::int FROM exam_attempts WHERE started_at >= ${from} AND started_at < ${to}) AS attempts,
             (SELECT count(*)::int FROM attempt_answers WHERE answered_at >= ${from} AND answered_at < ${to}) AS answers,
             (SELECT count(*)::int FROM flashcard_review_logs WHERE reviewed_at >= ${from} AND reviewed_at < ${to}) AS reviews,
             (SELECT count(DISTINCT user_id)::int FROM flashcard_review_logs WHERE reviewed_at >= ${from} AND reviewed_at < ${to}) AS reviewers,
             (SELECT count(*)::int FROM certificates WHERE issued_at >= ${from} AND issued_at < ${to}) AS certs,
             (SELECT count(*)::int FROM search_logs WHERE created_at >= ${from} AND created_at < ${to}) AS searches,
             (SELECT count(*)::int FROM search_logs WHERE result_count = 0 AND created_at >= ${from} AND created_at < ${to}) AS zero,
             (SELECT sum(view_count) FROM clinical_articles) AS views`);
    return [
      { key: 'dau', label: 'کاربران فعال روزانه (DAU، ۲۴ ساعت اخیر)', value: active.dau, unit: 'count' },
      { key: 'mau', label: 'کاربران فعال ماهانه (MAU، ۳۰ روز اخیر)', value: active.mau, unit: 'count' },
      { key: 'stickiness', label: 'چسبندگی (DAU/MAU)', value: pct(active.dau, active.mau), unit: 'percent' },
      { key: 'new_users', label: 'ثبت‌نام جدید', value: active.new_users, unit: 'count' },
      { key: 'exam_attempts', label: 'شروع آزمون', value: use.attempts, unit: 'count' },
      { key: 'exam_answers', label: 'تست زده‌شده', value: use.answers, unit: 'count' },
      { key: 'flashcard_reviews', label: 'مرور فلش‌کارت', value: use.reviews, unit: 'count' },
      { key: 'flashcard_reviewers', label: 'کاربران مرورکننده فلش‌کارت', value: use.reviewers, unit: 'count' },
      { key: 'certificates', label: 'گواهی صادرشده', value: use.certs, unit: 'count' },
      { key: 'zero_search_rate', label: 'نرخ جستجوی بی‌نتیجه', value: pct(use.zero, use.searches), unit: 'percent' },
      { key: 'clinical_views', label: 'بازدید کل مطالب بالینی', value: Number(use.views ?? 0), unit: 'count' },
    ];
  }

  private async support(from: Date, to: Date): Promise<Kpi[]> {
    const t = await this.one<{ opened: number; frt_h: number | null; closed: number; mttr_h: number | null; waiting: number; mau: number }>(sql`
      SELECT (SELECT count(*)::int FROM support_tickets WHERE created_at >= ${from} AND created_at < ${to}) AS opened,
             (SELECT avg(extract(epoch FROM (m.first_staff - t.created_at)) / 3600)::float8 FROM support_tickets t
                CROSS JOIN LATERAL (SELECT min(created_at) AS first_staff FROM ticket_messages WHERE ticket_id = t.id AND is_staff) m
                WHERE t.created_at >= ${from} AND t.created_at < ${to} AND m.first_staff IS NOT NULL) AS frt_h,
             (SELECT count(*)::int FROM support_tickets WHERE status = 'closed' AND updated_at >= ${from} AND updated_at < ${to}) AS closed,
             (SELECT avg(extract(epoch FROM (updated_at - created_at)) / 3600)::float8 FROM support_tickets WHERE status = 'closed' AND updated_at >= ${from} AND updated_at < ${to}) AS mttr_h,
             (SELECT count(*)::int FROM support_tickets WHERE status = 'waiting_staff') AS waiting,
             (SELECT count(DISTINCT user_id)::int FROM sessions WHERE last_seen_at > now() - interval '30 days') AS mau`);
    const csat = await this.one<{ avg: number | null; n: number; happy: number }>(sql`
      SELECT avg(rating)::float8 AS avg, count(*)::int AS n, count(*) FILTER (WHERE rating >= 4)::int AS happy
      FROM support_tickets WHERE rating IS NOT NULL AND rated_at >= ${from} AND rated_at < ${to}`);
    const r1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
    return [
      { key: 'tickets_opened', label: 'تیکت ثبت‌شده', value: t.opened, unit: 'count' },
      { key: 'tickets_waiting', label: 'تیکت منتظر پشتیبان (الان)', value: t.waiting, unit: 'count' },
      { key: 'frt', label: 'میانگین زمان اولین پاسخ (FRT)', value: r1(t.frt_h), unit: 'hours' },
      { key: 'tickets_closed', label: 'تیکت بسته‌شده', value: t.closed, unit: 'count' },
      { key: 'mttr', label: 'میانگین زمان حل (MTTR)', value: r1(t.mttr_h), unit: 'hours' },
      { key: 'csat_avg', label: 'میانگین رضایت از پاسخ (از ۵)', value: r1(csat.avg), unit: 'count' },
      { key: 'csat_rate', label: 'رضایت (امتیاز ۴ و ۵)', value: pct(csat.happy, csat.n), unit: 'percent' },
      { key: 'tickets_per_active', label: 'تیکت به ازای ۱۰۰ کاربر فعال ماهانه', value: t.mau > 0 ? Math.round((t.opened / t.mau) * 1000) / 10 : null, unit: 'count' },
    ];
  }

  private async tech(from: Date, to: Date): Promise<Kpi[]> {
    const t = await this.one<{ otp: number; gw_total: number; gw_failed: number; jobs_failed: number; push_failed: number }>(sql`
      SELECT (SELECT count(*)::int FROM otp_requests WHERE created_at >= ${from} AND created_at < ${to}) AS otp,
             (SELECT count(*)::int FROM payments WHERE gateway NOT IN ('wallet', 'none') AND created_at >= ${from} AND created_at < ${to}) AS gw_total,
             (SELECT count(*)::int FROM payments WHERE gateway NOT IN ('wallet', 'none') AND status = 'failed' AND created_at >= ${from} AND created_at < ${to}) AS gw_failed,
             (SELECT count(*)::int FROM notifications WHERE status = 'failed' AND channel = 'sms' AND created_at >= ${from} AND created_at < ${to}) AS jobs_failed,
             (SELECT count(*)::int FROM notifications WHERE status = 'failed' AND channel = 'web_push' AND created_at >= ${from} AND created_at < ${to}) AS push_failed`);
    return [
      { key: 'otp_sent', label: 'کد ورود ارسال‌شده', value: t.otp, unit: 'count' },
      { key: 'gateway_error_rate', label: 'درصد پرداخت ناموفق درگاه', value: pct(t.gw_failed, t.gw_total), unit: 'percent' },
      { key: 'sms_failed', label: 'پیامک ناموفق', value: t.jobs_failed, unit: 'count' },
      { key: 'push_failed', label: 'اعلان ناموفق', value: t.push_failed, unit: 'count' },
    ];
  }
}

const SECTION_TITLES: Record<KpiSection, string> = { finance: 'مالی و درآمدی', marketing: 'بازاریابی و تبلیغات', product: 'محصول و محتوا', support: 'پشتیبانی', tech: 'فنی و پایداری', ops: 'عملیات ادمین و امنیت' };

/** CSV with a BOM so Excel opens Persian text correctly. */
export function kpiCsv(sections: Partial<Record<KpiSection, Kpi[]>>): string {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = ['حوزه,شاخص,مقدار,واحد'];
  for (const [s, list] of Object.entries(sections) as [KpiSection, Kpi[]][]) {
    for (const k of list) lines.push([esc(SECTION_TITLES[s]), esc(k.label), k.value ?? '', k.unit ?? ''].join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const UNIT_LABEL: Record<string, string> = { rial: 'ریال', percent: 'درصد', hours: 'ساعت', count: 'تعداد' };

export function kpiXlsx(sections: Partial<Record<KpiSection, Kpi[]>>, from: Date, to: Date): Buffer {
  const rows: (string | number | null)[][] = [
    ['داشبورد شاخص‌های طبیاد', `از ${from.toISOString().slice(0, 10)} تا ${to.toISOString().slice(0, 10)}`],
    [],
    ['حوزه', 'شاخص', 'مقدار', 'واحد'],
  ];
  for (const [s, list] of Object.entries(sections) as [KpiSection, Kpi[]][]) {
    for (const k of list) rows.push([SECTION_TITLES[s], k.label, k.value, k.unit ? UNIT_LABEL[k.unit] ?? k.unit : '']);
  }
  return buildXlsx(rows, { sheetName: 'KPI' });
}

const ALL_KPI_ROLES: AdminRole[] = ['finance_admin', 'ads_admin', 'content_admin', 'support_agent', 'tech_admin'];

@Controller('admin/kpis')
@Roles(...ALL_KPI_ROLES)
export class KpiController {
  constructor(private readonly svc: KpiService) {}

  private range(q: z.infer<typeof rangeSchema>) {
    const to = q.to ?? new Date();
    const from = q.from ?? new Date(to.getTime() - (q.days ?? 30) * 86_400_000);
    return { from, to };
  }

  @Get()
  get(@CurrentAuth() auth: AuthContext, @Query({ schema: rangeSchema }) q: z.infer<typeof rangeSchema>) {
    const { from, to } = this.range(q);
    return this.svc.dashboard(auth.roles ?? [], from, to);
  }

  @Get('export.xlsx')
  async xlsx(@CurrentAuth() auth: AuthContext, @Query({ schema: rangeSchema }) q: z.infer<typeof rangeSchema>, @Res() res: Response) {
    const { from, to } = this.range(q);
    const d = await this.svc.dashboard(auth.roles ?? [], from, to);
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="tebyad-kpi-${to.toISOString().slice(0, 10)}.xlsx"`);
    res.send(kpiXlsx(d.sections, from, to));
  }

  @Get('export.csv')
  async csv(@CurrentAuth() auth: AuthContext, @Query({ schema: rangeSchema }) q: z.infer<typeof rangeSchema>, @Res() res: Response) {
    const { from, to } = this.range(q);
    const d = await this.svc.dashboard(auth.roles ?? [], from, to);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="tebyad-kpi-${to.toISOString().slice(0, 10)}.csv"`);
    res.send(kpiCsv(d.sections));
  }
}

export const MANUAL_ENTRY_KINDS = ['ad_spend', 'ads_income', 'b2b_income', 'other_income', 'other_expense'] as const;
const entrySchema = z.object({
  kind: z.enum(MANUAL_ENTRY_KINDS),
  amountRial: z.string().regex(/^[1-9]\d{0,15}$/),
  occurredOn: z.iso.date(),
  campaign: z.string().trim().max(120).optional(),
  note: z.string().trim().max(500).optional(),
});
const entryListSchema = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() });

/**
 * Money outside the app (reference spec §8.2): ad spend for CAC/ROAS, advertising and
 * B2B income. Finance enters and removes rows; each change is audited.
 */
@Injectable()
export class ManualEntriesService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async list(q: z.infer<typeof entryListSchema>) {
    const rows = await this.db
      .select()
      .from(manualFinancialEntries)
      .where(and(q.from ? gte(manualFinancialEntries.occurredOn, q.from) : undefined, q.to ? lte(manualFinancialEntries.occurredOn, q.to) : undefined))
      .orderBy(desc(manualFinancialEntries.occurredOn), desc(manualFinancialEntries.createdAt))
      .limit(500);
    return rows.map((r) => ({ ...r, amountRial: r.amountRial.toString() }));
  }

  async create(actor: { userId: string; ip: string | null }, dto: z.infer<typeof entrySchema>) {
    const [row] = await this.db
      .insert(manualFinancialEntries)
      .values({ kind: dto.kind, amountRial: BigInt(dto.amountRial), occurredOn: dto.occurredOn, campaign: dto.campaign || null, note: dto.note || null, createdBy: actor.userId })
      .returning();
    await this.audit.log({ actorUserId: actor.userId, ip: actor.ip, action: 'finance.manual_entry.create', entityType: 'manual_financial_entry', entityId: row!.id, after: { ...dto } });
    return { ...row!, amountRial: row!.amountRial.toString() };
  }

  async remove(actor: { userId: string; ip: string | null }, id: string) {
    const [row] = await this.db.delete(manualFinancialEntries).where(eq(manualFinancialEntries.id, id)).returning();
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, 'ENTRY_NOT_FOUND', 'ردیف پیدا نشد');
    await this.audit.log({ actorUserId: actor.userId, ip: actor.ip, action: 'finance.manual_entry.delete', entityType: 'manual_financial_entry', entityId: id, before: { ...row, amountRial: row.amountRial.toString() } });
  }
}

@Controller('admin/finance/manual-entries')
@Roles('finance_admin', 'ads_admin')
export class ManualEntriesController {
  constructor(private readonly svc: ManualEntriesService) {}

  @Get()
  list(@Query({ schema: entryListSchema }) q: z.infer<typeof entryListSchema>) {
    return this.svc.list(q);
  }

  @Post()
  create(@CurrentAuth() auth: AuthContext, @Body({ schema: entrySchema }) dto: z.infer<typeof entrySchema>, @Req() req: Request) {
    return this.svc.create({ userId: auth.userId, ip: clientIp(req) }, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string, @Req() req: Request) {
    await this.svc.remove({ userId: auth.userId, ip: clientIp(req) }, id);
  }
}

@Module({ controllers: [KpiController, ManualEntriesController], providers: [KpiService, ManualEntriesService], exports: [KpiService] })
export class KpiModule {}
