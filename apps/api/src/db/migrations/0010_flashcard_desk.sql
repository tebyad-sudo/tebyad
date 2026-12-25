CREATE TABLE "flashcard_desk_items" (
	"user_id" uuid NOT NULL,
	"deck_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flashcard_desk_items_user_id_deck_id_pk" PRIMARY KEY("user_id","deck_id")
);
--> statement-breakpoint
ALTER TABLE "flashcard_decks" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "flashcard_review_states" ADD COLUMN "learning_step" smallint DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "flashcard_review_states" ADD COLUMN "mastered" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "flashcard_desk_items" ADD CONSTRAINT "flashcard_desk_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcard_desk_items" ADD CONSTRAINT "flashcard_desk_items_deck_id_flashcard_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."flashcard_decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcard_review_states" ADD CONSTRAINT "flashcard_learning_step_range" CHECK ("flashcard_review_states"."learning_step" BETWEEN 0 AND 3);--> statement-breakpoint
-- Existing schedules already met the reference definition of «تثبیت‌شده».
UPDATE "flashcard_review_states" SET "mastered" = true WHERE "interval_days" >= 21 AND "repetitions" >= 4;
