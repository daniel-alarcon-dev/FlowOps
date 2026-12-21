import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcrypt";
import request from "supertest";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { GLOBAL_ESTABLISHMENT } from "@shared/access";
import { checklistItems, dailyChecks, timelineEvents, users, weeklyTasks } from "@shared/schema";
import { createApp } from "../app";
import { db, pool } from "../db";
import type { Express } from "express";

const PASSWORD = "test-password-1";
const BISON = "Bison Den";
const TRAIL = "Trailblazer Café";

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

function copyStatement(): string {
  const sql = fs.readFileSync(path.resolve("migrations/0004_f2_daily_checks.sql"), "utf8");
  const parts = sql.split("--> statement-breakpoint").map((part) => part.trim()).filter(Boolean);
  const insert = parts.find((part) => part.startsWith("INSERT INTO \"daily_checks\""));
  if (!insert) throw new Error("0004 is missing the daily check copy");
  return insert;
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
      id: "checks-manager",
      name: "Checks Manager",
      email: "checks-manager@test.flowops",
      username: "checks-manager",
      password,
      role: "manager",
      status: "active",
      establishment: BISON,
    },
    {
      id: "checks-other",
      name: "Other Manager",
      email: "checks-other@test.flowops",
      username: "checks-other",
      password,
      role: "manager",
      status: "active",
      establishment: TRAIL,
    },
    {
      id: "checks-admin",
      name: "Checks Admin",
      email: "checks-admin@test.flowops",
      username: "checks-admin",
      password,
      role: "admin",
      status: "active",
      establishment: GLOBAL_ESTABLISHMENT,
    },
  ]);
  app = await createApp();
});

afterAll(async () => {
  await pool.end();
});

