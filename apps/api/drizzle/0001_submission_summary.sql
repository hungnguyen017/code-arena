ALTER TABLE "submissions" ADD COLUMN "verdict" "verdict";--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "passed" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "total" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "compile_error" text;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "error_message" text;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "judged_at" timestamp with time zone;