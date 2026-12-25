import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, ilike, inArray, ne, sql } from 'drizzle-orm';
import { normalizePersian } from '@tebyad/shared';
import { ApiError } from '../../common/errors.js';
import { cellHtml, failIfErrors, readExcelRows, type RowError } from '../../common/excel-rows.js';
import { sanitizePlain, sanitizeRichHtml } from '../../common/sanitize.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { clinicalArticleRevisions, clinicalArticles, clinicalCategories } from '../../db/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { JobsService, QUEUES } from '../jobs/jobs.service.js';
import type { ArticleInput, BulkStatusInput, CategoryInput } from './admin-clinical.schemas.js';
import { buildSearchColumns, type ArticleSection } from './search-text.js';

type Actor = { userId: string; ip: string | null };
type ArticleStatus = (typeof clinicalArticles.$inferSelect)['status'];

/**
 * Admin side of clinical content (role content_admin).
 *
 * DEC-023: content is published without a second reviewer, so every change
 * is versioned in clinical_article_revisions, audited, and can be rolled back
 * to any earlier version in one call.
 */
@Injectable()
export class AdminClinicalService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
  ) {}

  /**
   * «خلأ محتوایی»: most frequent searches that found nothing (CLIN-01), so the
   * content team knows what to write next. Queries are stored normalized.
   */
  async searchGaps(days: number, limit: number) {
    const rows = await this.db.execute<{ query: string; count: number; users: number; last_at: Date }>(sql`
      SELECT query_normalized AS query, count(*)::int AS count, count(DISTINCT user_id)::int AS users, max(created_at) AS last_at
      FROM search_logs
      WHERE result_count = 0 AND created_at > now() - make_interval(days => ${days})
      GROUP BY query_normalized
      ORDER BY count(*) DESC, max(created_at) DESC
      LIMIT ${limit}`);
    return rows.rows.map((r) => ({ query: r.query, count: r.count, users: r.users, lastAt: r.last_at }));
  }

  // ---------------- categories ----------------

  async createCategory(input: CategoryInput, actor: Actor) {
    if (input.parentId) await this.assertCategory(input.parentId);
    const [row] = await this.db
      .insert(clinicalCategories)
      .values({ title: sanitizePlain(input.title), slug: input.slug, parentId: input.parentId ?? null, sortOrder: input.sortOrder ?? 0 })
      .onConflictDoNothing({ target: clinicalCategories.slug })
      .returning();
    if (!row) throw new ApiError(HttpStatus.CONFLICT, 'SLUG_TAKEN', 'این نامک قبلاً استفاده شده است');
    await this.audit.log({ actorUserId: actor.userId, ip: actor.ip, action: 'category.create', entityType: 'clinical_category', entityId: row.id, after: row });
    return row;
  }

  async updateCategory(id: string, input: Partial<CategoryInput>, actor: Actor) {
    const before = await this.assertCategory(id);
    if (input.parentId) {
      if (input.parentId === id) throw new ApiError(HttpStatus.BAD_REQUEST, 'CATEGORY_CYCLE', 'دسته نمی‌تواند والد خودش باشد');
      // Prevent cycles: the new parent must not be a descendant of this category.
      const r = await this.db.execute<{ id: string }>(sql`
        WITH RECURSIVE sub AS (
          SELECT id FROM clinical_categories WHERE parent_id = ${id}
          UNION ALL SELECT c.id FROM clinical_categories c JOIN sub ON c.parent_id = sub.id
        ) SELECT id FROM sub WHERE id = ${input.parentId}`);
      if (r.rows.length > 0) throw new ApiError(HttpStatus.BAD_REQUEST, 'CATEGORY_CYCLE', 'والد انتخاب‌شده زیرمجموعه همین دسته است');
    }
    const [after] = await this.db
      .update(clinicalCategories)
      .set({
        ...(input.title !== undefined && { title: sanitizePlain(input.title) }),
        ...(input.slug !== undefined && { slug: input.slug }),
        ...(input.parentId !== undefined && { parentId: input.parentId }),
        ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
      })
      .where(eq(clinicalCategories.id, id))
      .returning();
    await this.audit.log({ actorUserId: actor.userId, ip: actor.ip, action: 'category.update', entityType: 'clinical_category', entityId: id, before, after });
    return after;
  }

  async deleteCategory(id: string, actor: Actor) {
    const before = await this.assertCategory(id);
    const [{ children, articles }] = (await this.db.execute<{ children: number; articles: number }>(sql`
      SELECT (SELECT count(*)::int FROM clinical_categories WHERE parent_id = ${id}) AS children,
             (SELECT count(*)::int FROM clinical_articles WHERE category_id = ${id}) AS articles`)).rows as [
      { children: number; articles: number },
    ];
    if (children > 0 || articles > 0) {
      throw new ApiError(HttpStatus.CONFLICT, 'CATEGORY_NOT_EMPTY', 'ابتدا زیردسته‌ها و مطالب این دسته را منتقل کنید');
    }
    await this.db.delete(clinicalCategories).where(eq(clinicalCategories.id, id));
    await this.audit.log({ actorUserId: actor.userId, ip: actor.ip, action: 'category.delete', entityType: 'clinical_category', entityId: id, before });
  }

  private async assertCategory(id: string) {
    const [c] = await this.db.select().from(clinicalCategories).where(eq(clinicalCategories.id, id)).limit(1);
    if (!c) throw new ApiError(HttpStatus.NOT_FOUND, 'CATEGORY_NOT_FOUND', 'دسته پیدا نشد');
    return c;
  }

  // ---------------- articles ----------------

  /** Articles of a category and everything below it. */
  private inTree(categoryId: string) {
    return sql`${clinicalArticles.categoryId} IN (
      WITH RECURSIVE sub AS (
        SELECT id FROM clinical_categories WHERE id = ${categoryId}
        UNION ALL
        SELECT c.id FROM clinical_categories c JOIN sub ON c.parent_id = sub.id
      ) SELECT id FROM sub)`;
  }

  async listArticles(opts: { q?: string; status?: ArticleStatus; categoryId?: string; page: number; pageSize: number }) {
    const where = and(
      opts.status ? eq(clinicalArticles.status, opts.status) : undefined,
      opts.categoryId ? this.inTree(opts.categoryId) : undefined,
      opts.q ? ilike(clinicalArticles.title, `%${opts.q}%`) : undefined,
    );
    const items = await this.db
      .select({
        id: clinicalArticles.id,
        title: clinicalArticles.title,
        categoryId: clinicalArticles.categoryId,
        status: clinicalArticles.status,
        version: clinicalArticles.version,
        updatedAt: clinicalArticles.updatedAt,
      })
      .from(clinicalArticles)
      .where(where)
      .orderBy(desc(clinicalArticles.updatedAt))
      .limit(opts.pageSize)
      .offset((opts.page - 1) * opts.pageSize);
    const [{ total }] = (await this.db.select({ total: sql<number>`count(*)::int` }).from(clinicalArticles).where(where)) as [
      { total: number },
    ];
    return { items, total, page: opts.page, pageSize: opts.pageSize };
  }

  async getArticle(id: string) {
    const [a] = await this.db.select().from(clinicalArticles).where(eq(clinicalArticles.id, id)).limit(1);
    if (!a) throw new ApiError(HttpStatus.NOT_FOUND, 'ARTICLE_NOT_FOUND', 'مطلب پیدا نشد');
    const { searchTsv: _tsv, searchTitle: _t, searchBody: _b, ...rest } = a;
    return rest;
  }

  private clean(input: ArticleInput, currentKeywords: string[] = []) {
    const sections: ArticleSection[] = input.sections.map((s) => ({ heading: sanitizePlain(s.heading), html: sanitizeRichHtml(s.html) }));
    const title = sanitizePlain(input.title);
    const summary = input.summary ? sanitizePlain(input.summary) : null;
    const keywords = input.keywords ? [...new Set(input.keywords.map(sanitizePlain).filter(Boolean))] : currentKeywords;
    return { title, summary, sections, keywords, ...buildSearchColumns(title, summary, sections, keywords) };
  }

  /** Same title (normalized) in the same category: how bulk Word import spots a file sent twice. */
  async findByTitle(categoryId: string, title: string): Promise<string | null> {
    const [row] = await this.db
      .select({ id: clinicalArticles.id })
      .from(clinicalArticles)
      .where(and(eq(clinicalArticles.categoryId, categoryId), eq(clinicalArticles.searchTitle, normalizePersian(title))))
      .limit(1);
    return row?.id ?? null;
  }

  async createArticle(input: ArticleInput, actor: Actor, publish = false) {
    await this.assertCategory(input.categoryId);
    const data = this.clean(input);
    const row = await this.db.transaction(async (tx) => {
      const [a] = await tx
        .insert(clinicalArticles)
        .values({
          categoryId: input.categoryId,
          ...data,
          status: publish ? 'published' : 'draft',
          publishedAt: publish ? new Date() : null,
          updatedBy: actor.userId,
        })
        .returning({ id: clinicalArticles.id, version: clinicalArticles.version, status: clinicalArticles.status });
      await tx.insert(clinicalArticleRevisions).values({
        articleId: a!.id,
        version: 1,
        title: data.title,
        summary: data.summary,
        sections: data.sections,
        changedBy: actor.userId,
        changeNote: input.changeNote ?? 'ایجاد',
      });
      await this.audit.log({ actorUserId: actor.userId, ip: actor.ip, action: 'article.create', entityType: 'clinical_article', entityId: a!.id, after: { title: data.title, status: a!.status } }, tx);
      return a!;
    });
    await this.jobs.send(QUEUES.articleReindex, { articleId: row.id }, { singletonKey: row.id });
    return this.getArticle(row.id);
  }

  async updateArticle(id: string, input: ArticleInput, actor: Actor) {
    await this.assertCategory(input.categoryId);
    await this.db.transaction(async (tx) => {
      // Lock the row so two editors cannot create the same version number.
      const [before] = await tx.select().from(clinicalArticles).where(eq(clinicalArticles.id, id)).for('update');
      if (!before) throw new ApiError(HttpStatus.NOT_FOUND, 'ARTICLE_NOT_FOUND', 'مطلب پیدا نشد');
      if (input.expectedVersion !== undefined && input.expectedVersion !== before.version) {
        throw new ApiError(HttpStatus.CONFLICT, 'VERSION_CONFLICT', 'این مطلب در این فاصله توسط شخص دیگری ویرایش شده است. صفحه را تازه کنید', {
          currentVersion: before.version,
        });
      }
      const data = this.clean(input, before.keywords);
      const version = before.version + 1;
      await tx.update(clinicalArticles).set({ categoryId: input.categoryId, ...data, version, updatedBy: actor.userId }).where(eq(clinicalArticles.id, id));
      await tx.insert(clinicalArticleRevisions).values({
        articleId: id,
        version,
        title: data.title,
        summary: data.summary,
        sections: data.sections,
        changedBy: actor.userId,
        changeNote: input.changeNote ?? null,
      });
      await this.audit.log(
        { actorUserId: actor.userId, ip: actor.ip, action: 'article.update', entityType: 'clinical_article', entityId: id, before: { version: before.version, title: before.title }, after: { version, title: data.title } },
        tx,
      );
    });
    await this.jobs.send(QUEUES.articleReindex, { articleId: id }, { singletonKey: id });
    return this.getArticle(id);
  }

  async setStatus(id: string, status: ArticleStatus, actor: Actor) {
    const before = await this.getArticle(id);
    await this.db
      .update(clinicalArticles)
      .set({ status, publishedAt: status === 'published' ? (before.publishedAt ?? new Date()) : before.publishedAt, updatedBy: actor.userId })
      .where(eq(clinicalArticles.id, id));
    await this.audit.log({ actorUserId: actor.userId, ip: actor.ip, action: `article.${status}`, entityType: 'clinical_article', entityId: id, before: { status: before.status }, after: { status } });
    return this.getArticle(id);
  }

  /** Same change for many articles, with one audit row. Files arrive by the thousand, so publishing one by one is not workable. */
  async setStatusBulk(input: BulkStatusInput, actor: Actor) {
    if (input.categoryId) await this.assertCategory(input.categoryId);
    const scope = input.ids
      ? inArray(clinicalArticles.id, input.ids)
      : and(
          eq(clinicalArticles.status, input.from),
          this.inTree(input.categoryId!),
        );
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .update(clinicalArticles)
        .set({
          status: input.status,
          updatedBy: actor.userId,
          ...(input.status === 'published' ? { publishedAt: sql`coalesce(${clinicalArticles.publishedAt}, now())` } : {}),
        })
        .where(and(scope, ne(clinicalArticles.status, input.status)))
        .returning({ id: clinicalArticles.id });
      await this.audit.log(
        { actorUserId: actor.userId, ip: actor.ip, action: 'article.bulk_status', entityType: 'clinical_article', entityId: input.categoryId ?? null, after: { status: input.status, count: rows.length, ids: rows.slice(0, 500).map((r) => r.id) } },
        tx,
      );
      return { changed: rows.length };
    });
  }

  /**
   * Short entries from an .xlsx, one row each (medical dictionary; columns «عنوان»، «خلاصه»،
   * «توضیحات»، «کلمات کلیدی»). Rows with the same title are one entry with all their
   * meanings. Saved as drafts in one transaction; an entry already in the category is
   * skipped or updated.
   */
  async importArticlesExcel(buffer: Buffer, opts: { categoryId: string; onDuplicate: 'skip' | 'update'; dryRun: boolean }, actor: Actor) {
    await this.assertCategory(opts.categoryId);
    const rows = await readExcelRows(buffer, {
      title: ['عنوان', 'واژه', 'اصطلاح', 'term'],
      summary: ['خلاصه', 'معنی', 'summary'],
      body: ['توضیحات', 'توضیح', 'متن', 'description'],
      keywords: ['کلمات کلیدی', 'کلیدواژه', 'keywords'],
    });
    if (rows.length === 0) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'EXCEL_EMPTY', 'هیچ ردیفی در فایل نبود');
    const errors: RowError[] = [];
    const entries = new Map<string, { title: string; texts: string[]; keywords: string[] }>();
    let merged = 0;
    for (const r of rows) {
      if (!r.title) errors.push({ row: r.__row, message: 'عنوان خالی است (ستون «عنوان»)' });
      else if (!r.summary && !r.body) errors.push({ row: r.__row, message: 'خلاصه و توضیحات هر دو خالی است' });
      else {
        const k = normalizePersian(r.title);
        const e = entries.get(k) ?? { title: r.title.slice(0, 300), texts: [], keywords: [] };
        if (entries.has(k)) merged++;
        for (const t of [r.summary, r.body]) if (t && !e.texts.includes(t)) e.texts.push(t);
        e.keywords.push(...(r.keywords ?? '').split(/[،,؛;\n]+/).map((x) => x.trim()).filter(Boolean));
        entries.set(k, e);
      }
    }
    failIfErrors(errors);

    const existing = new Map(
      (await this.db.select({ id: clinicalArticles.id, title: clinicalArticles.searchTitle }).from(clinicalArticles).where(eq(clinicalArticles.categoryId, opts.categoryId))).map((a) => [a.title, a.id]),
    );
    const inputs = [...entries.values()].map((e): ArticleInput => ({
      categoryId: opts.categoryId,
      title: e.title,
      summary: null,
      sections: [{ heading: 'توضیح', html: e.texts.map((t) => `<p>${cellHtml(t)}</p>`).join('') }],
      keywords: e.keywords,
      changeNote: 'ورود از Excel',
    }));
    const fresh = inputs.filter((i) => !existing.has(normalizePersian(sanitizePlain(i.title))));
    const known = inputs.filter((i) => existing.has(normalizePersian(sanitizePlain(i.title))));
    const updated = opts.onDuplicate === 'update' ? known.length : 0;
    const result = { created: fresh.length, updated, skipped: known.length - updated, merged, dryRun: opts.dryRun };
    if (opts.dryRun) return result;

    const ids: string[] = [];
    await this.db.transaction(async (tx) => {
      for (let i = 0; i < fresh.length; i += 200) {
        const data = fresh.slice(i, i + 200).map((x) => this.clean(x));
        const created = await tx.insert(clinicalArticles).values(data.map((d) => ({ ...d, categoryId: opts.categoryId, updatedBy: actor.userId }))).returning({ id: clinicalArticles.id });
        await tx.insert(clinicalArticleRevisions).values(
          created.map((c, j) => ({ articleId: c.id, version: 1, title: data[j]!.title, summary: data[j]!.summary, sections: data[j]!.sections, changedBy: actor.userId, changeNote: 'ورود از Excel' })),
        );
        ids.push(...created.map((c) => c.id));
      }
      await this.audit.log({ actorUserId: actor.userId, ip: actor.ip, action: 'article.import_excel', entityType: 'clinical_category', entityId: opts.categoryId, after: result }, tx);
    });
    for (const id of ids) await this.jobs.send(QUEUES.articleReindex, { articleId: id }, { singletonKey: id });
    if (updated) for (const i of known) await this.updateArticle(existing.get(normalizePersian(sanitizePlain(i.title)))!, i, actor);
    return result;
  }

  async listRevisions(id: string) {
    return this.db
      .select({
        version: clinicalArticleRevisions.version,
        title: clinicalArticleRevisions.title,
        changedBy: clinicalArticleRevisions.changedBy,
        changeNote: clinicalArticleRevisions.changeNote,
        createdAt: clinicalArticleRevisions.createdAt,
      })
      .from(clinicalArticleRevisions)
      .where(eq(clinicalArticleRevisions.articleId, id))
      .orderBy(asc(clinicalArticleRevisions.version));
  }

  /** Restores an old version as a NEW version (history is never rewritten). */
  async rollback(id: string, toVersion: number, actor: Actor) {
    const [rev] = await this.db
      .select()
      .from(clinicalArticleRevisions)
      .where(and(eq(clinicalArticleRevisions.articleId, id), eq(clinicalArticleRevisions.version, toVersion)))
      .limit(1);
    if (!rev) throw new ApiError(HttpStatus.NOT_FOUND, 'REVISION_NOT_FOUND', 'نسخه موردنظر پیدا نشد');
    const current = await this.getArticle(id);
    return this.updateArticle(
      id,
      {
        categoryId: current.categoryId,
        title: rev.title,
        summary: rev.summary,
        sections: rev.sections as ArticleSection[],
        changeNote: `بازگشت به نسخه ${toVersion}`,
      },
      actor,
    );
  }
}
