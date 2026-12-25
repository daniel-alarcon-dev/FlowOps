export const INVENTORY_STATUSES = ["OK", "LOW", "OUT"] as const;
export type InventoryStatus = typeof INVENTORY_STATUSES[number];

export const WASTE_REASONS = [
  "Expired",
  "Damaged",
  "Spoiled",
  "Spillage",
  "Prep error",
  "Other",
] as const;
export type WasteReason = typeof WASTE_REASONS[number];

/** Status comes from quantity and the minimum stock, not from a manual toggle. */
export function inventoryStatus(quantity: number, minStock: number): InventoryStatus {
  if (quantity <= 0) return "OUT";
  if (quantity <= minStock) return "LOW";
  return "OK";
}

export function wasteCost(quantity: number, costPerUnit: number | null | undefined): number {
  return quantity * Number(costPerUnit ?? 0);
}

export interface WasteReportReasonRow {
  reason: string;
  quantity: number;
  cost: number;
  count: number;
}

export interface WasteReportItemRow {
  itemName: string;
  inventoryItemId: string | null;
  quantity: number;
  cost: number;
  count: number;
}

export interface WasteReport {
  totalQuantity: number;
  totalCost: number;
  byReason: WasteReportReasonRow[];
  byItem: WasteReportItemRow[];
}
