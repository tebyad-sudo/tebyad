import { sql } from 'drizzle-orm';
import type { Db } from '../../db/database.module.js';
import type { Kpi } from './kpi.module.js';

/**
 * KPIs and breakdown tables added in 0.8.0 after re-checking reference spec §8.2
 * (LTV, per-plan and per-course revenue, course completion, user mix by major and
 * university, tests per lesson, zero-result terms per section, bug referral rate, and
 * the sixth area «عملیات ادمین و امنیت»). Aggregates only; no personal data.
 */
export interface Breakdown {
  key: string;
  label: string;
  columns: string[];
  rows: (string | number | null)[][];
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

async function rows<T extends Record<string, unknown>>(db: Db, q: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute<T>(q)).rows as T[];
}

/** Lifetime value: all paid revenue (no wallet top-ups) ÷ users who ever paid. */
export async function lifetimeValue(db: Db): Promise<number | null> {
  const [r] = await rows<{ total: string | null; buyers: number }>(db, sql`
    SELECT sum(amount_rial - discount_rial) AS total, count(DISTINCT user_id)::int AS buyers
    FROM payments WHERE status = 'paid' AND purpose <> 'wallet_topup'`);
  return r && r.buyers > 0 ? Math.round(Number(r.total ?? 0) / r.buyers) : null;
}

export async function financeExtra(db: Db, from: Date, to: Date): Promise<{ kpis: Kpi[]; breakdowns: Breakdown[] }> {
  const ltv = await lifetimeValue(db);
  const plans = await rows<{ title: string; n: number; revenue: string | null }>(db, sql`
    SELECT coalesce(sp.title, '—') AS title, count(*)::int AS n, sum(p.amount_rial - p.discount_rial) AS revenue
    FROM payments p LEFT JOIN subscription_plans sp ON sp.id = p.plan_id
    WHERE p.status = 'paid' AND p.purpose = 'subscription' AND p.paid_at >= ${from} AND p.paid_at < ${to}
    GROUP BY sp.title ORDER BY n DESC`);
  const products = await rows<{ title: string; kind: string; n: number; revenue: string | null }>(db, sql`
    SELECT pr.title, pr.kind::text AS kind, count(*)::int AS n, sum(p.amount_rial - p.discount_rial) AS revenue
    FROM payments p JOIN products pr ON pr.id = p.product_id
    WHERE p.status = 'paid' AND p.purpose IN ('product', 'course') AND p.paid_at >= ${from} AND p.paid_at < ${to}
    GROUP BY pr.title, pr.kind ORDER BY revenue DESC NULLS LAST LIMIT 30`);
  const subs = plans.reduce((a, r) => a + r.n, 0);
  const subsRevenue = plans.reduce((a, r) => a + Number(r.revenue ?? 0), 0);
  return {
    kpis: [
      { key: 'ltv', label: 'LTV (ارزش طول عمر هر خریدار، کل دوره)', value: ltv, unit: 'rial' },
      { key: 'subscriptions_sold', label: 'اشتراک فروخته‌شده', value: subs, unit: 'count' },
      { key: 'avg_subscription_price', label: 'میانگین مبلغ اشتراک', value: subs > 0 ? Math.round(subsRevenue / subs) : null, unit: 'rial' },
    ],
    breakdowns: [
      { key: 'plans', label: 'فروش به تفکیک پلن', columns: ['پلن', 'تعداد', 'درآمد (ریال)'], rows: plans.map((r) => [r.title, r.n, Number(r.revenue ?? 0)]) },
      { key: 'products', label: 'درآمد هر دوره و محتوای تکی', columns: ['محصول', 'نوع', 'تعداد', 'درآمد (ریال)'], rows: products.map((r) => [r.title, r.kind, r.n, Number(r.revenue ?? 0)]) },
    ],
  };
}

/** LTV ÷ CAC for the marketing section (CAC from hand-entered ad spend). */
export function ltvCac(ltv: number | null, cac: number | null): Kpi {
  return { key: 'ltv_cac', label: 'نسبت LTV به CAC', value: ltv !== null && cac ? Math.round((ltv / cac) * 100) / 100 : null };
}

