CREATE TABLE "moderator_links" (
	"discord_id" text PRIMARY KEY NOT NULL,
	"linear_user_id" text NOT NULL,
	"linear_name" text NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL
);
