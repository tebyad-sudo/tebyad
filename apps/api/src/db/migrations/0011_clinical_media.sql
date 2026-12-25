ALTER TABLE "clinical_articles" ADD COLUMN "view_count" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "clinical_articles" ADD COLUMN "cover_path" text;--> statement-breakpoint
ALTER TABLE "clinical_articles" ADD COLUMN "gallery" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "clinical_articles" ADD COLUMN "media_type" text;--> statement-breakpoint
ALTER TABLE "clinical_articles" ADD COLUMN "media_key" text;--> statement-breakpoint
ALTER TABLE "clinical_articles" ADD COLUMN "media_url" text;--> statement-breakpoint
CREATE INDEX "clinical_articles_category_views_idx" ON "clinical_articles" USING btree ("category_id","view_count" DESC NULLS LAST) WHERE "clinical_articles"."status" = 'published';--> statement-breakpoint
ALTER TABLE "clinical_articles" ADD CONSTRAINT "clinical_article_media_type" CHECK ("clinical_articles"."media_type" IS NULL OR "clinical_articles"."media_type" IN ('audio', 'video'));--> statement-breakpoint
ALTER TABLE "clinical_articles" ADD CONSTRAINT "clinical_article_media_source" CHECK ("clinical_articles"."media_type" IS NULL OR num_nonnulls("clinical_articles"."media_key", "clinical_articles"."media_url") = 1);--> statement-breakpoint
ALTER TABLE "clinical_articles" ADD CONSTRAINT "clinical_article_media_https" CHECK ("clinical_articles"."media_url" IS NULL OR "clinical_articles"."media_url" LIKE 'https://%');--> statement-breakpoint
-- The main sections of the clinical assistant (reference §5.2). Existing rows (e.g. from the
-- legacy import) keep their titles; calculators are their own module and are linked in the UI.
INSERT INTO "clinical_categories" ("slug", "title", "sort_order") VALUES
  ('orders', 'اوردرها و نسخه‌ها', 1),
  ('drugs', 'اطلاعات دارویی', 2),
  ('ddx', 'تشخیص افتراقی', 3),
  ('diseases', 'اطلاعات بیماری‌ها', 4),
  ('approach', 'اپروچ و گایدلاین', 5),
  ('dictionary', 'دیکشنری و اختصارات', 6),
  ('ecg', 'راهنمای نوار قلب', 7)
ON CONFLICT ("slug") DO NOTHING;
