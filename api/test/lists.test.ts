import bcrypt from "bcrypt";
import request from "supertest";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sales, timelineEvents, users } from "@shared/schema";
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
      menu_items, inventory, equipment, users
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
        date: new Date(Date.UTC(2026, 0, 1, 12)),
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