describe("daily checks", () => {
  it("copies DATE and REF notes into daily_checks and keeps the source rows", async () => {
    const [template] = await db.insert(checklistItems).values({
      id: "legacy-template",
      text: "Turn on grill",
      listType: "opening",
      establishment: BISON,
    }).returning();
    await db.insert(weeklyTasks).values([
      {
        id: "legacy-check",
        text: "Turn on grill",
        assignedTo: "Checks Manager",
        establishment: BISON,
        completed: true,
        notes: "DATE:2026-02-06|CAT:Opening|REF:legacy-template",
      },
      {
        id: "schedule-task",
        text: "Health inspection",
        assignedTo: "Team",
        establishment: BISON,
        completed: false,
        notes: "DATE:2026-02-06|CAT:General",
      },
    ]);

    await pool.query(copyStatement());

    const copied = await db.select().from(dailyChecks).where(eq(dailyChecks.id, "legacy-check"));
    expect(copied).toEqual([
      expect.objectContaining({
        id: "legacy-check",
        checklistItemId: template.id,
        userId: "checks-manager",
        checkDate: "2026-02-06",
        establishment: BISON,
      }),
    ]);

    const source = await db.select({ id: weeklyTasks.id, notes: weeklyTasks.notes }).from(weeklyTasks);
    expect(source).toEqual(expect.arrayContaining([
      { id: "legacy-check", notes: "DATE:2026-02-06|CAT:Opening|REF:legacy-template" },
      { id: "schedule-task", notes: "DATE:2026-02-06|CAT:General" },
    ]));

    const manager = await login("checks-manager");
    const tasks = await manager.get("/api/tasks").expect(200);
    expect(tasks.body.map((task: { id: string }) => task.id)).toEqual(["schedule-task"]);
    const checks = await manager.get("/api/daily-checks?date=2026-02-06").expect(200);
    expect(checks.body).toEqual([
      expect.objectContaining({ id: "legacy-check", checklistItemId: "legacy-template" }),
    ]);
  });

  it("records a check without writing a timeline event", async () => {
    const manager = await login("checks-manager");
    const [template] = await db.insert(checklistItems).values({
      text: "Wipe tables",
      listType: "shift",
      establishment: BISON,
    }).returning();

    const created = await manager.post("/api/daily-checks").send({
      checklistItemId: template.id,
      date: "2026-12-19",
    }).expect(201);
    expect(created.body).toMatchObject({
      checklistItemId: template.id,
      checkDate: "2026-12-19",
      establishment: BISON,
      userId: "checks-manager",
    });

    const again = await manager.post("/api/daily-checks").send({
      checklistItemId: template.id,
      date: "2026-12-19",
    }).expect(200);
    expect(again.body.id).toBe(created.body.id);

    const timeline = await manager.get("/api/timeline").expect(200);
    expect(timeline.body).toEqual([]);
    const events = await db.select().from(timelineEvents);
    expect(events).toEqual([]);

    await manager.delete(`/api/daily-checks/${created.body.id}`).expect(200);
    const remaining = await manager.get("/api/daily-checks?date=2026-12-19").expect(200);
    expect(remaining.body).toEqual([]);
  });

  it("hides another site's checks and rejects a bad date", async () => {
    const owner = await login("checks-manager");
    const [template] = await db.insert(checklistItems).values({
      text: "Lock fridge",
      listType: "closing",
      establishment: BISON,
    }).returning();
    const created = await owner.post("/api/daily-checks").send({
      checklistItemId: template.id,
      date: "2026-12-18",
    }).expect(201);

    const other = await login("checks-other");
    await other.get("/api/daily-checks?date=2026-12-18").expect(200, []);
    await other.post("/api/daily-checks").send({
      checklistItemId: template.id,
      date: "2026-12-18",
    }).expect(404);
    await other.delete(`/api/daily-checks/${created.body.id}`).expect(404);

    await owner.get("/api/daily-checks?date=19-12-2026").expect(400);
    await owner.post("/api/daily-checks").send({
      checklistItemId: template.id,
      date: "2026-12-18",
      establishment: BISON,
    }).expect(400);
  });

  it("stores a Global admin check on the template site so the local manager can read and re-post it", async () => {
    const admin = await login("checks-admin");
    const manager = await login("checks-manager");
    const [template] = await db.insert(checklistItems).values({
      text: "Unlock fridge",
      listType: "opening",
      establishment: BISON,
    }).returning();

    const created = await admin.post("/api/daily-checks").send({
      checklistItemId: template.id,
      date: "2026-12-16",
    }).expect(201);
    expect(created.body).toMatchObject({
      checklistItemId: template.id,
      checkDate: "2026-12-16",
      establishment: BISON,
      userId: "checks-admin",
    });

    const visible = await manager.get("/api/daily-checks?date=2026-12-16").expect(200);
    expect(visible.body).toEqual([
      expect.objectContaining({ id: created.body.id, establishment: BISON }),
    ]);

    const again = await manager.post("/api/daily-checks").send({
      checklistItemId: template.id,
      date: "2026-12-16",
    }).expect(200);
    expect(again.body.id).toBe(created.body.id);
  });

  it("rejects 2026-02-31 on GET and POST with 400", async () => {
    const manager = await login("checks-manager");
    const [template] = await db.insert(checklistItems).values({
      text: "Sweep floors",
      listType: "closing",
      establishment: BISON,
    }).returning();

    await manager.get("/api/daily-checks?date=2026-02-31").expect(400);
    await manager.post("/api/daily-checks").send({
      checklistItemId: template.id,
      date: "2026-02-31",
    }).expect(400);
  });

  it("does not write a timeline event when an old client still posts a check as a task", async () => {
    const manager = await login("checks-manager");
    await manager.post("/api/tasks").send({
      text: "Turn on grill",
      assignedTo: "Checks Manager",
      notes: "DATE:2026-12-17|CAT:Opening|REF:legacy-template",
      completed: true,
    }).expect(201);

    const timeline = await manager.get("/api/timeline").expect(200);
    expect(timeline.body).toEqual([]);
    const tasks = await manager.get("/api/tasks").expect(200);
    expect(tasks.body.some((task: { notes: string | null }) => task.notes?.includes("REF:"))).toBe(false);
  });
});
