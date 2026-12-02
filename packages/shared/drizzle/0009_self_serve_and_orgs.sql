ALTER TABLE "authors" ADD COLUMN "org" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "self_serve" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "help_offered" jsonb;