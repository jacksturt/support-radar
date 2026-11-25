CREATE TABLE "ticket_replies" (
	"id" serial PRIMARY KEY NOT NULL,
	"ticket_id" integer NOT NULL,
	"message_id" bigint NOT NULL,
	"verdict" text DEFAULT 'pending' NOT NULL,
	"explanation" text,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_at" timestamp with time zone,
	CONSTRAINT "ticket_replies_message_id_unique" UNIQUE("message_id")
);
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "answer_state" text DEFAULT 'unanswered' NOT NULL;--> statement-breakpoint
ALTER TABLE "ticket_replies" ADD CONSTRAINT "ticket_replies_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ticket_replies_ticket_idx" ON "ticket_replies" USING btree ("ticket_id");