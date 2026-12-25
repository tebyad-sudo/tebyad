CREATE TYPE "public"."access_mode" AS ENUM('free', 'subscription', 'purchase', 'subscription_or_purchase');--> statement-breakpoint
CREATE TYPE "public"."product_kind" AS ENUM('course', 'channel', 'podcast', 'book', 'flashcard_deck');--> statement-breakpoint
ALTER TYPE "public"."payment_purpose" ADD VALUE 'product';--> statement-breakpoint
CREATE TABLE "product_entitlements" (
	"user_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"source" "access_source" NOT NULL,
	"payment_id" uuid,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_entitlements_user_id_product_id_pk" PRIMARY KEY("user_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "product_kind" NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"description" text,
	"cover_path" text,
	"gallery" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"access_mode" "access_mode" DEFAULT 'subscription' NOT NULL,
	"price_rial" bigint,
	"sale_price_rial" bigint,
	"sale_starts_at" timestamp with time zone,
	"sale_ends_at" timestamp with time zone,
	"access_days" integer,
	"is_published" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_price_nonnegative" CHECK (("products"."price_rial" IS NULL OR "products"."price_rial" >= 0) AND ("products"."sale_price_rial" IS NULL OR "products"."sale_price_rial" >= 0)),
	CONSTRAINT "products_sale_below_price" CHECK ("products"."sale_price_rial" IS NULL OR ("products"."price_rial" IS NOT NULL AND "products"."sale_price_rial" < "products"."price_rial")),
	CONSTRAINT "products_sale_window" CHECK ("products"."sale_starts_at" IS NULL OR "products"."sale_ends_at" IS NULL OR "products"."sale_ends_at" > "products"."sale_starts_at"),
	CONSTRAINT "products_access_days" CHECK ("products"."access_days" IS NULL OR "products"."access_days" > 0),
	CONSTRAINT "products_sold_has_price" CHECK ("products"."access_mode" NOT IN ('purchase', 'subscription_or_purchase') OR "products"."price_rial" IS NOT NULL)
);
--> statement-breakpoint
-- Data: every existing course and deck becomes a product with the same id (ADR-0015).
INSERT INTO "products" ("id", "kind", "slug", "title", "description", "cover_path", "access_mode", "price_rial", "is_published", "sort_order", "created_at", "updated_at")
SELECT "id", CASE WHEN "slug" LIKE 'tt-%' THEN 'channel'::product_kind ELSE 'course'::product_kind END, "slug", "title", "description", "cover_path",
       CASE WHEN "price_rial" IS NULL THEN 'subscription'::access_mode ELSE 'subscription_or_purchase'::access_mode END,
       "price_rial", "is_published", 0, "created_at", "updated_at"
FROM "courses";--> statement-breakpoint
INSERT INTO "products" ("id", "kind", "slug", "title", "description", "cover_path", "access_mode", "is_published", "sort_order", "created_at", "updated_at")
SELECT "id", 'flashcard_deck'::product_kind, 'deck-' || left(replace("id"::text, '-', ''), 12), "title", "description", "cover_path",
       'subscription'::access_mode, "is_published", "sort_order", "created_at", "updated_at"
FROM "flashcard_decks";--> statement-breakpoint
INSERT INTO "product_entitlements" ("user_id", "product_id", "source", "payment_id", "starts_at", "created_at")
SELECT "user_id", "course_id", "source", "payment_id", "created_at", "created_at" FROM "course_enrollments";--> statement-breakpoint
INSERT INTO "product_entitlements" ("user_id", "product_id", "source", "starts_at", "created_at")
SELECT "user_id", "deck_id", "source", "created_at", "created_at" FROM "flashcard_deck_grants"
ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "flashcard_deck_grants" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "course_enrollments" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "flashcard_deck_grants" CASCADE;--> statement-breakpoint
DROP TABLE "course_enrollments" CASCADE;--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payment_item_matches_purpose";--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_course_id_courses_id_fk";
--> statement-breakpoint
DROP INDEX "courses_slug_uq";--> statement-breakpoint
ALTER TABLE "flashcard_decks" ALTER COLUMN "id" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "courses" ALTER COLUMN "id" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "product_id" uuid;--> statement-breakpoint
ALTER TABLE "product_entitlements" ADD CONSTRAINT "product_entitlements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_entitlements" ADD CONSTRAINT "product_entitlements_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_entitlements" ADD CONSTRAINT "product_entitlements_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_entitlements_product_idx" ON "product_entitlements" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "products_slug_uq" ON "products" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "products_listing_idx" ON "products" USING btree ("kind","sort_order","id") WHERE "products"."is_published" AND "products"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcard_decks" ADD CONSTRAINT "flashcard_decks_id_products_id_fk" FOREIGN KEY ("id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courses" ADD CONSTRAINT "courses_id_products_id_fk" FOREIGN KEY ("id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" DROP COLUMN "course_id";--> statement-breakpoint
ALTER TABLE "flashcard_decks" DROP COLUMN "title";--> statement-breakpoint
ALTER TABLE "flashcard_decks" DROP COLUMN "description";--> statement-breakpoint
ALTER TABLE "flashcard_decks" DROP COLUMN "is_published";--> statement-breakpoint
ALTER TABLE "flashcard_decks" DROP COLUMN "cover_path";--> statement-breakpoint
ALTER TABLE "flashcard_decks" DROP COLUMN "sort_order";--> statement-breakpoint
ALTER TABLE "courses" DROP COLUMN "slug";--> statement-breakpoint
ALTER TABLE "courses" DROP COLUMN "title";--> statement-breakpoint
ALTER TABLE "courses" DROP COLUMN "description";--> statement-breakpoint
ALTER TABLE "courses" DROP COLUMN "price_rial";--> statement-breakpoint
ALTER TABLE "courses" DROP COLUMN "cover_path";--> statement-breakpoint
ALTER TABLE "courses" DROP COLUMN "is_published";--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payment_item_matches_purpose" CHECK (("payments"."purpose"::text = 'subscription' AND "payments"."plan_id" IS NOT NULL AND "payments"."product_id" IS NULL)
       OR ("payments"."purpose"::text = 'product' AND "payments"."product_id" IS NOT NULL AND "payments"."plan_id" IS NULL)
       OR ("payments"."purpose"::text = 'wallet_topup' AND "payments"."plan_id" IS NULL AND "payments"."product_id" IS NULL));