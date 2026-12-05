ALTER TABLE "assignments" ADD COLUMN "starter_code" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "editable_ranges" jsonb;