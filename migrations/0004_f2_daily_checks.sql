CREATE TABLE "daily_checks" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"checklist_item_id" varchar NOT NULL,
	"user_id" varchar,
	"check_date" date NOT NULL,
	"establishment" text NOT NULL,
	"completed_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "daily_checks_checklist_item_id_check_date_unique" UNIQUE("checklist_item_id","check_date")
);
--> statement-breakpoint
ALTER TABLE "daily_checks" ADD CONSTRAINT "daily_checks_checklist_item_id_checklist_items_id_fk" FOREIGN KEY ("checklist_item_id") REFERENCES "public"."checklist_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_checks" ADD CONSTRAINT "daily_checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "daily_checks_establishment_check_date_idx" ON "daily_checks" USING btree ("establishment","check_date");--> statement-breakpoint
INSERT INTO "daily_checks" ("id", "checklist_item_id", "user_id", "check_date", "establishment", "completed_at")
SELECT DISTINCT ON (parsed.checklist_item_id, parsed.check_date)
	parsed.id,
	parsed.checklist_item_id,
	matched_user.id,
	parsed.check_date,
	parsed.establishment,
	COALESCE(parsed.completed_at, now())
FROM (
	SELECT
		wt.id,
		substring(wt.notes from 'REF:([^|]+)') AS checklist_item_id,
		(substring(wt.notes from 'DATE:([0-9]{4}-[0-9]{2}-[0-9]{2})'))::date AS check_date,
		wt.establishment,
		wt.assigned_to,
		wt.completed_at
	FROM weekly_tasks wt
	WHERE wt.notes IS NOT NULL
		AND wt.notes ~ 'DATE:[0-9]{4}-[0-9]{2}-[0-9]{2}'
		AND wt.notes ~ 'REF:[^|]+'
) parsed
INNER JOIN checklist_items ci ON ci.id = parsed.checklist_item_id
LEFT JOIN LATERAL (
	SELECT users.id
	FROM users
	WHERE users.name = parsed.assigned_to
	ORDER BY
		CASE
			WHEN users.establishment = parsed.establishment THEN 0
			WHEN users.establishment = 'Global' THEN 1
			ELSE 2
		END,
		users.id
	LIMIT 1
) matched_user ON true
ORDER BY parsed.checklist_item_id, parsed.check_date, parsed.id
ON CONFLICT ("checklist_item_id", "check_date") DO NOTHING;