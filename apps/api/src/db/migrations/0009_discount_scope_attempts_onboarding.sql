CREATE TYPE "public"."discount_scope" AS ENUM('all', 'subscription', 'product');--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "onboarded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD COLUMN "scope" "discount_scope" DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD COLUMN "product_id" uuid;--> statement-breakpoint
ALTER TABLE "quizzes" ADD COLUMN "max_attempts" integer;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_codes_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_scope_product" CHECK (("discount_codes"."scope" = 'product') = ("discount_codes"."product_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "quizzes" ADD CONSTRAINT "quiz_max_attempts" CHECK ("quizzes"."max_attempts" IS NULL OR "quizzes"."max_attempts" > 0);