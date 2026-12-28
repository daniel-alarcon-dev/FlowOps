import type { Express } from "express";
import bcrypt from "bcrypt";
import { asc } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ESTABLISHMENTS, GLOBAL_ESTABLISHMENT } from "@shared/access";
import {
  chatMessages,
  checklistItems,
  dailyChecks,
  equipment,
  ingredients,
  inventory,
  inventoryLogs,
  menuItems,
  notifications,
  storedImages,
  taskCompletions,
  timelineEvents,
  users,
  weeklyTasks,
} from "@shared/schema";
import { createApp } from "../app";
import { db, pool } from "../db";

const [SITE_A, SITE_B] = ESTABLISHMENTS;
const PASSWORD = "test-password-1";
const accounts = {
  employeeA: { role: "employee", establishment: SITE_A },
  employeeB: { role: "employee", establishment: SITE_B },
  leadA: { role: "lead", establishment: SITE_A },
  managerA: { role: "manager", establishment: SITE_A },
  managerB: { role: "manager", establishment: SITE_B },
  admin: { role: "admin", establishment: GLOBAL_ESTABLISHMENT },
  systemAdmin: { role: "admin", establishment: SITE_B, isSystemAdmin: true },
};

const ids = {
  checklist: "checklist-a",
  dailyCheck: "daily-check-a",
  equipment: "equipment-a",
  task: "task-a",
  completion: "completion-a",
  menu: "menu-a",
  otherMenu: "menu-b",
  ingredient: "ingredient-a",
  inventory: "inventory-a",
  otherInventory: "inventory-b",
  notification: "notification-a",
};

const recipe = { name: "Flour", quantity: 2, unit: "grams" };
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR4kAAAAASUVORK5CYII=";
const photo = `data:image/png;base64,${png}`;
const storedPhoto = "/api/images/image-a";
const newUser = { name: "New Employee", username: "new-employee", email: "new-employee@test.flowops", password: PASSWORD };

type TestAgent = ReturnType<typeof request.agent>;

interface ResourceRoute {
  method: "get" | "post" | "patch" | "delete";
  path: string;
  id: string;
  body?: Record<string, unknown>;
}

const menuRoutes: ResourceRoute[] = [
  { method: "patch", path: "/api/menu/:id", id: ids.menu, body: { name: "Updated dish" } },
  { method: "delete", path: "/api/menu/:id", id: ids.menu },
  { method: "post", path: "/api/menu/:id/ingredients", id: ids.menu, body: recipe },
  { method: "patch", path: "/api/ingredients/:id", id: ids.ingredient, body: { quantity: 3 } },
  { method: "delete", path: "/api/ingredients/:id", id: ids.ingredient },
];

const resourceRoutes: ResourceRoute[] = [
  { method: "patch", path: "/api/equipment/:id", id: ids.equipment, body: { status: "Broken" } },
  { method: "delete", path: "/api/equipment/:id", id: ids.equipment },
  { method: "patch", path: "/api/checklists/:id", id: ids.checklist, body: { completed: true } },
  { method: "delete", path: "/api/checklists/:id", id: ids.checklist },
  { method: "delete", path: "/api/daily-checks/:id", id: ids.dailyCheck },
  { method: "patch", path: "/api/tasks/:id", id: ids.task, body: { completed: true } },
  { method: "delete", path: "/api/tasks/:id", id: ids.task },
  { method: "get", path: "/api/tasks/:id/completions", id: ids.task },
  ...menuRoutes,
  { method: "post", path: "/api/notifications/:id/read", id: ids.notification },
];

let app: Express;

async function login(username: string): Promise<TestAgent> {
  const agent = request.agent(app);
  await agent.post("/api/auth/login").send({ usernameOrEmail: username, password: PASSWORD }).expect(200);
  return agent;
}

