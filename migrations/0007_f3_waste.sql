ALTER TABLE "inventory" ADD COLUMN "min_stock" numeric DEFAULT 0;--> statement-breakpoint
ALTER TABLE "inventory_logs" ADD COLUMN "cost" numeric;--> statement-breakpoint
UPDATE "inventory"
SET "status" = CASE
	WHEN COALESCE("quantity", 0) <= 0 THEN 'OUT'
	WHEN COALESCE("quantity", 0) <= COALESCE("min_stock", 0) THEN 'LOW'
	ELSE 'OK'
END;