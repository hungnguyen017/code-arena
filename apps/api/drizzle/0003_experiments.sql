CREATE TABLE "dataset_items" (
	"submission_id" uuid PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"category" text,
	"in_consistency_set" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "experiments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"plans" jsonb NOT NULL,
	"repeats" integer DEFAULT 1 NOT NULL,
	"model" text NOT NULL,
	"submission_ids" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"planned_runs" integer NOT NULL,
	"resume_at" timestamp with time zone,
	"last_error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "is_dataset" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "experiment_runs" ADD COLUMN "experiment_id" uuid;--> statement-breakpoint
ALTER TABLE "dataset_items" ADD CONSTRAINT "dataset_items_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiments" ADD CONSTRAINT "experiments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiment_runs" ADD CONSTRAINT "experiment_runs_experiment_id_experiments_id_fk" FOREIGN KEY ("experiment_id") REFERENCES "public"."experiments"("id") ON DELETE cascade ON UPDATE no action;