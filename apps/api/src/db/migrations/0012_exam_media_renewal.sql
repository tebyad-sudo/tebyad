CREATE TABLE "question_option_stats" (
	"option_id" uuid PRIMARY KEY NOT NULL,
	"question_id" uuid NOT NULL,
	"picked_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "discount_codes" ADD COLUMN "user_id" uuid;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD COLUMN "origin" text DEFAULT 'admin' NOT NULL;--> statement-breakpoint
ALTER TABLE "questions" ADD COLUMN "explanation_image_key" text;--> statement-breakpoint
ALTER TABLE "questions" ADD COLUMN "explanation_audio_key" text;--> statement-breakpoint
ALTER TABLE "questions" ADD COLUMN "explanation_video_url" text;--> statement-breakpoint
ALTER TABLE "question_option_stats" ADD CONSTRAINT "question_option_stats_option_id_question_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."question_options"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_option_stats" ADD CONSTRAINT "question_option_stats_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "question_option_stats_q_idx" ON "question_option_stats" USING btree ("question_id");--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "discount_codes_user_idx" ON "discount_codes" USING btree ("user_id","origin") WHERE "discount_codes"."user_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_origin" CHECK ("discount_codes"."origin" IN ('admin', 'renewal', 'winback'));--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "question_explanation_video_https" CHECK ("questions"."explanation_video_url" IS NULL OR "questions"."explanation_video_url" LIKE 'https://%');