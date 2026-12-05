CREATE TABLE "mock_similarity_scans" (
	"id" text PRIMARY KEY NOT NULL,
	"request" jsonb NOT NULL,
	"results" jsonb NOT NULL,
	"ready_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
