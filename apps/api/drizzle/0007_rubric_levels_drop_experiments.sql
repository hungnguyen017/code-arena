-- Experiments feature removed: drop dataset assignments (and their submissions via cascade), then the experiment tables.
DELETE FROM "assignments" WHERE "is_dataset" = true;--> statement-breakpoint
ALTER TABLE "grading_runs" DROP CONSTRAINT IF EXISTS "grading_runs_experiment_run_id_experiment_runs_id_fk";--> statement-breakpoint
ALTER TABLE "grading_runs" DROP COLUMN "experiment_run_id";--> statement-breakpoint
ALTER TABLE "assignments" DROP COLUMN "is_dataset";--> statement-breakpoint
DROP TABLE "ground_truth_scores" CASCADE;--> statement-breakpoint
DROP TABLE "dataset_items" CASCADE;--> statement-breakpoint
DROP TABLE "experiment_runs" CASCADE;--> statement-breakpoint
DROP TABLE "experiments" CASCADE;--> statement-breakpoint
-- Rubric level descriptions (display + AI guidance only).
ALTER TABLE "rubric_criteria" ADD COLUMN "levels" jsonb DEFAULT '[]'::jsonb NOT NULL;
