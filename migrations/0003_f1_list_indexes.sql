CREATE INDEX "chat_messages_establishment_timestamp_idx" ON "chat_messages" USING btree ("establishment","timestamp");--> statement-breakpoint
CREATE INDEX "checklist_items_establishment_completed_at_idx" ON "checklist_items" USING btree ("establishment","completed_at");--> statement-breakpoint
CREATE INDEX "ingredients_menu_item_id_idx" ON "ingredients" USING btree ("menu_item_id");--> statement-breakpoint
CREATE INDEX "notifications_recipient_id_idx" ON "notifications" USING btree ("recipient_id");--> statement-breakpoint
CREATE INDEX "task_completions_task_id_idx" ON "task_completions" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "timeline_events_establishment_timestamp_idx" ON "timeline_events" USING btree ("establishment","timestamp");--> statement-breakpoint
CREATE INDEX "weekly_tasks_establishment_completed_at_idx" ON "weekly_tasks" USING btree ("establishment","completed_at");