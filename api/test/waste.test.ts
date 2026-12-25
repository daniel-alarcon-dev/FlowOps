import bcrypt from "bcrypt";
import request from "supertest";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ingredients, inventory, inventoryLogs, menuItems, users } from "@shared/schema";
import { createApp } from "../app";
import { db, pool } from "../db";
import type { Express } from "express";

const PASSWORD = "test-password-1";
const SITE_A = "Bison Den";
const SITE_B = "Trailblazer Café";

let app: Express;

async function login(username: string) {
  const agent = request.agent(app);
  const response = await agent.post("/api/auth/login").send({
    usernameOrEmail: username,
    password: PASSWORD,
  });
  expect(response.status).toBe(200);
  return agent;
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "migrations" });
  await pool.query(`
    TRUNCATE TABLE
      daily_checks, notifications, task_completions, ingredients, sales, inventory_logs,
      chat_messages, checklist_items, weekly_tasks, timeline_events,
      menu_items, inventory, equipment, stored_images, users
    RESTART IDENTITY CASCADE
  `);
  const password = await bcrypt.hash(PASSWORD, 4);
  await db.insert(users).values([
    {
      name: "Waste Manager A",
      email: "waste-a@test.flowops",
      username: "waste-a",
      password,
      role: "manager",
      status: "active",
      establishment: SITE_A,
      isSystemAdmin: false,
    },
    {
      name: "Waste Manager B",
      email: "waste-b@test.flowops",
      username: "waste-b",
      password,
      role: "manager",
      status: "active",
      establishment: SITE_B,
      isSystemAdmin: false,
    },
  ]);
  app = await createApp();
});

afterAll(async () => {
  await pool.end();
});

describe("waste and calculated stock status", () => {
  it("recalculates stored statuses from quantity and minimum stock", async () => {
    await db.insert(inventory).values([
      { id: "recalc-out", name: "Empty", emoji: "📦", quantity: 0, minStock: 2, status: "OK", establishment: SITE_A, updatedBy: "Test" },
      { id: "recalc-low", name: "Short", emoji: "📦", quantity: 2, minStock: 2, status: "OK", establishment: SITE_A, updatedBy: "Test" },
      { id: "recalc-ok", name: "Full", emoji: "📦", quantity: 8, minStock: 2, status: "LOW", establishment: SITE_A, updatedBy: "Test" },
    ]);
    await pool.query(`
      UPDATE inventory
      SET status = CASE
        WHEN COALESCE(quantity, 0) <= 0 THEN 'OUT'
        WHEN COALESCE(quantity, 0) <= COALESCE(min_stock, 0) THEN 'LOW'
        ELSE 'OK'
      END
      WHERE id IN ('recalc-out', 'recalc-low', 'recalc-ok')
    `);
    const rows = await db.select({ id: inventory.id, status: inventory.status }).from(inventory);
    expect(rows).toEqual(expect.arrayContaining([
      { id: "recalc-out", status: "OUT" },
      { id: "recalc-low", status: "LOW" },
      { id: "recalc-ok", status: "OK" },
    ]));
  });

  it("records waste with an enumerated reason, stores the cost, and updates status", async () => {
    const manager = await login("waste-a");
    const created = await manager.post("/api/inventory").send({
      name: "Cream",
      emoji: "🥛",
      quantity: 10,
      unit: "L",
      costPerUnit: 2.5,
      minStock: 3,
    }).expect(201);
    expect(created.body.status).toBe("OK");

    await manager.patch(`/api/inventory/${created.body.id}`).send({ status: "LOW" }).expect(400);

    const wasted = await manager.post(`/api/inventory/${created.body.id}/waste`).send({
      quantity: 8,
      reason: "Expired",
    }).expect(201);
    expect(wasted.body.quantity).toBe(2);
    expect(wasted.body.status).toBe("LOW");

    const logs = await manager.get("/api/inventory-logs").expect(200);
    const wasteLog = logs.body.find((log: { itemName: string; reason: string }) => (
      log.itemName === "Cream" && log.reason === "Expired"
    ));
    expect(wasteLog).toMatchObject({ change: -8, cost: 20, reason: "Expired" });

    await manager.post(`/api/inventory/${created.body.id}/waste`).send({
      quantity: 1,
      reason: "Because",
    }).expect(400);
    await manager.post(`/api/inventory/${created.body.id}/waste`).send({
      quantity: 5,
      reason: "Damaged",
    }).expect(409);

    const otherSite = await login("waste-b");
    await otherSite.post(`/api/inventory/${created.body.id}/waste`).send({
      quantity: 1,
      reason: "Damaged",
    }).expect(404);
  });

  it("marks an item OUT after a sale empties the linked stock", async () => {
    const manager = await login("waste-a");
    const [stock] = await db.insert(inventory).values({
      name: "Buns",
      emoji: "🍞",
      quantity: 2,
      minStock: 1,
      unit: "units",
      status: "OK",
      establishment: SITE_A,
      updatedBy: "Waste Manager A",
    }).returning();
    const [dish] = await db.insert(menuItems).values({
      name: "Burger",
      category: "Mains",
      establishment: SITE_A,
    }).returning();
    await db.insert(ingredients).values({
      menuItemId: dish.id,
      inventoryItemId: stock.id,
      name: "Bun",
      quantity: 2,
      unit: "units",
    });

    await manager.post("/api/sales").send({ menuItemId: dish.id, quantitySold: 1 }).expect(201);
    const [updated] = await db.select().from(inventory).where(eq(inventory.id, stock.id));
    expect(updated?.quantity).toBe(0);
    expect(updated?.status).toBe("OUT");

    const saleLogs = await db.select().from(inventoryLogs).where(eq(inventoryLogs.inventoryItemId, stock.id));
    expect(saleLogs.some((log) => log.reason === "Sale" && log.change === -2)).toBe(true);
  });

  it("aggregates waste by reason and item, and hides another establishment", async () => {
    const manager = await login("waste-a");
    const created = await manager.post("/api/inventory").send({
      name: "Milk",
      emoji: "🥛",
      quantity: 10,
      unit: "L",
      costPerUnit: 2,
      minStock: 1,
    }).expect(201);

    await manager.post(`/api/inventory/${created.body.id}/waste`).send({
      quantity: 3,
      reason: "Spoiled",
    }).expect(201);
    await manager.post(`/api/inventory/${created.body.id}/waste`).send({
      quantity: 1,
      reason: "Spillage",
    }).expect(201);

    const report = await manager.get("/api/waste-report").expect(200);
    expect(report.body.totalQuantity).toBeGreaterThanOrEqual(4);
    expect(report.body.totalCost).toBeGreaterThanOrEqual(8);
    expect(report.body.byReason).toEqual(expect.arrayContaining([
      expect.objectContaining({ reason: "Spoiled", quantity: 3, cost: 6 }),
      expect.objectContaining({ reason: "Spillage", quantity: 1, cost: 2 }),
    ]));
    expect(report.body.byItem).toEqual(expect.arrayContaining([
      expect.objectContaining({ itemName: "Milk", quantity: 4, cost: 8 }),
    ]));

    const otherSite = await login("waste-b");
    const hidden = await otherSite.get("/api/waste-report").expect(200);
    expect(hidden.body.byItem.some((row: { itemName: string }) => row.itemName === "Milk")).toBe(false);

    await manager.get("/api/waste-report?from=not-a-date").expect(400);
  });
});
