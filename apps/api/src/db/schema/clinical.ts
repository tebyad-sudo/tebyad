import { sql, type SQL } from 'drizzle-orm';
import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
  bigserial,
  bigint,
  check,
} from 'drizzle-orm/pg-core';
import { createdAt, EMBEDDING_DIMENSIONS, id, tsvector, updatedAt } from './_common.js';
import { users } from './identity.js';

/** Tree of clinical categories, admin defined (DEC-020). */
export const clinicalCategories = pgTable(
  'clinical_categories',
  {
    id: id(),
    parentId: uuid('parent_id'),
    title: text('title').notNull(),
    slug: text('slug').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    /** DEC-022: all clinical categories are available offline. Kept as a flag for future exceptions. */
    availableOffline: boolean('available_offline').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({ columns: [t.parentId], foreignColumns: [t.id], name: 'clinical_categories_parent_fk' }),
    uniqueIndex('clinical_categories_slug_uq').on(t.slug),
    index('clinical_categories_parent_idx').on(t.parentId),
  ],
);

export const contentStatus = pgEnum('content_status', ['draft', 'published', 'archived']);

/**
 * Clinical article. `sections` keeps the Word structure (standard headings, DEC-026).
 *
 * Search (fixes findings 1, 2 and 4 of the reference-doc review):
 * - `search_title` / `search_body` hold text already passed through
 *   normalizePersian() by the application (title + summary + ALL section text).
 * - `search_tsv` is generated from both, so the body is indexed too.
 * - a trigram index on `search_title` serves fuzzy/partial title matches.
 */
export const clinicalArticles = pgTable(
  'clinical_articles',
  {
    id: id(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => clinicalCategories.id),
    title: text('title').notNull(),
    summary: text('summary'),
    /** [{ heading: string, html: string }] */
    sections: jsonb('sections').notNull().default(sql`'[]'::jsonb`),
    /** Spelling variants and synonyms users type («کلمات کلیدی»): searchable, never shown to readers. */
    keywords: jsonb('keywords').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    status: contentStatus('status').notNull().default('draft'),
    /** Increments on every content change; matches clinical_article_revisions.version. */
    version: integer('version').notNull().default(1),
    searchTitle: text('search_title').notNull().default(''),
    searchBody: text('search_body').notNull().default(''),
    searchTsv: tsvector('search_tsv')
      .notNull()
      .generatedAlwaysAs(
        (): SQL =>
          sql`setweight(to_tsvector('simple', coalesce(${clinicalArticles.searchTitle}, '')), 'A') || setweight(to_tsvector('simple', coalesce(${clinicalArticles.searchBody}, '')), 'B')`,
      ),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    /** Opens of the article; tie-breaker in search and order of category lists (CLIN-01). */
    viewCount: bigint('view_count', { mode: 'number' }).notNull().default(0),
    /** Public cover image URL (served by the API, content-hash name). */
    coverPath: text('cover_path'),
    /** Public gallery image URLs, in order. */
    gallery: jsonb('gallery').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** Explanation audio/video (reference §4.2): an uploaded audio file or an https link. */
    mediaType: text('media_type'),
    mediaKey: text('media_key'),
    mediaUrl: text('media_url'),
    updatedBy: uuid('updated_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('clinical_articles_category_idx').on(t.categoryId),
    index('clinical_articles_category_views_idx').on(t.categoryId, t.viewCount.desc()).where(sql`${t.status} = 'published'`),
    check('clinical_article_media_type', sql`${t.mediaType} IS NULL OR ${t.mediaType} IN ('audio', 'video')`),
    check('clinical_article_media_source', sql`${t.mediaType} IS NULL OR num_nonnulls(${t.mediaKey}, ${t.mediaUrl}) = 1`),
    check('clinical_article_media_https', sql`${t.mediaUrl} IS NULL OR ${t.mediaUrl} LIKE 'https://%'`),
    index('clinical_articles_tsv_idx').using('gin', t.searchTsv),
    index('clinical_articles_title_trgm_idx').using('gin', t.searchTitle.op('gin_trgm_ops')),
  ],
);

/**
 * Every saved version of an article. DEC-023 says content is published without a
 * second reviewer, so a full change history and quick rollback are the safety net.
 */
export const clinicalArticleRevisions = pgTable(
  'clinical_article_revisions',
  {
    id: id(),
    articleId: uuid('article_id')
      .notNull()
      .references(() => clinicalArticles.id),
    version: integer('version').notNull(),
    title: text('title').notNull(),
    summary: text('summary'),
    sections: jsonb('sections').notNull(),
    changedBy: uuid('changed_by').references(() => users.id),
    changeNote: text('change_note'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('clinical_article_revisions_uq').on(t.articleId, t.version)],
);

/** RAG chunks (finding 3): many vectors per article, rebuilt when the article version changes. */
export const articleChunks = pgTable(
  'article_chunks',
  {
    id: id(),
    articleId: uuid('article_id')
      .notNull()
      .references(() => clinicalArticles.id, { onDelete: 'cascade' }),
    articleVersion: integer('article_version').notNull(),
    chunkIndex: integer('chunk_index').notNull(),
    heading: text('heading'),
    content: text('content').notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('article_chunks_uq').on(t.articleId, t.articleVersion, t.chunkIndex),
    index('article_chunks_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);

/**
 * Medical calculators as declarative JSON formulas (architecture row 18), never
 * free JavaScript. `testCases` must pass before status can become published.
 */
export const medicalCalculators = pgTable(
  'medical_calculators',
  {
    id: id(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    categoryId: uuid('category_id').references(() => clinicalCategories.id),
    definition: jsonb('definition').notNull(),
    testCases: jsonb('test_cases').notNull().default(sql`'[]'::jsonb`),
    status: contentStatus('status').notNull().default('draft'),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('medical_calculators_slug_uq').on(t.slug)],
);

export const bookmarks = pgTable(
  'bookmarks',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    articleId: uuid('article_id')
      .notNull()
      .references(() => clinicalArticles.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.articleId] })],
);

/** Search analytics, including zero-result queries (content gaps). */
export const searchLogs = pgTable(
  'search_logs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id').references(() => users.id),
    queryNormalized: text('query_normalized').notNull(),
    scope: text('scope').notNull(),
    resultCount: integer('result_count').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('search_logs_zero_idx').on(t.createdAt).where(sql`${t.resultCount} = 0`)],
);
