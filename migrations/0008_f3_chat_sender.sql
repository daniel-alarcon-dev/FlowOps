ALTER TABLE "chat_messages" ADD COLUMN "sender_id" varchar;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_sender_id_users_id_fk" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_messages_sender_id_idx" ON "chat_messages" USING btree ("sender_id");--> statement-breakpoint
UPDATE "chat_messages" AS m
SET "sender_id" = matched.id
FROM (
  SELECT name, establishment, MIN(id) AS id
  FROM "users"
  GROUP BY name, establishment
  HAVING COUNT(*) = 1
) AS matched
WHERE m."sender_id" IS NULL
  AND m."sender" = matched.name
  AND m."establishment" = matched.establishment;