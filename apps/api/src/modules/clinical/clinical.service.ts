import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { normalizePersian } from '@tebyad/shared';
import { and, asc, eq, gt, or, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { clinicalArticles, clinicalCategories, searchLogs } from '../../db/schema/index.js';

import { QUERY_EMBEDDER, type QueryEmbedder, rrf, toVectorLiteral } from './embedding.js';

export { buildSearchColumns, htmlToText, type ArticleSection } from './search-text.js';

/** Public URL of an article's explanation audio/video, or null. Files go through the access check. */
export function articleMedia(articleId: string, type: string | null, key: string | null, url: string | null) {
  if (!type || (!key && !url)) return null;
  return {
    type: type as 'audio' | 'video',
    url: key ? `/api/media/clinical/${articleId}/${key.slice(key.lastIndexOf('/') + 1)}` : `/api/media/clinical/${articleId}/link`,
  };
}

export interface CategoryNode {
  id: string;
  title: string;
  slug: string;
  children: CategoryNode[];
}

@Injectable()
export class ClinicalService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(QUERY_EMBEDDER) private readonly embedder: QueryEmbedder | null,
  ) {}

  /** Parses a query into the normalized string and a prefix tsquery; 400 when unusable. */
  private parseQuery(rawQuery: string) {
    const q = normalizePersian(rawQuery);
    if (q.length < 2) throw new ApiError(HttpStatus.BAD_REQUEST, 'QUERY_TOO_SHORT', 'عبارت جستجو باید حداقل ۲ حرف باشد');
    const words = q.split(' ').filter(Boolean).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);
    if (words.length === 0) throw new ApiError(HttpStatus.BAD_REQUEST, 'QUERY_TOO_SHORT', 'عبارت جستجو معتبر نیست');
    return { q, tsQuery: words.map((w, i) => (i === words.length - 1 ? `${w}:*` : w)).join(' & '), orQuery: words.join(' | ') };
  }

  private categoryFilter(categoryId?: string) {
    return categoryId
      ? sql`AND a.category_id IN (
          WITH RECURSIVE sub AS (
            SELECT id FROM clinical_categories WHERE id = ${categoryId}
            UNION ALL
            SELECT c.id FROM clinical_categories c JOIN sub ON c.parent_id = sub.id
          ) SELECT id FROM sub)`
      : sql``;
  }

  /** Nearest chunks of current published articles (HNSW cosine index). */
  private async vectorChunks(vector: number[], limit: number, categoryId?: string) {
    const res = await this.db.execute<{ chunk_id: string; article_id: string; distance: number }>(sql`
      SELECT ch.id AS chunk_id, ch.article_id, (ch.embedding <=> ${toVectorLiteral(vector)}::vector)::float8 AS distance
      FROM article_chunks ch
      JOIN clinical_articles a ON a.id = ch.article_id AND a.version = ch.article_version AND a.status = 'published'
      WHERE ch.embedding IS NOT NULL ${this.categoryFilter(categoryId)}
      ORDER BY ch.embedding <=> ${toVectorLiteral(vector)}::vector
      LIMIT ${limit}
    `);
    return res.rows;
  }

  /**
   * Passages for the AI assistant (DEC-024): hybrid retrieval at chunk level.
   * Keyword leg: chunks of the top keyword-matched articles, ranked by ts_rank on the fly.
   * Vector leg: nearest chunks. Fused with RRF.
   */
  async retrievePassages(rawQuery: string, opts: { limit: number; categoryId?: string }) {
    const { q, orQuery } = this.parseQuery(rawQuery);
    const keyword = await this.db.execute<{ chunk_id: string }>(sql`
      WITH top_articles AS (
        SELECT a.id FROM clinical_articles a, to_tsquery('simple', ${orQuery}) query
        WHERE a.status = 'published' AND (a.search_tsv @@ query OR a.search_title % ${q}) ${this.categoryFilter(opts.categoryId)}
        ORDER BY ts_rank_cd(a.search_tsv, query) + similarity(a.search_title, ${q}) DESC
        LIMIT 10
      )
      SELECT ch.id AS chunk_id
      FROM article_chunks ch
      JOIN top_articles t ON t.id = ch.article_id
      JOIN clinical_articles a ON a.id = ch.article_id AND a.version = ch.article_version
      ORDER BY ts_rank_cd(to_tsvector('simple', ch.content), to_tsquery('simple', ${orQuery})) DESC, ch.chunk_index
      LIMIT 20
    `);
    const vector = this.embedder ? await this.embedder.embedQuery(q) : null;
    const nearest = vector ? await this.vectorChunks(vector, 20, opts.categoryId) : [];
    const fused = [...rrf([keyword.rows.map((r) => r.chunk_id), nearest.map((r) => r.chunk_id)]).entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, opts.limit);
    if (fused.length === 0) return { query: q, passages: [], semantic: !!vector };
    const ids = fused.map(([id]) => id);
    const rows = await this.db.execute<{ id: string; article_id: string; title: string; heading: string | null; content: string }>(sql`
      SELECT ch.id, ch.article_id, a.title, ch.heading, ch.content
      FROM article_chunks ch JOIN clinical_articles a ON a.id = ch.article_id
      WHERE ch.id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
    `);
    const byId = new Map(rows.rows.map((r) => [r.id, r]));
    return {
      query: q,
      semantic: !!vector,
      passages: ids.map((id) => byId.get(id)).filter((r) => r !== undefined).map((r) => ({ chunkId: r.id, articleId: r.article_id, title: r.title, heading: r.heading, content: r.content })),
    };
  }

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

  /** Opens a published article and counts the view (one statement, no read-then-write race). */
  async getPublishedArticle(id: string) {
    const [a] = await this.db
      .update(clinicalArticles)
      // Keep updated_at: a view is not a change, and the offline library downloads what changed.
      .set({ viewCount: sql`${clinicalArticles.viewCount} + 1`, updatedAt: sql`${clinicalArticles.updatedAt}` })
      .where(and(eq(clinicalArticles.id, id), eq(clinicalArticles.status, 'published')))
      .returning({
        id: clinicalArticles.id,
        categoryId: clinicalArticles.categoryId,
        title: clinicalArticles.title,
        summary: clinicalArticles.summary,
        sections: clinicalArticles.sections,
        version: clinicalArticles.version,
        updatedAt: clinicalArticles.updatedAt,
        coverPath: clinicalArticles.coverPath,
        gallery: clinicalArticles.gallery,
        mediaType: clinicalArticles.mediaType,
        mediaKey: clinicalArticles.mediaKey,
        mediaUrl: clinicalArticles.mediaUrl,
      });
    if (!a) throw new ApiError(HttpStatus.NOT_FOUND, 'ARTICLE_NOT_FOUND', 'مطلب پیدا نشد');
    const { mediaKey, mediaUrl, ...rest } = a;
    return { ...rest, media: articleMedia(a.id, a.mediaType, mediaKey, mediaUrl) };
  }

  /**
   * Published articles of a category and its subcategories, most viewed first
   * (e.g. all orders of one specialty). Titles are public like the tree; opening
   * an article needs a subscription.
   */
  async categoryArticles(categoryId: string, page: number, pageSize: number) {
    const [cat] = await this.db.select({ id: clinicalCategories.id }).from(clinicalCategories).where(eq(clinicalCategories.id, categoryId));
    if (!cat) throw new ApiError(HttpStatus.NOT_FOUND, 'CATEGORY_NOT_FOUND', 'دسته پیدا نشد');
    const rows = await this.db.execute<{ id: string; title: string; summary: string | null; category_id: string; cover_path: string | null; total: number }>(sql`
      SELECT a.id, a.title, a.summary, a.category_id, a.cover_path, count(*) OVER ()::int AS total
      FROM clinical_articles a
      WHERE a.status = 'published' ${this.categoryFilter(categoryId)}
      ORDER BY a.view_count DESC, a.title ASC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`);
    return {
      items: rows.rows.map((r) => ({ id: r.id, title: r.title, summary: r.summary, categoryId: r.category_id, coverPath: r.cover_path })),
      total: rows.rows[0]?.total ?? 0,
      page,
      pageSize,
    };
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
   * When EMBEDDING_URL is set, a semantic leg (nearest chunks) is fused with the
   * keyword list by Reciprocal Rank Fusion; if the embedding server is slow or
   * down the result silently falls back to keyword only.
   */
  async search(rawQuery: string, opts: { categoryId?: string; limit: number; userId?: string }) {
    const { q, tsQuery } = this.parseQuery(rawQuery);
    const categoryFilter = this.categoryFilter(opts.categoryId);

    const result = await this.db.execute<{
      id: string;
      title: string;
      summary: string | null;
      category_id: string;
      rank: number;
    }>(sql`
      SELECT a.id, a.title, a.summary, a.category_id,
             -- A title containing the whole query ranks first (reference §5.2).
             (ts_rank_cd(a.search_tsv, query) + similarity(a.search_title, ${q})
               + CASE WHEN a.search_title LIKE ${'%' + q + '%'} THEN 1 ELSE 0 END)::float8 AS rank
      FROM clinical_articles a, to_tsquery('simple', ${tsQuery}) AS query
      WHERE a.status = 'published'
        AND (a.search_tsv @@ query OR a.search_title % ${q} OR a.search_title LIKE ${'%' + q + '%'})
        ${categoryFilter}
      ORDER BY rank DESC, a.view_count DESC, a.title ASC
      LIMIT ${Math.max(opts.limit, 30)}
    `);

    // Semantic leg (architecture row 8): best chunk per article, fused with the keyword list by RRF.
    const vector = this.embedder ? await this.embedder.embedQuery(q) : null;
    if (vector) {
      const nearest = await this.vectorChunks(vector, 60, opts.categoryId);
      const semanticIds = [...new Set(nearest.map((r) => r.article_id))];
      const keywordIds = result.rows.map((r) => r.id);
      const fused = [...rrf([keywordIds, semanticIds]).entries()].sort((a, b) => b[1] - a[1]).slice(0, opts.limit);
      const missing = fused.map(([id]) => id).filter((id) => !keywordIds.includes(id));
      const extra = missing.length
        ? await this.db
            .select({ id: clinicalArticles.id, title: clinicalArticles.title, summary: clinicalArticles.summary, category_id: clinicalArticles.categoryId })
            .from(clinicalArticles)
            .where(sql`${clinicalArticles.id} IN (${sql.join(missing.map((id) => sql`${id}::uuid`), sql`, `)})`)
        : [];
      const info = new Map([...result.rows, ...extra].map((r) => [r.id, r]));
      const items = fused
        .map(([id, score]) => ({ row: info.get(id), score }))
        .filter((x) => x.row)
        .map(({ row, score }) => ({
          id: row!.id,
          title: row!.title,
          summary: row!.summary,
          categoryId: row!.category_id,
          score,
          matchedBy: keywordIds.includes(row!.id) ? (semanticIds.includes(row!.id) ? 'both' : 'keyword') : 'semantic',
        }));
      await this.logSearch(q, opts, items.length);
      return { query: q, semantic: true, items };
    }

    const items = result.rows
      .slice(0, opts.limit)
      .map((r) => ({ id: r.id, title: r.title, summary: r.summary, categoryId: r.category_id, score: r.rank, matchedBy: 'keyword' as const }));
    await this.logSearch(q, opts, items.length);
    return { query: q, semantic: false, items };
  }

  private async logSearch(q: string, opts: { categoryId?: string; userId?: string }, resultCount: number) {
    await this.db.insert(searchLogs).values({
      userId: opts.userId,
      queryNormalized: q,
      scope: opts.categoryId ? `category:${opts.categoryId}` : 'global',
      resultCount,
    });
  }
}
