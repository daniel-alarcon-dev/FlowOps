import bcrypt from "bcrypt";
import request from "supertest";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { db, pool } from "../db";
import { users } from "@shared/schema";
import type { Express } from "express";

const PASSWORD = "test-password-1";
const BISON = "Bison Den";
const KNOWN_EVENT_ID = "known-utc-event";
const KNOWN_EVENT_AT = "2026-03-15T18:45:30.123Z";

let app: Express;

async function login() {
  const agent = request.agent(app);
  const response = await agent.post("/api/auth/login").send({
    usernameOrEmail: "types-editor",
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
  await db.insert(users).values({
    name: "Types Editor",
    email: "types-editor@test.flowops",
    username: "types-editor",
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

describe("timestamptz and numeric columns", () => {
  it("stores application timestamps with time zone and quantities as numeric", async () => {
    const columns = await pool.query(`
      SELECT table_name, column_name, data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          (table_name, column_name) IN (
            ('users', 'created_at'),
            ('inventory', 'last_updated'),
            ('inventory', 'quantity'),
            ('inventory', 'cost_per_unit'),
            ('ingredients', 'quantity'),
            ('inventory_logs', 'change'),
            ('inventory_logs', 'date'),
            ('sales', 'date'),
            ('timeline_events', 'timestamp'),
            ('chat_messages', 'timestamp'),
            ('daily_checks', 'completed_at'),
            ('session', 'expire')
          )
        )
      ORDER BY table_name, column_name
    `);

    const byKey = new Map(
      columns.rows.map((row: { table_name: string; column_name: string; data_type: string }) => [
        `${row.table_name}.${row.column_name}`,
        row.data_type,
      ]),
    );

    expect(byKey.get("users.created_at")).toBe("timestamp with time zone");
    expect(byKey.get("inventory.last_updated")).toBe("timestamp with time zone");
    expect(byKey.get("inventory_logs.date")).toBe("timestamp with time zone");
    expect(byKey.get("sales.date")).toBe("timestamp with time zone");
    expect(byKey.get("timeline_events.timestamp")).toBe("timestamp with time zone");
    expect(byKey.get("chat_messages.timestamp")).toBe("timestamp with time zone");
    expect(byKey.get("daily_checks.completed_at")).toBe("timestamp with time zone");
    expect(byKey.get("inventory.quantity")).toBe("numeric");
    expect(byKey.get("inventory.cost_per_unit")).toBe("numeric");
    expect(byKey.get("ingredients.quantity")).toBe("numeric");
    expect(byKey.get("inventory_logs.change")).toBe("numeric");
    expect(byKey.get("session.expire")).toBe("timestamp without time zone");
  });

  it("keeps a known UTC event time and decimal cost through the API", async () => {
    const editor = await login();
    await pool.query(
      `INSERT INTO timeline_events (id, text, establishment, author, author_role, type, timestamp)
       VALUES ($1, 'Known event', $2, 'Types Editor', 'manager', 'info', $3::timestamptz)`,
      [KNOWN_EVENT_ID, BISON, KNOWN_EVENT_AT],
    );

    const timeline = await editor.get("/api/timeline").expect(200);
    const known = timeline.body.find((event: { id: string }) => event.id === KNOWN_EVENT_ID);
    expect(known).toBeDefined();
    expect(new Date(known.timestamp).toISOString()).toBe(KNOWN_EVENT_AT);

    const created = await editor.post("/api/inventory").send({
      name: "Olive oil",
      emoji: "🫒",
      quantity: 1.25,
      unit: "L",
      costPerUnit: 10.5,
      status: "OK",
    }).expect(201);
    expect(created.body.quantity).toBe(1.25);
    expect(created.body.costPerUnit).toBe(10.5);

    const listed = await editor.get("/api/inventory").expect(200);
    const oil = listed.body.find((item: { id: string }) => item.id === created.body.id);
    expect(oil.quantity).toBe(1.25);
    expect(oil.costPerUnit).toBe(10.5);
  });
});
