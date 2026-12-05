-- Assignments allow multiple languages; each Group 1.1 scan creates one scan per language (sharing a batch_id).
ALTER TABLE "assignments" ALTER COLUMN "language" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "languages" "language"[];--> statement-breakpoint
UPDATE "assignments" SET "languages" = ARRAY["language"]::"language"[];--> statement-breakpoint
ALTER TABLE "assignments" ALTER COLUMN "languages" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "similarity_scans" ADD COLUMN "batch_id" uuid;--> statement-breakpoint
ALTER TABLE "similarity_scans" ADD COLUMN "language" "language";--> statement-breakpoint
UPDATE "similarity_scans" s SET "batch_id" = s."id", "language" = a."language" FROM "assignments" a WHERE a."id" = s."assignment_id";--> statement-breakpoint
ALTER TABLE "similarity_scans" ALTER COLUMN "batch_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "similarity_scans" ALTER COLUMN "language" SET NOT NULL;
