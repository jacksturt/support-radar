ALTER TABLE "tickets" ADD COLUMN "engineer_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "engineer_details" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "engineer_project" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "engineer_staff_thread_id" text;