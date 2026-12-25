import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { WASTE_REASONS, type WasteReport } from "@shared/inventory";
import { inventoryLogs } from "@shared/schema";
import { db } from "./db";

export interface WasteReportFilter {
  establishment?: string;
  from?: Date;
  to?: Date;
}

function asNumber(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function loadWasteReport(filter: WasteReportFilter): Promise<WasteReport> {
  const conditions = [inArray(inventoryLogs.reason, [...WASTE_REASONS])];
  if (filter.establishment) conditions.push(eq(inventoryLogs.establishment, filter.establishment));
  if (filter.from) conditions.push(gte(inventoryLogs.date, filter.from));
  if (filter.to) conditions.push(lte(inventoryLogs.date, filter.to));
  const where = and(...conditions);

  const quantityExpr = sql<number>`coalesce(sum(-${inventoryLogs.change}), 0)`;
  const costExpr = sql<number>`coalesce(sum(${inventoryLogs.cost}), 0)`;
  const countExpr = sql<number>`count(*)::int`;

  const [totals] = await db.select({
    quantity: quantityExpr,
    cost: costExpr,
  }).from(inventoryLogs).where(where);

  const byReason = await db.select({
    reason: inventoryLogs.reason,
    quantity: quantityExpr,
    cost: costExpr,
    count: countExpr,
  }).from(inventoryLogs)
    .where(where)
    .groupBy(inventoryLogs.reason)
    .orderBy(inventoryLogs.reason);

  const byItem = await db.select({
    itemName: inventoryLogs.itemName,
    inventoryItemId: inventoryLogs.inventoryItemId,
    quantity: quantityExpr,
    cost: costExpr,
    count: countExpr,
  }).from(inventoryLogs)
    .where(where)
    .groupBy(inventoryLogs.itemName, inventoryLogs.inventoryItemId)
    .orderBy(inventoryLogs.itemName);

  return {
    totalQuantity: asNumber(totals?.quantity),
    totalCost: asNumber(totals?.cost),
    byReason: byReason.map((row) => ({
      reason: row.reason,
      quantity: asNumber(row.quantity),
      cost: asNumber(row.cost),
      count: asNumber(row.count),
    })),
    byItem: byItem.map((row) => ({
      itemName: row.itemName,
      inventoryItemId: row.inventoryItemId,
      quantity: asNumber(row.quantity),
      cost: asNumber(row.cost),
      count: asNumber(row.count),
    })),
  };
}
