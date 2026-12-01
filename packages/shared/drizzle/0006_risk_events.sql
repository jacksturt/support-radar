CREATE TABLE "risk_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"author_id" text NOT NULL,
	"message_id" bigint,
	"delta" real NOT NULL,
	"labels" text[] DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "risk_events" ADD CONSTRAINT "risk_events_author_id_authors_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."authors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_events" ADD CONSTRAINT "risk_events_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "risk_events_author_created_idx" ON "risk_events" USING btree ("author_id","created_at");--> statement-breakpoint
-- Backfill the ledger from past analyses, so existing authors have history.
-- Weights mirror LABEL_INFO in taxonomy.ts; analyses.labels already holds only
-- labels at or above the display threshold, the ones that counted toward risk.
INSERT INTO "risk_events" ("author_id", "message_id", "delta", "labels", "created_at")
SELECT m."author_id", m."id",
  (SELECT sum(
     (CASE l WHEN 'toxic' THEN 10 WHEN 'harassment' THEN 20 WHEN 'hate_speech' THEN 40 WHEN 'scam_phishing' THEN 35
             WHEN 'spam' THEN 12 WHEN 'self_promo' THEN 4 WHEN 'nsfw' THEN 15 WHEN 'violent_extremism' THEN 50 ELSE 0 END)
     * coalesce((a."label_confidence"->>l)::real, 0))
   FROM unnest(a."labels") AS l),
  a."labels", m."created_at"
FROM "analyses" a JOIN "messages" m ON m."id" = a."message_id"
WHERE cardinality(a."labels") > 0;
