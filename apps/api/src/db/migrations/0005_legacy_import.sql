ALTER TYPE "public"."video_status" ADD VALUE 'awaiting_source';--> statement-breakpoint
CREATE TABLE "flashcard_deck_grants" (
	"user_id" uuid NOT NULL,
	"deck_id" uuid NOT NULL,
	"source" "access_source" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flashcard_deck_grants_user_id_deck_id_pk" PRIMARY KEY("user_id","deck_id")
);
--> statement-breakpoint
CREATE TABLE "flashcard_deck_group_items" (
	"group_id" uuid NOT NULL,
	"deck_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "flashcard_deck_group_items_group_id_deck_id_pk" PRIMARY KEY("group_id","deck_id")
);
--> statement-breakpoint
CREATE TABLE "flashcard_deck_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"cover_path" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "legacy_id_map" (
	"collection" text NOT NULL,
	"legacy_id" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "legacy_id_map_collection_legacy_id_entity_pk" PRIMARY KEY("collection","legacy_id","entity")
);
--> statement-breakpoint
CREATE TABLE "legacy_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"collection" text NOT NULL,
	"legacy_id" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "major" text;--> statement-breakpoint
ALTER TABLE "flashcard_decks" ADD COLUMN "cover_path" text;--> statement-breakpoint
ALTER TABLE "flashcard_decks" ADD COLUMN "sort_order" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "flashcards" ADD COLUMN "chapter" text;--> statement-breakpoint
ALTER TABLE "course_videos" ADD COLUMN "is_free_preview" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "course_videos" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "courses" ADD COLUMN "cover_path" text;--> statement-breakpoint
ALTER TABLE "legacy_purchases" ADD COLUMN "target_entity" text;--> statement-breakpoint
ALTER TABLE "legacy_purchases" ADD COLUMN "target_id" uuid;--> statement-breakpoint
ALTER TABLE "flashcard_deck_grants" ADD CONSTRAINT "flashcard_deck_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcard_deck_grants" ADD CONSTRAINT "flashcard_deck_grants_deck_id_flashcard_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."flashcard_decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcard_deck_group_items" ADD CONSTRAINT "flashcard_deck_group_items_group_id_flashcard_deck_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."flashcard_deck_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcard_deck_group_items" ADD CONSTRAINT "flashcard_deck_group_items_deck_id_flashcard_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."flashcard_decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legacy_records" ADD CONSTRAINT "legacy_records_batch_id_legacy_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."legacy_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "flashcard_deck_group_items_deck_idx" ON "flashcard_deck_group_items" USING btree ("deck_id");--> statement-breakpoint
CREATE INDEX "legacy_id_map_entity_idx" ON "legacy_id_map" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "legacy_records_collection_id_uq" ON "legacy_records" USING btree ("collection","legacy_id");--> statement-breakpoint
CREATE UNIQUE INDEX "legacy_purchases_legacy_id_uq" ON "legacy_purchases" USING btree ("legacy_purchase_id");