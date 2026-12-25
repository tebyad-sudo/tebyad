import { z } from 'zod';

export const categorySchema = z.object({
  title: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'نامک فقط حروف کوچک انگلیسی، عدد و خط تیره'),
  parentId: z.uuid().nullable().optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
});
export type CategoryInput = z.infer<typeof categorySchema>;
export const categoryPatchSchema = categorySchema.partial();

export const articleSchema = z.object({
  categoryId: z.uuid(),
  title: z.string().trim().min(1).max(300),
  summary: z.string().max(2000).nullable().optional(),
  sections: z
    .array(z.object({ heading: z.string().max(300), html: z.string().max(500_000) }))
    .max(200),
  /** Hidden search words; missing = keep what the article has. */
  keywords: z.array(z.string().trim().min(1).max(100)).max(300).optional(),
  changeNote: z.string().max(500).optional(),
  /** Optimistic locking: send the version you edited. */
  expectedVersion: z.number().int().positive().optional(),
});
export type ArticleInput = z.infer<typeof articleSchema>;

export const articleListQuerySchema = z.object({
  q: z.string().max(200).optional(),
  status: z.enum(['draft', 'published', 'archived']).optional(),
  categoryId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

/** Publish, unpublish or archive many articles: the listed ones, or every one of a category (and its subcategories) that has status `from`. */
export const bulkStatusSchema = z
  .object({
    ids: z.array(z.uuid()).min(1).max(500).optional(),
    categoryId: z.uuid().optional(),
    from: z.enum(['draft', 'published', 'archived']).default('draft'),
    status: z.enum(['draft', 'published', 'archived']),
  })
  .refine((v) => Boolean(v.ids) !== Boolean(v.categoryId), 'فهرست مطالب یا دسته، یکی از این دو');
export type BulkStatusInput = z.infer<typeof bulkStatusSchema>;
export const statusSchema = z.object({ status: z.enum(['draft', 'published', 'archived']) });
export const rollbackSchema = z.object({ version: z.number().int().positive() });
