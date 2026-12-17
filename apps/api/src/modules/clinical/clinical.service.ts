import { HttpStatus, Injectable } from '@nestjs/common';
import { normalizePersian } from '@tebyad/shared';
import { and, asc, eq, gt, or, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { clinicalArticles, clinicalCategories, searchLogs } from '../../db/schema/index.js';

export { buildSearchColumns, htmlToText, type ArticleSection } from './search-text.js';

export interface CategoryNode {
  id: string;
  title: string;
  slug: string;
  children: CategoryNode[];
}

@Injectable()
export class ClinicalService {
  constructor(@InjectDb() private readonly db: Db) {}

  async categoryTree(): Promise<CategoryNode[]> {
    const rows = await this.db
      .select({ id: clinicalCategories.id, parentId: clinicalCategories.parentId, title: clinicalCategories.title, slug: clinicalCategories.slug })
      .from(clinicalCategories)
      .orderBy(asc(clinicalCategories.sortOrder), asc(clinicalCategories.title));
    const nodes = new Map(rows.map((r) => [r.id, { id: r.id, title: r.title, slug: r.slug, children: [] as CategoryNode[] }]));
    const roots: CategoryNode[] = [];
    for (const r of rows) {
      const node = nodes.get(r.id)!;
      const parent = r.parentId ? nodes.get(r.parentId) : undefined;
      (parent ? parent.children : roots).push(node);
    }
    return roots;
  }

  async getPublishedArticle(id: string) {
    const [a] = await this.db
      .select({
        id: clinicalArticles.id,
        categoryId: clinicalArticles.categoryId,
        title: clinicalArticles.title,
        summary: clinicalArticles.summary,
        sections: clinicalArticles.sections,
        version: clinicalArticles.version,
        updatedAt: clinicalArticles.updatedAt,
      })
      .from(clinicalArticles)
      .where(and(eq(clinicalArticles.id, id), eq(clinicalArticles.status, 'published')))
      .limit(1);
    if (!a) throw new ApiError(HttpStatus.NOT_FOUND, 'ARTICLE_NOT_FOUND', 'مطلب پیدا نشد');
    return a;
  }

  /**
   * Offline sync (TASK-003): every article changed after `since`, in pages ordered
   * by (updated_at, id). Published ones are returned in full; unpublished/archived
   * ones only as ids in `removed`, so the device deletes them.
   */
  async offlineChanges(opts: { since: Date | null; after: { updatedAt: Date; id: string } | null; limit: number }) {
    const conds = [];
    if (opts.since) conds.push(gt(clinicalArticles.updatedAt, opts.since));
    if (opts.after) {
      conds.push(
        or(
          gt(clinicalArticles.updatedAt, opts.after.updatedAt),
          and(eq(clinicalArticles.updatedAt, opts.after.updatedAt), gt(clinicalArticles.id, opts.after.id)),
        ),
      );
    }
    if (!opts.since) conds.push(eq(clinicalArticles.status, 'published'));
    const rows = await this.db
      .select({
        id: clinicalArticles.id,
        categoryId: clinicalArticles.categoryId,
        title: clinicalArticles.title,
        summary: clinicalArticles.summary,
        sections: clinicalArticles.sections,
        version: clinicalArticles.version,
        status: clinicalArticles.status,
        updatedAt: clinicalArticles.updatedAt,
      })
      .from(clinicalArticles)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(asc(clinicalArticles.updatedAt), asc(clinicalArticles.id))
      .limit(opts.limit + 1);
    const page = rows.slice(0, opts.limit);
    const last = page.at(-1);
    return {
      articles: page.filter((r) => r.status === 'published').map(({ status: _s, ...a }) => a),
      removed: page.filter((r) => r.status !== 'published').map((r) => r.id),
      /** Opaque cursor for the next page; null when this was the last page. */
      nextCursor: rows.length > opts.limit && last ? Buffer.from(`${last.updatedAt.toISOString()}|${last.id}`).toString('base64url') : null,
    };
  }

  /**
   * Keyword search over published articles (DEC-021: global, or inside a category subtree).
   *
   * - query and stored text both go through normalizePersian()
   * - full-text match on title (A) + body (B), prefix match on the last word
   * - trigram similarity on the title for typos / partial words
   * - ranking: ts_rank_cd + title similarity, ORDER BY before LIMIT
   *   (fixes finding 4: the reference query limited before ordering)
   *
   * Semantic (vector) search and hybrid fusion are added in a later task once
   * the embedding service exists; this method stays the keyword leg.
   */
  async search(rawQuery: string, opts: { categoryId?: string; limit: number; userId?: string }) {
    const q = normalizePersian(rawQuery);
    if (q.length < 2) throw new ApiError(HttpStatus.BAD_REQUEST, 'QUERY_TOO_SHORT', 'عبارت جستجو باید حداقل ۲ حرف باشد');

    const words = q.split(' ').filter(Boolean).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);
    if (words.length === 0) throw new ApiError(HttpStatus.BAD_REQUEST, 'QUERY_TOO_SHORT', 'عبارت جستجو معتبر نیست');
    const tsQuery = words.map((w, i) => (i === words.length - 1 ? `${w}:*` : w)).join(' & ');

    const categoryFilter = opts.categoryId
      ? sql`AND a.category_id IN (
          WITH RECURSIVE sub AS (
            SELECT id FROM clinical_categories WHERE id = ${opts.categoryId}
            UNION ALL
            SELECT c.id FROM clinical_categories c JOIN sub ON c.parent_id = sub.id
          ) SELECT id FROM sub)`
      : sql``;

    const result = await this.db.execute<{
      id: string;
      title: string;
      summary: string | null;
      category_id: string;
      rank: number;
    }>(sql`
      SELECT a.id, a.title, a.summary, a.category_id,
             (ts_rank_cd(a.search_tsv, query) + similarity(a.search_title, ${q}))::float8 AS rank
      FROM clinical_articles a, to_tsquery('simple', ${tsQuery}) AS query
      WHERE a.status = 'published'
        AND (a.search_tsv @@ query OR a.search_title % ${q} OR a.search_title LIKE ${'%' + q + '%'})
        ${categoryFilter}
      ORDER BY rank DESC, a.title ASC
      LIMIT ${opts.limit}
    `);

    const items = result.rows.map((r) => ({ id: r.id, title: r.title, summary: r.summary, categoryId: r.category_id, score: r.rank }));
    await this.db.insert(searchLogs).values({
      userId: opts.userId,
      queryNormalized: q,
      scope: opts.categoryId ? `category:${opts.categoryId}` : 'global',
      resultCount: items.length,
    });
    return { query: q, items };
  }
}
