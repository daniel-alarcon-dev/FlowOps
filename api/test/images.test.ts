import bcrypt from "bcrypt";
import request from "supertest";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { storedImages, taskCompletions, timelineEvents, users, weeklyTasks } from "@shared/schema";
import { createApp } from "../app";
import { db, pool } from "../db";
import type { Express } from "express";

const PASSWORD = "test-password-1";
const SITE_A = "Bison Den";
const SITE_B = "Trailblazer Café";
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR4kAAAAASUVORK5CYII=";
const photo = `data:image/png;base64,${png}`;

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
      name: "Image Manager A",
      email: "images-a@test.flowops",
      username: "images-a",
      password,
      role: "manager",
      status: "active",
      establishment: SITE_A,
      isSystemAdmin: false,
    },
    {
      name: "Image Manager B",
      email: "images-b@test.flowops",
      username: "images-b",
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

describe("stored images", () => {
  it("copies legacy base64 photos into stored_images and leaves a short URL", async () => {
    const [task] = await db.insert(weeklyTasks).values({
      id: "legacy-task",
      text: "Legacy photo task",
      assignedTo: "Team",
      establishment: SITE_A,
    }).returning();
    await db.insert(taskCompletions).values({
      id: "legacy-completion",
      taskId: task.id,
      completedBy: "Image Manager A",
      photo,
    });
    await db.insert(timelineEvents).values({
      id: "legacy-event",
      text: "Legacy photo event",
      establishment: SITE_A,
      author: "Image Manager A",
      authorRole: "manager",
      type: "success",
      photo,
    });

    await pool.query(`
      INSERT INTO stored_images (id, mime_type, bytes, establishment, created_at)
      SELECT
        'tc-' || tc.id,
        substring(tc.photo from '^data:(image/[A-Za-z0-9.+-]+);base64,'),
        decode(regexp_replace(split_part(tc.photo, ',', 2), '\\s', '', 'g'), 'base64'),
        wt.establishment,
        tc.completed_at
      FROM task_completions tc
      INNER JOIN weekly_tasks wt ON wt.id = tc.task_id
      WHERE tc.photo LIKE 'data:image/%;base64,%'
    `);
    await pool.query(`
      UPDATE task_completions tc
      SET photo = '/api/images/' || si.id
      FROM stored_images si
      WHERE si.id = 'tc-' || tc.id
    `);
    await pool.query(`
      INSERT INTO stored_images (id, mime_type, bytes, establishment, created_at)
      SELECT
        'tl-' || te.id,
        substring(te.photo from '^data:(image/[A-Za-z0-9.+-]+);base64,'),
        decode(regexp_replace(split_part(te.photo, ',', 2), '\\s', '', 'g'), 'base64'),
        te.establishment,
        te.timestamp
      FROM timeline_events te
      WHERE te.photo LIKE 'data:image/%;base64,%'
    `);
    await pool.query(`
      UPDATE timeline_events te
      SET photo = '/api/images/' || si.id
      FROM stored_images si
      WHERE si.id = 'tl-' || te.id
    `);

    const [completion] = await db.select().from(taskCompletions).where(eq(taskCompletions.id, "legacy-completion"));
    const [event] = await db.select().from(timelineEvents).where(eq(timelineEvents.id, "legacy-event"));
    expect(completion?.photo).toBe("/api/images/tc-legacy-completion");
    expect(event?.photo).toBe("/api/images/tl-legacy-event");

    const copied = await db.select({ id: storedImages.id, mimeType: storedImages.mimeType })
      .from(storedImages)
      .where(eq(storedImages.establishment, SITE_A));
    expect(copied).toEqual(expect.arrayContaining([
      { id: "tc-legacy-completion", mimeType: "image/png" },
      { id: "tl-legacy-event", mimeType: "image/png" },
    ]));
  });

  it("stores task photos outside listings and serves them with cache headers", async () => {
    const manager = await login("images-a");
    const created = await manager.post("/api/tasks").send({
      text: "Photo proof",
      assignedTo: "Team",
    }).expect(201);

    const completed = await manager.post(`/api/tasks/${created.body.id}/complete`).send({ photo }).expect(201);
    expect(completed.body.photo).toMatch(/^\/api\/images\//);
    expect(completed.body.photo).not.toContain("data:image");

    const history = await manager.get(`/api/tasks/${created.body.id}/completions`).expect(200);
    expect(history.body[0].photo).toBe(completed.body.photo);
    expect(JSON.stringify(history.body)).not.toContain("data:image");

    const tasks = await manager.get("/api/tasks").expect(200);
    const listed = tasks.body.find((task: { id: string }) => task.id === created.body.id);
    expect(listed.history[0].photo).toBe(completed.body.photo);
    expect(JSON.stringify(listed.history)).not.toContain("data:image");

    const timeline = await manager.get("/api/timeline").expect(200);
    const event = timeline.body.find((row: { text: string }) => row.text.includes("Photo proof"));
    expect(event.photo).toBe(completed.body.photo);
    expect(JSON.stringify(timeline.body)).not.toContain("data:image");

    const image = await manager.get(completed.body.photo).expect(200);
    expect(image.headers["content-type"]).toMatch(/image\/png/);
    expect(image.headers["cache-control"]).toBe("private, max-age=86400");
    expect(image.headers.etag).toMatch(/^"[0-9a-f]{64}"$/);
    expect(Buffer.from(image.body).subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);

    const cached = await manager.get(completed.body.photo).set("If-None-Match", image.headers.etag).expect(304);
    expect(cached.text === "" || cached.body?.length === 0 || Buffer.from(cached.body ?? []).length === 0).toBe(true);

    const otherSite = await login("images-b");
    await otherSite.get(completed.body.photo).expect(404);
    await request(app).get(completed.body.photo).expect(401);
  });

  it("stores avatars in the database so they survive a process restart", async () => {
    const manager = await login("images-a");
    const uploaded = await manager.post("/api/user/avatar")
      .attach("avatar", Buffer.from(png, "base64"), "avatar.png")
      .expect(200);
    expect(uploaded.body.avatarUrl).toMatch(/^\/api\/images\//);

    const me = await manager.get("/api/auth/me").expect(200);
    expect(me.body.avatarUrl).toBe(uploaded.body.avatarUrl);

    const image = await manager.get(uploaded.body.avatarUrl).expect(200);
    expect(image.headers["content-type"]).toMatch(/image\/png/);
    expect(Buffer.from(image.body).length).toBeGreaterThan(0);

    const restarted = await createApp();
    const again = request.agent(restarted);
    await again.post("/api/auth/login").send({ usernameOrEmail: "images-a", password: PASSWORD }).expect(200);
    const persisted = await again.get(uploaded.body.avatarUrl).expect(200);
    expect(Buffer.from(persisted.body).equals(Buffer.from(image.body))).toBe(true);
  });

  it("rejects JSON bodies above the reduced 3 MB limit", async () => {
    const manager = await login("images-a");
    const oversized = { text: "x".repeat(3_200_000) };
    const response = await manager.post("/api/chat").send(oversized);
    expect(response.status).toBe(413);
  });
});