export async function productExtra(db: Db, from: Date, to: Date): Promise<{ kpis: Kpi[]; breakdowns: Breakdown[] }> {
  // Course completion: learners who completed every video of a course ÷ learners who started it.
  const [cc] = await rows<{ started: number; finished: number }>(db, sql`
    WITH per AS (
      SELECT ch.course_id, vp.user_id, count(*) FILTER (WHERE vp.completed_at IS NOT NULL)::int AS done
      FROM video_progress vp JOIN course_videos v ON v.id = vp.video_id JOIN course_chapters ch ON ch.id = v.chapter_id
      GROUP BY ch.course_id, vp.user_id
    ), size AS (
      SELECT ch.course_id, count(*)::int AS videos FROM course_videos v JOIN course_chapters ch ON ch.id = v.chapter_id GROUP BY ch.course_id
    )
    SELECT count(*)::int AS started, count(*) FILTER (WHERE per.done >= size.videos)::int AS finished
    FROM per JOIN size USING (course_id)`);
  const majors = await rows<{ label: string; n: number }>(db, sql`
    SELECT coalesce(nullif(u.major, ''), 'نامشخص') AS label, count(DISTINCT u.id)::int AS n
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.last_seen_at > now() - interval '1 day'
    GROUP BY 1 ORDER BY n DESC LIMIT 15`);
  const unis = await rows<{ label: string; n: number }>(db, sql`
    SELECT coalesce(nullif(u.university, ''), 'نامشخص') AS label, count(DISTINCT u.id)::int AS n
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.last_seen_at > now() - interval '1 day'
    GROUP BY 1 ORDER BY n DESC LIMIT 15`);
  const lessons = await rows<{ label: string; n: number }>(db, sql`
    SELECT coalesce(l.title, 'بدون مبحث') AS label, count(*)::int AS n
    FROM attempt_answers a JOIN questions q ON q.id = a.question_id LEFT JOIN lessons l ON l.id = q.lesson_id
    WHERE a.answered_at >= ${from} AND a.answered_at < ${to}
    GROUP BY 1 ORDER BY n DESC LIMIT 20`);
  const zero = await rows<{ scope: string; term: string; n: number }>(db, sql`
    SELECT scope, query_normalized AS term, count(*)::int AS n FROM search_logs
    WHERE result_count = 0 AND created_at >= ${from} AND created_at < ${to}
    GROUP BY scope, query_normalized ORDER BY n DESC LIMIT 30`);
  return {
    kpis: [
      { key: 'course_completion', label: 'نرخ تکمیل دوره (مشاهده ۱۰۰٪)', value: cc ? pct(cc.finished, cc.started) : null, unit: 'percent' },
    ],
    breakdowns: [
      { key: 'dau_major', label: 'کاربران فعال امروز به تفکیک رشته', columns: ['رشته', 'کاربر'], rows: majors.map((r) => [r.label, r.n]) },
      { key: 'dau_university', label: 'کاربران فعال امروز به تفکیک دانشگاه', columns: ['دانشگاه', 'کاربر'], rows: unis.map((r) => [r.label, r.n]) },
      { key: 'answers_lesson', label: 'تست زده‌شده به تفکیک مبحث', columns: ['مبحث', 'تست'], rows: lessons.map((r) => [r.label, r.n]) },
      { key: 'zero_terms', label: 'پرتکرارترین جستجوهای بی‌نتیجه', columns: ['بخش', 'عبارت', 'تعداد'], rows: zero.map((r) => [r.scope, r.term, r.n]) },
    ],
  };
}

export async function supportExtra(db: Db, from: Date, to: Date): Promise<Kpi[]> {
  const [r] = await rows<{ total: number; tech: number }>(db, sql`
    SELECT count(*)::int AS total, count(*) FILTER (WHERE category = 'technical')::int AS tech
    FROM support_tickets WHERE created_at >= ${from} AND created_at < ${to}`);
  return [{ key: 'bug_referral_rate', label: 'نرخ ارجاع فنی (تیکت‌های فنی از کل)', value: r ? pct(r.tech, r.total) : null, unit: 'percent' }];
}

/** Content actions counted as "publishing" and as "edits after publishing". */
const CREATE_ACTIONS = ['article.create', 'question.create', 'question.import_excel', 'exam.create', 'quiz.create', 'lesson.create', 'flashcard_deck.import_excel', 'product.create', 'episode.create', 'video.upload', 'calculator.create'];
const UPDATE_ACTIONS = ['product.update', 'exam.update', 'episode.update', 'course.update', 'flashcard_deck.update', 'calculator.update'];

const textArray = (list: string[]) => sql`ARRAY[${sql.join(list.map((a) => sql`${a}`), sql`, `)}]::text[]`;

export async function opsSection(db: Db, from: Date, to: Date): Promise<{ kpis: Kpi[]; breakdowns: Breakdown[] }> {
  const [r] = await rows<{ created: number; updated: number; mreq: number; mok: number; denied: number }>(db, sql`
    SELECT count(*) FILTER (WHERE action = ANY(${textArray(CREATE_ACTIONS)}))::int AS created,
           count(*) FILTER (WHERE action = ANY(${textArray(UPDATE_ACTIONS)}))::int AS updated,
           count(*) FILTER (WHERE action = 'user.mobile_change_request')::int AS mreq,
           count(*) FILTER (WHERE action = 'user.mobile_change')::int AS mok,
           count(*) FILTER (WHERE action = 'rbac.denied')::int AS denied
    FROM audit_logs WHERE created_at >= ${from} AND created_at < ${to}`);
  const weeks = Math.max(1, (to.getTime() - from.getTime()) / (7 * 86_400_000));
  const denied = await rows<{ route: string; n: number }>(db, sql`
    SELECT coalesce(entity_id, '—') AS route, count(*)::int AS n FROM audit_logs
    WHERE action = 'rbac.denied' AND created_at >= ${from} AND created_at < ${to}
    GROUP BY 1 ORDER BY n DESC LIMIT 20`);
  const c = r ?? { created: 0, updated: 0, mreq: 0, mok: 0, denied: 0 };
  return {
    kpis: [
      { key: 'publishing_velocity', label: 'سرعت نشر (محتوای جدید در هفته)', value: Math.round((c.created / weeks) * 10) / 10, unit: 'count' },
      { key: 'post_publish_edit_rate', label: 'نرخ ویرایش پس از انتشار', value: pct(c.updated, c.created), unit: 'percent' },
      { key: 'mobile_change_success', label: 'نرخ موفقیت تغییر شماره موبایل', value: pct(c.mok, c.mreq), unit: 'percent' },
      { key: 'rbac_violations', label: 'تلاش دسترسی غیرمجاز نقش‌ها', value: c.denied, unit: 'count' },
    ],
    breakdowns: [{ key: 'rbac_routes', label: 'مسیرهای تلاش غیرمجاز', columns: ['مسیر', 'تعداد'], rows: denied.map((x) => [x.route, x.n]) }],
  };
}
