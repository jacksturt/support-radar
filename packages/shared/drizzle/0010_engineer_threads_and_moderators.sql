CREATE TABLE "engineer_threads" (
	"thread_id" text PRIMARY KEY NOT NULL,
	"author_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"topic" text NOT NULL,
	"project" text,
	"ticket_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mod_actions" ADD COLUMN "requested_by" text;--> statement-breakpoint
ALTER TABLE "mod_actions" ADD COLUMN "requested_by_name" text;