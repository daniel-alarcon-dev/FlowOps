CREATE TABLE "stored_images" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mime_type" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"establishment" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "stored_images_establishment_idx" ON "stored_images" USING btree ("establishment");--> statement-breakpoint
INSERT INTO "stored_images" ("id", "mime_type", "bytes", "establishment", "created_at")
SELECT
	'tc-' || tc.id,
	substring(tc.photo from '^data:(image/[A-Za-z0-9.+-]+);base64,'),
	decode(regexp_replace(split_part(tc.photo, ',', 2), '\s', '', 'g'), 'base64'),
	wt.establishment,
	tc.completed_at
FROM task_completions tc
INNER JOIN weekly_tasks wt ON wt.id = tc.task_id
WHERE tc.photo LIKE 'data:image/%;base64,%'
	AND substring(tc.photo from '^data:(image/[A-Za-z0-9.+-]+);base64,') IS NOT NULL;--> statement-breakpoint
UPDATE task_completions tc
SET photo = '/api/images/' || si.id
FROM stored_images si
WHERE si.id = 'tc-' || tc.id;--> statement-breakpoint
INSERT INTO "stored_images" ("id", "mime_type", "bytes", "establishment", "created_at")
SELECT
	'tl-' || te.id,
	substring(te.photo from '^data:(image/[A-Za-z0-9.+-]+);base64,'),
	decode(regexp_replace(split_part(te.photo, ',', 2), '\s', '', 'g'), 'base64'),
	te.establishment,
	te.timestamp
FROM timeline_events te
WHERE te.photo LIKE 'data:image/%;base64,%'
	AND substring(te.photo from '^data:(image/[A-Za-z0-9.+-]+);base64,') IS NOT NULL;--> statement-breakpoint
UPDATE timeline_events te
SET photo = '/api/images/' || si.id
FROM stored_images si
WHERE si.id = 'tl-' || te.id;