CREATE TABLE "user_active_months" (
	"user_id" uuid NOT NULL,
	"month" date NOT NULL,
	CONSTRAINT "user_active_months_user_id_month_pk" PRIMARY KEY("user_id","month")
);
--> statement-breakpoint
CREATE TABLE "manual_financial_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"amount_rial" bigint NOT NULL,
	"occurred_on" date NOT NULL,
	"campaign" text,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "manual_entry_kind" CHECK ("manual_financial_entries"."kind" IN ('ad_spend', 'ads_income', 'b2b_income', 'other_income', 'other_expense')),
	CONSTRAINT "manual_entry_positive" CHECK ("manual_financial_entries"."amount_rial" > 0)
);
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "exams" ADD COLUMN "pass_percent" smallint;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "rating" smallint;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "rated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_active_months" ADD CONSTRAINT "user_active_months_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manual_financial_entries" ADD CONSTRAINT "manual_financial_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "manual_financial_entries_on_idx" ON "manual_financial_entries" USING btree ("occurred_on");--> statement-breakpoint
ALTER TABLE "support_tickets" ADD CONSTRAINT "ticket_rating_range" CHECK ("support_tickets"."rating" IS NULL OR "support_tickets"."rating" BETWEEN 1 AND 5);--> statement-breakpoint
INSERT INTO "user_active_months" ("user_id", "month")
SELECT DISTINCT "user_id", date_trunc('month', "last_seen_at" AT TIME ZONE 'Asia/Tehran')::date FROM "sessions"
ON CONFLICT DO NOTHING;
