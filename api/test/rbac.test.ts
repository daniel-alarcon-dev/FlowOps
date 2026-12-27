import type { Express } from "express";
import bcrypt from "bcrypt";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ESTABLISHMENTS, GLOBAL_ESTABLISHMENT } from "@shared/access";
import { menuItems, users } from "@shared/schema";
import { createApp } from "../app";
import { db, pool } from "../db";

const [SITE_A, SITE_B] = ESTABLISHMENTS;
const PASSWORD = "test-password-1";
const MENU_A = "rbac-menu-a";
const MENU_B = "rbac-menu-b";

const accounts = {
  employeeA: { role: "employee", establishment: SITE_A, isSystemAdmin: false },
  leadA: { role: "lead", establishment: SITE_A, isSystemAdmin: false },
  managerA: { role: "manager", establishment: SITE_A, isSystemAdmin: false },
  admin: { role: "admin", establishment: GLOBAL_ESTABLISHMENT, isSystemAdmin: false },
  systemAdmin: { role: "admin", establishment: SITE_B, isSystemAdmin: true },
  systemAdminLead: { role: "lead", establishment: SITE_A, isSystemAdmin: true },
} as const;

type AccountName = keyof typeof accounts;
type TestAgent = ReturnType<typeof request.agent>;

let app: Express;

async function login(username: AccountName): Promise<TestAgent> {
  const agent = request.agent(app);
  await agent.post("/api/auth/login").send({ usernameOrEmail: username, password: PASSWORD }).expect(200);
  return agent;
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "migrations" });
  await pool.query("TRUNCATE TABLE users CASCADE");

  const password = await bcrypt.hash(PASSWORD, 4);
  await db.insert(users).values(Object.entries(accounts).map(([username, account]) => ({
    id: username,
    username,
    name: username,
    email: `${username}@test.flowops`,
    password,
    status: "active",
    ...account,
  })));
  app = await createApp();
});

beforeEach(async () => {
  await pool.query("TRUNCATE TABLE menu_items, ingredients, timeline_events CASCADE");
  await db.insert(menuItems).values([
    { id: MENU_A, name: "Bread", category: "Sides", establishment: SITE_A },
    { id: MENU_B, name: "Cake", category: "Desserts", establishment: SITE_B },
  ]);
});

afterAll(async () => {
  await pool.end();
});

describe("requireRole and requireSystemAdmin", () => {
  it("returns 401 when there is no session", async () => {
    await request(app).post("/api/menu").send({ name: "Soup", category: "Lunch" }).expect(401);
    await request(app).get("/api/admin/db-status").expect(401);
    await request(app).post("/api/users/create").send({}).expect(401);
    await request(app).post("/api/admin/seed").expect(401);
  });

  it("rejects an employee with 403 on role-protected routes", async () => {
    const employee = await login("employeeA");
    await employee.post("/api/menu").send({ name: "Soup", category: "Lunch" }).expect(403);
    await employee.patch(`/api/menu/${MENU_A}`).send({ name: "Toast" }).expect(403);
    await employee.get("/api/admin/db-status").expect(403);
    await employee.post("/api/users/create").send({
      name: "New Hire",
      username: "new-hire",
      email: "new-hire@test.flowops",
      password: PASSWORD,
      role: "employee",
      establishment: SITE_A,
    }).expect(403);
    await employee.post("/api/admin/seed").expect(403);
  });

  it("lets a global admin manage the menu and still blocks system-admin endpoints", async () => {
    const admin = await login("admin");
    const created = await admin.post("/api/menu").send({
      name: "Admin soup",
      category: "Lunch",
      establishment: SITE_A,
    }).expect(201);
    expect(created.body).toMatchObject({ name: "Admin soup", establishment: SITE_A });
    await admin.patch(`/api/menu/${MENU_A}`).send({ name: "Sourdough" }).expect(200);
    await admin.get("/api/admin/db-status").expect(403);
    await admin.post("/api/users/create").send({
      name: "Blocked Hire",
      username: "blocked-hire",
      email: "blocked-hire@test.flowops",
      password: PASSWORD,
      role: "employee",
      establishment: SITE_A,
    }).expect(403);
    await admin.post("/api/admin/seed").expect(403);
  });

  it("lets a system administrator use menu management and system-admin endpoints", async () => {
    const systemAdmin = await login("systemAdmin");
    await systemAdmin.post("/api/menu").send({ name: "Sysadmin soup", category: "Lunch" }).expect(201);
    await systemAdmin.patch(`/api/menu/${MENU_B}`).send({ name: "Torte" }).expect(200);
    const status = await systemAdmin.get("/api/admin/db-status").expect(200);
    expect(status.body).toMatchObject({
      inventory: expect.any(Number),
      users: expect.any(Number),
      menu: expect.any(Number),
    });
  });

  it("lets requireRole pass a system administrator whose role is not listed", async () => {
    const systemAdminLead = await login("systemAdminLead");
    await systemAdminLead.post("/api/menu").send({ name: "Lead admin soup", category: "Lunch" }).expect(201);
    await systemAdminLead.get("/api/admin/db-status").expect(200);
  });

  it("hides another establishment's menu from an employee with 404 before the role check", async () => {
    const employee = await login("employeeA");
    const missing = await employee.patch("/api/menu/missing-menu").send({ name: "Nope" }).expect(404);
    await employee.patch(`/api/menu/${MENU_B}`).send({ name: "Nope" }).expect(404, missing.body);
  });

  it("rejects a lead on menu writes with 403", async () => {
    const lead = await login("leadA");
    await lead.post("/api/menu").send({ name: "Lead soup", category: "Lunch" }).expect(403);
    await lead.patch(`/api/menu/${MENU_A}`).send({ name: "Toast" }).expect(403);
  });
});
