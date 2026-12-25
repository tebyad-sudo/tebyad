CREATE TYPE "public"."assistant_status" AS ENUM('answered', 'no_sources', 'not_grounded', 'error');--> statement-breakpoint
CREATE TABLE "assistant_queries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"question_redacted" text NOT NULL,
	"answer" text,
	"cited_chunk_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" "assistant_status" NOT NULL,
	"model" text,
	"prompt_tokens" integer,
	"completion_tokens" integer,
	"latency_ms" integer,
	"helpful" boolean,
	"feedback" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_queries" ADD CONSTRAINT "assistant_queries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_queries_user_created_idx" ON "assistant_queries" USING btree ("user_id","created_at");