import request from "supertest";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "../db";
import { createApp } from "../app";
import type { Express } from "express";

let app: Express;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "migrations" });
  app = await createApp();
});

afterAll(async () => {
  await pool.end();
});

describe("GET /api/health", () => {
  it("returns ok without a session cookie", async () => {
    const response = await request(app).get("/api/health").expect(200);
    expect(response.body).toEqual({ ok: true });
  });

  it("does not open the rest of the API", async () => {
    await request(app).get("/api/inventory").expect(401);
  });
});