function callRoute(agent: TestAgent, route: ResourceRoute, id = route.id) {
  const test = agent[route.method](route.path.replace(":id", id));
  return route.body ? test.send(route.body) : test;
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
  await pool.query(`
    TRUNCATE TABLE equipment, checklist_items, weekly_tasks, menu_items, inventory,
      timeline_events, notifications, stored_images, task_completions CASCADE
  `);
  await db.insert(equipment).values({ id: ids.equipment, name: "Fryer", establishment: SITE_A });
  await db.insert(checklistItems).values({
    id: ids.checklist, text: "Open kitchen", listType: "opening", establishment: SITE_A,
  });
  await db.insert(dailyChecks).values({
    id: ids.dailyCheck,
    checklistItemId: ids.checklist,
    userId: "employeeA",
    checkDate: "2026-12-19",
    establishment: SITE_A,
  });
  await db.insert(weeklyTasks).values({
    id: ids.task, text: "Clean freezer", assignedTo: "Team", establishment: SITE_A,
  });
  await db.insert(storedImages).values({
    id: "image-a",
    mimeType: "image/png",
    bytes: Buffer.from(png, "base64"),
    establishment: SITE_A,
  });
  await db.insert(taskCompletions).values({
    id: ids.completion, taskId: ids.task, completedBy: "employeeA", photo: storedPhoto,
  });
  await db.insert(menuItems).values([
    { id: ids.menu, name: "Bread", category: "Sides", establishment: SITE_A },
    { id: ids.otherMenu, name: "Cake", category: "Desserts", establishment: SITE_B },
  ]);
  await db.insert(inventory).values([
    {
      id: ids.inventory, name: "Flour", emoji: "🌾", quantity: 10,
      unit: "grams", updatedBy: "Test", establishment: SITE_A,
    },
    {
      id: ids.otherInventory, name: "Flour", emoji: "🌾", quantity: 10,
      unit: "grams", updatedBy: "Test", establishment: SITE_B,
    },
  ]);
  await db.insert(ingredients).values({
    ...recipe, id: ids.ingredient, menuItemId: ids.menu, inventoryItemId: ids.inventory,
  });
  await db.insert(notifications).values({
    id: ids.notification, recipientId: "employeeA", type: "system", title: "Reminder", message: "Local message",
  });
});

afterAll(async () => {
  await pool.end();
});

