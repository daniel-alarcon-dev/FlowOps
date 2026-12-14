import type { Request } from "express";
import { and, desc, eq, inArray, lt, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import {
  ingredients, inventoryLogs, notifications, taskCompletions, timelineEvents,
  type Ingredient, type InventoryLog, type Notification, type TaskCompletion, type TimelineEvent,
} from "@shared/schema";
import { db } from "./db";

/** First page size when the client omits `limit`. Hard cap is 100. */
export const DEFAULT_PAGE_LIMIT = 100;
export const MAX_PAGE_LIMIT = 100;
const TASK_HISTORY_LIMIT = 20;

export interface ListPage {
  limit: number;
  before?: string;
}

interface Cursor {
  at: Date;
  id: string;
}

function httpError(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

/** `before` is the id of the last row already shown. `limit` above 100 is clipped. */
export function readListPage(req: Request): ListPage {
  const limitValue = req.query.limit;
  let limit = DEFAULT_PAGE_LIMIT;
  if (limitValue !== undefined) {
    if (typeof limitValue !== "string" || !/^[0-9]+$/.test(limitValue)) {
      throw httpError(400, "limit must be a positive integer");
    }
    const parsed = Number(limitValue);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      throw httpError(400, "limit must be a positive integer");
    }
    limit = Math.min(parsed, MAX_PAGE_LIMIT);
  }

  const beforeValue = req.query.before;
  if (beforeValue === undefined) return { limit };
  if (typeof beforeValue !== "string" || beforeValue.length === 0 || beforeValue.length > 80) {
    throw httpError(400, "before must be a row id");
  }
  return { limit, before: beforeValue };
}

function olderThan(dateColumn: AnyColumn, idColumn: AnyColumn, cursor: Cursor): SQL {
  return or(
    lt(dateColumn, cursor.at),
    and(eq(dateColumn, cursor.at), lt(idColumn, cursor.id)),
  ) ?? sql`false`;
}

async function pageDescending<T>(
  page: ListPage,
  loadCursor: (id: string) => Promise<Cursor | undefined>,
  loadRows: (cursor: Cursor | undefined) => Promise<T[]>,
): Promise<T[]> {
  if (!page.before) return loadRows(undefined);
  const cursor = await loadCursor(page.before);
  if (!cursor) throw httpError(400, "before does not match a visible row");
  return loadRows(cursor);
}

export function listTimeline(establishment: string | undefined, page: ListPage): Promise<TimelineEvent[]> {
  const scope = establishment ? eq(timelineEvents.establishment, establishment) : undefined;
  return pageDescending(
    page,
    async (id) => {
      const [row] = await db.select({ id: timelineEvents.id, at: timelineEvents.timestamp })
        .from(timelineEvents)
        .where(and(scope, eq(timelineEvents.id, id)))
        .limit(1);
      return row;
    },
    (cursor) => db.select().from(timelineEvents)
      .where(and(scope, cursor ? olderThan(timelineEvents.timestamp, timelineEvents.id, cursor) : undefined))
      .orderBy(desc(timelineEvents.timestamp), desc(timelineEvents.id))
      .limit(page.limit),
  );
}

export function listInventoryLogs(establishment: string | undefined, page: ListPage): Promise<InventoryLog[]> {
  const scope = establishment ? eq(inventoryLogs.establishment, establishment) : undefined;
  return pageDescending(
    page,
    async (id) => {
      const [row] = await db.select({ id: inventoryLogs.id, at: inventoryLogs.date })
        .from(inventoryLogs)
        .where(and(scope, eq(inventoryLogs.id, id)))
        .limit(1);
      return row;
    },
    (cursor) => db.select().from(inventoryLogs)
      .where(and(scope, cursor ? olderThan(inventoryLogs.date, inventoryLogs.id, cursor) : undefined))
      .orderBy(desc(inventoryLogs.date), desc(inventoryLogs.id))
      .limit(page.limit),
  );
}

export function listNotifications(recipientId: string, page: ListPage): Promise<Notification[]> {
  const scope = eq(notifications.recipientId, recipientId);
  return pageDescending(
    page,
    async (id) => {
      const [row] = await db.select({ id: notifications.id, at: notifications.createdAt })
        .from(notifications)
        .where(and(scope, eq(notifications.id, id)))
        .limit(1);
      return row;
    },
    (cursor) => db.select().from(notifications)
      .where(and(scope, cursor ? olderThan(notifications.createdAt, notifications.id, cursor) : undefined))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(page.limit),
  );
}

export function listTaskCompletions(taskId: string, page: ListPage): Promise<TaskCompletion[]> {
  const scope = eq(taskCompletions.taskId, taskId);
  return pageDescending(
    page,
    async (id) => {
      const [row] = await db.select({ id: taskCompletions.id, at: taskCompletions.completedAt })
        .from(taskCompletions)
        .where(and(scope, eq(taskCompletions.id, id)))
        .limit(1);
      return row;
    },
    (cursor) => db.select().from(taskCompletions)
      .where(and(scope, cursor ? olderThan(taskCompletions.completedAt, taskCompletions.id, cursor) : undefined))
      .orderBy(desc(taskCompletions.completedAt), desc(taskCompletions.id))
      .limit(page.limit),
  );
}

export interface TaskHistoryRow {
  id: string;
  taskId: string;
  completedAt: Date;
  completedBy: string;
  photo: string;
}

/** At most 20 completions per task, chosen in SQL rather than after loading the full history. */
export async function listTaskHistory(taskIds: string[]): Promise<TaskHistoryRow[]> {
  if (taskIds.length === 0) return [];
  const ranked = db.select({
    id: taskCompletions.id,
    taskId: taskCompletions.taskId,
    completedAt: taskCompletions.completedAt,
    completedBy: taskCompletions.completedBy,
    photo: taskCompletions.photo,
    rn: sql<number>`row_number() over (partition by ${taskCompletions.taskId} order by ${taskCompletions.completedAt} desc, ${taskCompletions.id} desc)`.as("rn"),
  }).from(taskCompletions)
    .where(inArray(taskCompletions.taskId, taskIds))
    .as("ranked_task_history");

  return db.select({
    id: ranked.id,
    taskId: ranked.taskId,
    completedAt: ranked.completedAt,
    completedBy: ranked.completedBy,
    photo: ranked.photo,
  }).from(ranked).where(sql`${ranked.rn} <= ${TASK_HISTORY_LIMIT}`);
}

export async function ingredientsByMenuItem(menuItemIds: string[]): Promise<Map<string, Ingredient[]>> {
  const grouped = new Map<string, Ingredient[]>();
  if (menuItemIds.length === 0) return grouped;
  const rows = await db.select().from(ingredients).where(inArray(ingredients.menuItemId, menuItemIds));
  for (const row of rows) {
    const list = grouped.get(row.menuItemId) ?? [];
    list.push(row);
    grouped.set(row.menuItemId, list);
  }
  return grouped;
}
