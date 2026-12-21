import bcrypt from "bcrypt";
import request from "supertest";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ingredients, inventory, menuItems, sales, timelineEvents, users } from "@shared/schema";
import { createApp } from "../app";
import { db, pool } from "../db";
import type { Express } from "express";

const PASSWORD = "test-password-1";
const BISON = "Bison Den";

let app: Express;

async function login() {
  const agent = request.agent(app);
  const response = await agent.post("/api/auth/login").send({
    usernameOrEmail: "lists-editor",
    password: PASSWORD,
  });
  expect(response.status).toBe(200);
  return agent;
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "migrations" });
  await pool.query(`
    TRUNCATE TABLE
      notifications, task_completions, ingredients, sales, inventory_logs,
      chat_messages, checklist_items, weekly_tasks, timeline_events,
      menu_items, inventory, equipment, stored_images, users
    RESTART IDENTITY CASCADE
  `);
  const password = await bcrypt.hash(PASSWORD, 4);
  await db.insert(users).values({
    name: "Lists Editor",
    email: "lists-editor@test.flowops",
    username: "lists-editor",
    password,
    role: "manager",
    status: "active",
    establishment: BISON,
    isSystemAdmin: false,
  });
  app = await createApp();
});

afterAll(async () => {
  await pool.end();
});

describe("list limits", () => {
  it("clips a limit above 100 and continues from the last row", async () => {
    const editor = await login();
    await db.insert(timelineEvents).values(Array.from({ length: 101 }, (_, index) => ({
      text: `Event ${index}`,
      establishment: BISON,
      author: "Lists Editor",
      authorRole: "manager",
      type: "info",
      timestamp: new Date(Date.UTC(2026, 0, 1, 0, index)),
    })));

    const first = await editor.get("/api/timeline?limit=250").expect(200);
    expect(first.body).toHaveLength(100);
    expect(first.body[0].text).toBe("Event 100");
    expect(first.body[99].text).toBe("Event 1");

    const rest = await editor.get(`/api/timeline?limit=250&before=${first.body[99].id}`).expect(200);
    expect(rest.body).toEqual([
      expect.objectContaining({ text: "Event 0" }),
    ]);

    await editor.get("/api/timeline?limit=0").expect(400);
    await editor.get("/api/timeline?before=missing-row").expect(400);
  });

  it("keeps rows that share a microsecond timestamp when the page splits the tie", async () => {
    const editor = await login();
    await db.delete(timelineEvents);
    await pool.query(`
      INSERT INTO timeline_events (id, text, establishment, author, author_role, type, timestamp)
      VALUES
        ('tie-1', 'Tie 1', $1, 'Lists Editor', 'manager', 'info', TIMESTAMPTZ '2026-06-01 12:00:00.123456+00'),
        ('tie-2', 'Tie 2', $1, 'Lists Editor', 'manager', 'info', TIMESTAMPTZ '2026-06-01 12:00:00.123456+00'),
        ('tie-3', 'Tie 3', $1, 'Lists Editor', 'manager', 'info', TIMESTAMPTZ '2026-06-01 12:00:00.123456+00'),
        ('tie-4', 'Tie 4', $1, 'Lists Editor', 'manager', 'info', TIMESTAMPTZ '2026-06-01 12:00:00.123456+00')
    `, [BISON]);

    const first = await editor.get("/api/timeline?limit=2").expect(200);
    expect(first.body.map((event: { text: string }) => event.text)).toEqual(["Tie 4", "Tie 3"]);

    const rest = await editor.get(`/api/timeline?limit=2&before=${first.body[1].id}`).expect(200);
    expect(rest.body.map((event: { text: string }) => event.text)).toEqual(["Tie 2", "Tie 1"]);
  });

  it("sums every sale in SQL, including rows past the 500-row list", async () => {
    const editor = await login();
    await db.insert(sales).values([
      ...Array.from({ length: 500 }, () => ({
        quantitySold: 1,
        establishment: BISON,
        date: new Date(Date.UTC(2026, 0, 2, 12)),
      })),
      {
        quantitySold: 7,
        establishment: BISON,
        // 06:30 UTC is still 1 Jan in Denver (MST), and already 2 Jan in UTC.
        date: new Date(Date.UTC(2026, 0, 2, 6, 30)),
      },
    ]);

    const { body } = await editor.get("/api/sales").expect(200);
    expect(body.sales).toHaveLength(500);
    expect(body.sales.every((sale: { date: string }) => sale.date.startsWith("2026-01-02"))).toBe(true);
    expect(body.daily).toEqual([
      { date: "2026-01-01", quantity: 7 },
      { date: "2026-01-02", quantity: 500 },
    ]);
    const total = body.daily.reduce((sum: number, row: { quantity: number }) => sum + row.quantity, 0);
    expect(total).toBe(507);
  });

  it("lets only one of two parallel sales take the last unit", async () => {
    const [stockItem] = await db.insert(inventory).values({
      name: "Last bun",
      emoji: "🍞",
      quantity: 1,
      unit: "units",
      updatedBy: "Lists Editor",
      establishment: BISON,
    }).returning();
    const [menu] = await db.insert(menuItems).values({
      name: "Burger",
      category: "Lunch",
      establishment: BISON,
    }).returning();
    await db.insert(ingredients).values({
      menuItemId: menu.id,
      inventoryItemId: stockItem.id,
      name: "Bun",
      quantity: 1,
      unit: "units",
    });

    const [sellerA, sellerB] = await Promise.all([login(), login()]);
    const [first, second] = await Promise.all([
      sellerA.post("/api/sales").send({ menuItemId: menu.id, quantitySold: 1 }),
      sellerB.post("/api/sales").send({ menuItemId: menu.id, quantitySold: 1 }),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    const rejected = first.status === 409 ? first : second;
    expect(rejected.body.message).toBe("Not enough Last bun");

    const [remaining] = await db.select({ quantity: inventory.quantity })
      .from(inventory)
      .where(eq(inventory.id, stockItem.id));
    expect(remaining?.quantity).toBe(0);
    const recorded = await db.select({ id: sales.id }).from(sales).where(eq(sales.menuItemId, menu.id));
    expect(recorded).toHaveLength(1);
  });

  it("records one timeline event when inventory, equipment, or a menu item is removed", async () => {
    const editor = await login();
    const item = await editor.post("/api/inventory").send({
      name: "Oil", emoji: "🛢️", quantity: 1, unit: "L", status: "OK",
    }).expect(201);
    const machine = await editor.post("/api/equipment").send({ name: "Oven", status: "Working" }).expect(201);
    const dish = await editor.post("/api/menu").send({ name: "Soup", category: "Lunch" }).expect(201);

    await editor.delete(`/api/inventory/${item.body.id}`).expect(200);
    await editor.delete(`/api/equipment/${machine.body.id}`).expect(200);
    await editor.delete(`/api/menu/${dish.body.id}`).expect(200);

    const { body } = await editor.get("/api/timeline").expect(200);
    expect(body).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: "Removed item: Oil", establishment: BISON }),
      expect.objectContaining({ text: "Removed equipment: Oven", establishment: BISON }),
      expect.objectContaining({ text: "Removed menu item: Soup", establishment: BISON }),
    ]));
  });
});