describe("establishment-scoped resource routes", () => {
  it.each(resourceRoutes)("$method $path hides Site A resources from Site B employees and managers", async (route) => {
    for (const account of ["employeeB", "managerB"] as const) {
      const agent = await login(account);
      const missing = await callRoute(agent, route, "missing-resource").expect(404);
      await callRoute(agent, route).expect(404, missing.body);
    }
  });

  it.each(menuRoutes)("$method $path still requires a manager at the same establishment", async (route) => {
    const employee = await login("employeeA");
    await callRoute(employee, route).expect(403);
  });

  it("lets employees update equipment and checklists while leads delete them", async () => {
    const employee = await login("employeeA");
    const lead = await login("leadA");
    const equipmentPath = `/api/equipment/${ids.equipment}`;
    await employee.patch(equipmentPath).send({ status: "Attention", lastIssue: "Noisy fan" }).expect(200);
    await employee.delete(equipmentPath).expect(403);
    await lead.delete(equipmentPath).expect(200);
    await lead.delete(equipmentPath).expect(404);

    const checklistPath = `/api/checklists/${ids.checklist}`;
    const { body } = await employee.patch(checklistPath).send({ completed: true }).expect(200);
    expect(body).toMatchObject({ completed: true, completedBy: "employeeA", establishment: SITE_A });
    await employee.delete(checklistPath).expect(403);
    await lead.delete(checklistPath).expect(200);
    await lead.delete(checklistPath).expect(404);
  });

  it("lets employees complete tasks and read their history while leads delete them", async () => {
    const employee = await login("employeeA");
    const lead = await login("leadA");
    const taskPath = `/api/tasks/${ids.task}`;
    await employee.patch(taskPath).send({ completed: true }).expect(200);
    const historyPath = `${taskPath}/completions`;
    const { body } = await employee.get(historyPath).expect(200);
    expect(body).toMatchObject([{ id: ids.completion, taskId: ids.task, photo: storedPhoto }]);
    await employee.delete(taskPath).expect(403);
    await lead.delete(taskPath).expect(200);
    await employee.get(historyPath).expect(404);
  });

  it("requires operations permission to create or edit inventory, equipment, checklists and tasks", async () => {
    const employee = await login("employeeA");
    const denied = { message: "You cannot edit operations" };
    const itemPath = `/api/inventory/${ids.inventory}`;

    await employee.post("/api/inventory")
      .send({ name: "Rice", emoji: "🍚", quantity: 1, unit: "kg" }).expect(403, denied);
    await employee.patch(itemPath).send({ quantity: 99 }).expect(403, denied);
    await employee.post("/api/equipment").send({ name: "Oven", status: "Working" }).expect(403, denied);
    await employee.post("/api/checklists").send({ text: "Mop floor", listType: "closing" }).expect(403, denied);
    await employee.post("/api/tasks").send({ text: "Order flour", assignedTo: "Team" }).expect(403, denied);
    await employee.patch(`/api/equipment/${ids.equipment}`)
      .send({ status: "Broken", name: "Renamed" }).expect(403, denied);
    await employee.patch(`/api/checklists/${ids.checklist}`).send({ text: "Renamed" }).expect(403, denied);
    await employee.patch(`/api/tasks/${ids.task}`).send({ completed: true, text: "Renamed" }).expect(403, denied);

    const equipmentList = await employee.get("/api/equipment").expect(200);
    expect(equipmentList.body).toMatchObject([{ id: ids.equipment, name: "Fryer", status: "Working" }]);
    const checklists = await employee.get("/api/checklists").expect(200);
    expect(checklists.body).toMatchObject([{ id: ids.checklist, text: "Open kitchen" }]);
    const tasks = await employee.get("/api/tasks").expect(200);
    expect(tasks.body).toMatchObject([{ id: ids.task, text: "Clean freezer", completed: false }]);
    const stock = await employee.get("/api/inventory").expect(200);
    expect(stock.body).toMatchObject([{ id: ids.inventory, quantity: 10 }]);
  });

  it("lets only managers and global accounts delete inventory", async () => {
    const itemPath = `/api/inventory/${ids.inventory}`;
    const denied = { message: "You cannot delete inventory" };
    for (const account of ["employeeA", "leadA"] as const) {
      const agent = await login(account);
      await agent.delete(itemPath).expect(403, denied);
    }
    const manager = await login("managerA");
    await manager.delete(itemPath).expect(200);
  });

  it("does not allow PATCH to change a checklist or task's establishment", async () => {
    const manager = await login("managerA");
    const updates = { text: "Updated", establishment: SITE_B };
    await manager.patch(`/api/checklists/${ids.checklist}`).send(updates).expect(400);
    await manager.patch(`/api/tasks/${ids.task}`).send(updates).expect(400);
    const checklists = await manager.get("/api/checklists").expect(200);
    expect(checklists.body).toMatchObject([{ id: ids.checklist, establishment: SITE_A, text: "Open kitchen" }]);
    const tasks = await manager.get("/api/tasks").expect(200);
    expect(tasks.body).toMatchObject([{ id: ids.task, establishment: SITE_A, text: "Clean freezer" }]);
  });

  it("allows a manager to edit their own menu and manage its ingredients", async () => {
    const manager = await login("managerA");
    const menuPath = `/api/menu/${ids.menu}`;
    await manager.patch(menuPath).send({ name: "Sourdough" }).expect(200);
    const created = await manager.post(`${menuPath}/ingredients`).send({
      name: "Salt", quantity: 1, unit: "grams",
    }).expect(201);
    expect(created.body).toMatchObject({ menuItemId: ids.menu, name: "Salt" });

    const ingredientPath = `/api/ingredients/${ids.ingredient}`;
    const changed = await manager.patch(ingredientPath).send({ quantity: 3, inventoryItemId: null }).expect(200);
    expect(changed.body).toMatchObject({ quantity: 3, inventoryItemId: null, menuItemId: ids.menu });
    await manager.delete(ingredientPath).expect(200);
    await manager.delete(ingredientPath).expect(404);
    await manager.delete(menuPath).expect(200);
    await manager.delete(menuPath).expect(404);
  });

  it("keeps ingredient ownership and stock references within the menu's establishment", async () => {
    const manager = await login("managerA");
    const admin = await login("systemAdmin");
    const ingredientPath = `/api/ingredients/${ids.ingredient}`;
    const createPath = `/api/menu/${ids.menu}/ingredients`;

    await manager.patch(ingredientPath).send({ menuItemId: ids.otherMenu }).expect(400);
    for (const actor of [manager, admin]) {
      await actor.post(createPath).send({ ...recipe, inventoryItemId: ids.otherInventory }).expect(404);
      await actor.patch(ingredientPath).send({ inventoryItemId: ids.otherInventory }).expect(404);
    }
    await admin.post(createPath).send({ ...recipe, inventoryItemId: ids.inventory }).expect(201);
  });

  it("uses the equipment's establishment and the validated fields in status events", async () => {
    const admin = await login("systemAdmin");
    await admin.patch(`/api/equipment/${ids.equipment}`).send({
      status: "Broken", lastIssue: "  Overheating  ",
    }).expect(200);

    const employeeA = await login("employeeA");
    const employeeB = await login("employeeB");
    await employeeB.get("/api/timeline").expect(200, []);
    const { body } = await employeeA.get("/api/timeline").expect(200);
    expect(body).toMatchObject([{
      establishment: SITE_A, type: "alert", text: "Fryer reported BROKEN", comment: "Overheating",
    }]);
  });

  it("publishes checklist and task completion events at the resource's site", async () => {
    const admin = await login("systemAdmin");
    await admin.patch(`/api/checklists/${ids.checklist}`).send({ completed: true }).expect(200);
    await admin.post(`/api/tasks/${ids.task}/complete`).send({ photo }).expect(201);

    const employeeA = await login("employeeA");
    const employeeB = await login("employeeB");
    await employeeB.get("/api/timeline").expect(200, []);
    const { body } = await employeeA.get("/api/timeline").expect(200);
    expect(body).toHaveLength(2);
    expect(body).toEqual(expect.arrayContaining([
      expect.objectContaining({ establishment: SITE_A, text: "opening Checklist: Open kitchen completed" }),
      expect.objectContaining({
        establishment: SITE_A,
        text: "Weekly task completed: Clean freezer by systemAdmin",
        photo: expect.stringMatching(/^\/api\/images\//),
      }),
    ]));
  });
});

it("allows only a notification's recipient to mark it as read", async () => {
  const path = `/api/notifications/${ids.notification}/read`;
  for (const account of ["managerA", "admin", "systemAdmin"] as const) {
    const agent = await login(account);
    await agent.post(path).expect(404, { message: "Notification not found" });
  }
  const recipient = await login("employeeA");
  await recipient.get("/api/notifications/count").expect(200, { count: 1 });
  for (let attempt = 0; attempt < 2; attempt++) {
    const { body } = await recipient.post(path).expect(200);
    expect(body).toMatchObject({ id: ids.notification, isRead: true });
  }
  await recipient.get("/api/notifications/count").expect(200, { count: 0 });
});

it("gives admins inventory logs from both sites and limits other accounts to their site", async () => {
  await db.insert(inventoryLogs).values([
    { itemName: "Site A stock", change: 1, reason: "Test", user: "Test", establishment: SITE_A },
    { itemName: "Site B stock", change: 2, reason: "Test", user: "Test", establishment: SITE_B },
  ]);
  const employee = await login("employeeA");
  const manager = await login("managerB");
  const localA = await employee.get("/api/inventory-logs").expect(200);
  const localB = await manager.get("/api/inventory-logs").expect(200);
  expect(localA.body).toMatchObject([{ establishment: SITE_A }]);
  expect(localB.body).toMatchObject([{ establishment: SITE_B }]);

  for (const account of ["admin", "systemAdmin"] as const) {
    const admin = await login(account);
    const { body } = await admin.get("/api/inventory-logs").expect(200);
    expect(body).toHaveLength(2);
    expect(body).toEqual(expect.arrayContaining([
      expect.objectContaining({ establishment: SITE_A }),
      expect.objectContaining({ establishment: SITE_B }),
    ]));
  }
});

it("writes the new-item log on the server and rejects a client-written log", async () => {
  const manager = await login("managerA");
  await manager.post("/api/inventory-logs").send({
    itemName: "Flour", change: 1, reason: "Test", inventoryItemId: ids.otherInventory,
  }).expect(404);
  await manager.post("/api/timeline").send({ text: "Delivery arrived", type: "info" }).expect(404);

  const created = await manager.post("/api/inventory").send({
    name: "Rice", emoji: "🍚", quantity: 4, unit: "kg",
  }).expect(201);
  const { body } = await manager.get("/api/inventory-logs").expect(200);
  expect(body).toEqual([
    expect.objectContaining({
      itemName: "Rice",
      change: 4,
      reason: "New Item",
      user: "managerA",
      establishment: SITE_A,
      inventoryItemId: created.body.id,
    }),
  ]);
});

it("does not deduct stock at another site when a legacy recipe has a mismatched reference", async () => {
  const [legacyIngredient] = await db.insert(ingredients).values({
    ...recipe, menuItemId: ids.menu, inventoryItemId: ids.otherInventory,
  }).returning({ id: ingredients.id });
  const employee = await login("employeeA");
  await employee.post("/api/sales").send({ menuItemId: ids.menu, quantitySold: 1 }).expect(400);

  const stock = () => db.select({ id: inventory.id, quantity: inventory.quantity })
    .from(inventory).orderBy(asc(inventory.id));
  expect(await stock()).toEqual([
    { id: ids.inventory, quantity: 10 },
    { id: ids.otherInventory, quantity: 10 },
  ]);
  const { body } = await employee.get("/api/sales").expect(200);
  expect(body.sales).toEqual([]);

  const manager = await login("managerA");
  await manager.patch(`/api/ingredients/${legacyIngredient.id}`).send({ inventoryItemId: null }).expect(200);
  await employee.post("/api/sales").send({ menuItemId: ids.menu, quantitySold: 1 }).expect(201);
  expect(await stock()).toEqual([
    { id: ids.inventory, quantity: 8 },
    { id: ids.otherInventory, quantity: 10 },
  ]);
});

describe("strict write requests", () => {
  const siteWrites = [
    { path: "/api/inventory", body: { name: "Stock", emoji: "📦", quantity: 0, unit: "kg" } },
    { path: "/api/equipment", body: { name: "Oven", status: "Working" } },
    { path: "/api/checklists", body: { text: "Open kitchen", listType: "opening" } },
    { path: "/api/tasks", body: { text: "Clean freezer", assignedTo: "Team", completed: true } },
    { path: "/api/chat", body: { text: "Delivery arrived" } },
    { path: "/api/menu", body: { name: "Sandwich", category: "Lunch" } },
  ];

  it.each(siteWrites)("$path rejects extra fields and non-admin establishment overrides", async ({ path, body }) => {
    const manager = await login("managerA");
    const admin = await login("systemAdmin");
    await manager.post(path).send({ ...body, unexpected: true }).expect(400);
    await manager.post(path).send({ ...body, establishment: SITE_A }).expect(400);
    await manager.post(path).send({ ...body, establishment: SITE_B }).expect(400);
    await admin.post(path).send({ ...body, establishment: "Unknown establishment" }).expect(400);
    const local = await manager.post(path).send(body).expect(201);
    expect(local.body.establishment).toBe(SITE_A);
    const global = await admin.post(path).send({ ...body, establishment: GLOBAL_ESTABLISHMENT }).expect(201);
    expect(global.body.establishment).toBe(GLOBAL_ESTABLISHMENT);
  });

  it.each([
    { path: `/api/inventory/${ids.inventory}`, invalid: { unit: "unknown" }, extra: { updatedBy: "Someone else" } },
    { path: `/api/equipment/${ids.equipment}`, invalid: { notes: "x".repeat(501) }, extra: { establishment: SITE_B } },
    { path: `/api/checklists/${ids.checklist}`, invalid: { listType: "middle" }, extra: { completedBy: "Someone else" } },
    { path: `/api/tasks/${ids.task}`, invalid: { assignedTo: " " }, extra: { completedAt: "2026-12-01T10:00:00Z" } },
    { path: `/api/menu/${ids.menu}`, invalid: { name: 7 }, extra: { establishment: SITE_B } },
    { path: `/api/ingredients/${ids.ingredient}`, invalid: { quantity: -1 }, extra: { menuItemId: ids.otherMenu } },
    { path: "/api/users/employeeA", invalid: { email: "not-an-email" }, extra: { status: "removed" } },
  ])("PATCH $path rejects empty, invalid and extra fields", async ({ path, invalid, extra }) => {
    const manager = await login("managerA");
    await manager.patch(path).send({}).expect(400);
    await manager.patch(path).send(invalid).expect(400);
    await manager.patch(path).send(extra).expect(400);
  });

  it("enforces bounds and enums on creates without requiring nonzero stock", async () => {
    const manager = await login("managerA");
    const stock = { name: "Flour", emoji: "🌾", unit: "kg", quantity: 0 };
    for (const invalid of [{ quantity: -1 }, { quantity: 1_000_001 }, { status: "OK" }, { minStock: -1 }, { name: "x".repeat(121) }]) {
      await manager.post("/api/inventory").send({ ...stock, ...invalid }).expect(400);
    }
    await manager.post("/api/equipment").send({ name: "Oven", status: "OPERATIONAL" }).expect(400);
    await manager.post("/api/checklists").send({ text: "Open", listType: "Weekly" }).expect(400);
    await manager.post("/api/tasks").send({ text: "Task", assignedTo: "Team", completed: "false" }).expect(400);
    await manager.post("/api/chat").send({ text: "x".repeat(2001) }).expect(400);
    await manager.post(`/api/menu/${ids.menu}/ingredients`).send({ ...recipe, quantity: 0 }).expect(400);
    await manager.post(`/api/menu/${ids.menu}/ingredients`).send({ ...recipe, inventoryItemId: "", establishment: SITE_A }).expect(400);

    const admin = await login("admin");
    const { body } = await admin.post("/api/inventory").send({ ...stock, establishment: SITE_B }).expect(201);
    await admin.patch(`/api/inventory/${body.id}`).send({ name: "Whole wheat", unit: "kg" }).expect(200);
    await manager.patch(`/api/ingredients/${ids.ingredient}`).send({ quantity: 0.25, unit: "kg" }).expect(200);
  });

  it("requires a bounded image data URL for task completions", async () => {
    const manager = await login("managerA");
    const path = `/api/tasks/${ids.task}/complete`;
    for (const invalid of [
      {},
      { photo, completedBy: "Someone else" },
      { photo: "https://example.test/photo.png" },
      { photo: "data:image/svg+xml;base64,AAAA" },
      { photo: "data:image/png;base64,broken!" },
      { photo: `data:image/png;base64,${"A".repeat(2_000_000)}` },
    ]) {
      await manager.post(path).send(invalid).expect(400);
    }
    const { body } = await manager.get(`/api/tasks/${ids.task}/completions`).expect(200);
    expect(body).toHaveLength(1);
  });

  it("validates both single and batch sales", async () => {
    const employee = await login("employeeA");
    const line = { menuItemId: ids.menu, quantitySold: 1 };
    for (const invalid of [
      { ...line, establishment: SITE_A },
      { ...line, quantitySold: 0 },
      { lines: [] },
      { lines: [{ ...line, date: "2026-12-01" }] },
      { lines: [line], extra: true },
      { lines: Array.from({ length: 101 }, () => line) },
    ]) {
      await employee.post("/api/sales").send(invalid).expect(400);
    }
    const { body } = await employee.post("/api/sales").send({ lines: [line, line] }).expect(201);
    expect(body.sales).toHaveLength(2);
  });

  it("rejects data on bodyless routes and avatar uploads with extra fields", async () => {
    const employee = await login("employeeA");
    const admin = await login("systemAdmin");
    await employee.post(`/api/notifications/${ids.notification}/read`).send({ isRead: false }).expect(400);
    await employee.post("/api/notifications/read-all").send({ recipientId: "employeeB" }).expect(400);
    await admin.post("/api/admin/seed").send({ extra: true }).expect(400);
    await employee.post("/api/auth/logout").send({ extra: true }).expect(400);
    await employee.post("/api/auth/logout").type("text").send("unexpected").expect(400);
    await employee.post("/api/user/avatar")
      .field("extra", "text")
      .attach("avatar", Buffer.from(png, "base64"), "avatar.png")
      .expect(400);
    await employee.get("/api/notifications/count").expect(200, { count: 1 });
    await employee.post("/api/auth/logout").expect(200);
  });

  it("validates login, public registration and direct user creation", async () => {
    const admin = await login("systemAdmin");
    await request(app).post("/api/auth/login").send({ usernameOrEmail: 17, password: PASSWORD }).expect(400);
    await request(app).post("/api/auth/login").send({ usernameOrEmail: "employeeA", password: PASSWORD, extra: true }).expect(400);
    await request(app).post("/api/auth/register").send({ ...newUser, establishment: GLOBAL_ESTABLISHMENT }).expect(400);
    await admin.post("/api/users/create").send({ ...newUser, role: "employee", establishment: "Unknown establishment" }).expect(400);
    await admin.post("/api/users/create").send({ ...newUser, role: "employee", establishment: SITE_B, isSystemAdmin: true }).expect(400);
    const { body } = await admin.post("/api/users/create").send({ ...newUser, role: "employee", establishment: SITE_B }).expect(201);
    expect(body).toMatchObject({ role: "employee", status: "active", establishment: SITE_B, isSystemAdmin: false });
    expect(body).not.toHaveProperty("password");
  });
});

it("approves a pending account with a lower role and records the selected role only once", async () => {
  const { body: pending } = await request(app).post("/api/auth/register").send({
    ...newUser, username: "pending-supervisor", email: "pending-supervisor@test.flowops", establishment: SITE_A,
  }).expect(201);
  const path = `/api/users/${pending.id}/approve`;
  const other = await login("managerB");
  await other.post(path).send({ role: "lead" }).expect(404);

  const manager = await login("managerA");
  await manager.post(path).send({}).expect(400);
  await manager.post(path).send({ role: "not-a-role" }).expect(400);
  await manager.post(path).send({ role: "lead", isSystemAdmin: true }).expect(400);
  await manager.post(path).send({ role: "manager" }).expect(403);
  await manager.post(path).send({ role: "admin" }).expect(403);
  await request(app).post("/api/auth/login").send({ usernameOrEmail: pending.username, password: PASSWORD }).expect(403);

  await manager.post(path).send({ role: "supervisor" }).expect(200);
  await manager.post(path).send({ role: "lead" }).expect(409);
  const approved = await login(pending.username);
  const { body } = await approved.get("/api/auth/me").expect(200);
  expect(body).toMatchObject({ role: "supervisor", status: "active", isSystemAdmin: false });
  const timeline = await manager.get("/api/timeline").expect(200);
  expect(timeline.body).toMatchObject([{ text: `Approved ${pending.name} as supervisor`, establishment: SITE_A }]);
});

it("lets a lead edit a lower-rank profile without assigning a role", async () => {
  const { body: pending } = await request(app).post("/api/auth/register").send({
    ...newUser, username: "lead-edit-target", email: "lead-edit-target@test.flowops", establishment: SITE_A,
  }).expect(201);
  const path = `/api/users/${pending.id}`;
  const lead = await login("leadA");
  await lead.post(`${path}/approve`).send({ role: "lead" }).expect(403);
  await lead.post(`${path}/approve`).send({ role: "employee" }).expect(200);
  await lead.patch(path).send({ name: "Renamed", role: "employee" }).expect(400);
  const { body } = await lead.patch(path).send({ name: "Renamed" }).expect(200);
  expect(body).toMatchObject({ name: "Renamed", role: "employee" });
});

it("hides a user from another establishment when editing their profile", async () => {
  const manager = await login("managerB");
  const missing = await manager.patch("/api/users/missing-user").send({ name: "Nope" }).expect(404);
  await manager.patch("/api/users/employeeA").send({ name: "Nope" }).expect(404, missing.body);
  const owner = await login("employeeA");
  const { body } = await owner.get("/api/auth/me").expect(200);
  expect(body.name).toBe("employeeA");
});

it("rejects completion of a task from another establishment", async () => {
  for (const account of ["employeeB", "managerB"] as const) {
    const agent = await login(account);
    const missing = await agent.post("/api/tasks/missing-task/complete").send({ photo }).expect(404);
    await agent.post(`/api/tasks/${ids.task}/complete`).send({ photo }).expect(404, missing.body);
  }
  const owner = await login("employeeA");
  const { body } = await owner.get(`/api/tasks/${ids.task}/completions`).expect(200);
  expect(body).toHaveLength(1);
});

it("rejects a sale for a menu item from another establishment", async () => {
  const employee = await login("employeeB");
  const missing = await employee.post("/api/sales").send({ menuItemId: "missing-menu", quantitySold: 1 }).expect(404);
  await employee.post("/api/sales").send({ menuItemId: ids.menu, quantitySold: 1 }).expect(404, missing.body);
  const { body } = await employee.get("/api/sales").expect(200);
  expect(body.sales).toEqual([]);
  const stock = await db.select({ id: inventory.id, quantity: inventory.quantity }).from(inventory).orderBy(asc(inventory.id));
  expect(stock).toEqual([
    { id: ids.inventory, quantity: 10 },
    { id: ids.otherInventory, quantity: 10 },
  ]);
});

it("lists every establishment for a global admin and only the home site otherwise", async () => {
  await db.insert(equipment).values({ id: "equipment-b", name: "Oven", establishment: SITE_B });
  await db.insert(checklistItems).values({
    id: "checklist-b", text: "Close kitchen", listType: "closing", establishment: SITE_B,
  });
  await db.insert(dailyChecks).values({
    id: "daily-check-b",
    checklistItemId: "checklist-b",
    userId: "managerB",
    checkDate: "2026-12-19",
    establishment: SITE_B,
  });
  await db.insert(weeklyTasks).values({
    id: "task-b", text: "Clean oven", assignedTo: "Team", establishment: SITE_B,
  });
  await db.delete(chatMessages);
  await db.insert(chatMessages).values([
    { text: "Site A", sender: "Test", senderRole: "employee", establishment: SITE_A },
    { text: "Site B", sender: "Test", senderRole: "employee", establishment: SITE_B },
  ]);
  await db.insert(timelineEvents).values([
    { text: "Site A event", author: "Test", authorRole: "employee", type: "info", establishment: SITE_A },
    { text: "Site B event", author: "Test", authorRole: "employee", type: "info", establishment: SITE_B },
  ]);

  const admin = await login("admin");
  const manager = await login("managerA");
  for (const path of ["/api/equipment", "/api/checklists", "/api/daily-checks", "/api/tasks", "/api/chat", "/api/timeline", "/api/menu"]) {
    const all = await admin.get(path).expect(200);
    const local = await manager.get(path).expect(200);
    const sites = (rows: { establishment: string }[]) => rows
      .map((row) => row.establishment)
      .filter((site, index, all) => all.indexOf(site) === index)
      .sort();
    expect(sites(all.body), path).toEqual([SITE_A, SITE_B].sort());
    expect(sites(local.body), path).toEqual([SITE_A]);
  }
});
