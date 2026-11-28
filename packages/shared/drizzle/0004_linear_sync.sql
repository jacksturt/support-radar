ALTER TABLE "tickets" ADD COLUMN "linear_issue_id" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "linear_identifier" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "linear_url" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "linear_state_type" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "linear_claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "linear_synced_messages" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "linear_error" text;