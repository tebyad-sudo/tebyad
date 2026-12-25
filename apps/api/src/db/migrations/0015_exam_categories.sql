CREATE TYPE "public"."exam_category" AS ENUM('residency', 'basic_sciences', 'pre_internship', 'clinical_competency', 'employment', 'other');--> statement-breakpoint
ALTER TABLE "exams" ADD COLUMN "category" "exam_category" DEFAULT 'other' NOT NULL;--> statement-breakpoint
ALTER TABLE "exams" ADD COLUMN "period" smallint;--> statement-breakpoint
ALTER TABLE "exams" ADD COLUMN "topic_lesson_id" uuid;--> statement-breakpoint
ALTER TABLE "exams" ADD CONSTRAINT "exams_topic_lesson_id_lessons_id_fk" FOREIGN KEY ("topic_lesson_id") REFERENCES "public"."lessons"("id") ON DELETE no action ON UPDATE no action;