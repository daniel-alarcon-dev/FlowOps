import type { Express } from "express";
import bcrypt from "bcrypt";
import { asc } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ESTABLISHMENTS, GLOBAL_ESTABLISHMENT } from "@shared/access";
import {
  checklistItems,
  equipment,
  ingredients,
  inventory,
  inventoryLogs,
  menuItems,
  notifications,
  taskCompletions,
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
  managerA: { role: "manager", establishment: SITE_A },
  managerB: { role: "manager", establishment: SITE_B },
  admin: { role: "admin", establishment: GLOBAL_ESTABLISHMENT },
  systemAdmin: { role: "admin", establishment: SITE_B, isSystemAdmin: true },
};

const ids = {
  checklist: "checklist-a",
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
const photo = "data:image/png;base64,fixture";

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
  { method: "patch", path: "/api/tasks/:id", id: ids.task, body: { completed: true } },
  { method: "delete", path: "/api/tasks/:id", id: ids.task },
  { method: "get", path: "/api/tasks/:id/completions", id: ids.task },
  ...menuRoutes,
  { method: "post", path: "/api/notifications/:id/read", id: ids.notification },
];

let app: Express;

async function login(username: keyof typeof accounts): Promise<TestAgent> {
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
      timeline_events, notifications CASCADE
  `);
  await db.insert(equipment).values({ id: ids.equipment, name: "Fryer", establishment: SITE_A });
  await db.insert(checklistItems).values({
    id: ids.checklist, text: "Open kitchen", listType: "opening", establishment: SITE_A,
  });
  await db.insert(weeklyTasks).values({
    id: ids.task, text: "Clean freezer", assignedTo: "Team", establishment: SITE_A,
  });
  await db.insert(taskCompletions).values({
    id: ids.completion, taskId: ids.task, completedBy: "employeeA", photo,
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

  it("allows same-site equipment and checklist changes and deletions", async () => {
    const employee = await login("employeeA");
    await employee.patch(`/api/equipment/${ids.equipment}`).send({ status: "Attention" }).expect(200);
    await employee.delete(`/api/equipment/${ids.equipment}`).expect(200);
    await employee.delete(`/api/equipment/${ids.equipment}`).expect(404);

    const { body } = await employee.patch(`/api/checklists/${ids.checklist}`).send({ completed: true }).expect(200);
    expect(body).toMatchObject({ completed: true, completedBy: "employeeA", establishment: SITE_A });
    await employee.delete(`/api/checklists/${ids.checklist}`).expect(200);
    await employee.delete(`/api/checklists/${ids.checklist}`).expect(404);
  });

  it("allows same-site task edits, completion history, and deletion", async () => {
    const employee = await login("employeeA");
    await employee.patch(`/api/tasks/${ids.task}`).send({ completed: true }).expect(200);
    const historyPath = `/api/tasks/${ids.task}/completions`;
    const { body } = await employee.get(historyPath).expect(200);
    expect(body).toMatchObject([{ id: ids.completion, taskId: ids.task, photo }]);
    await employee.delete(`/api/tasks/${ids.task}`).expect(200);
    await employee.get(historyPath).expect(404);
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
      expect.objectContaining({ establishment: SITE_A, text: "Weekly task completed: Clean freezer by systemAdmin", photo }),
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

it("keeps inventory log references within the author's establishment", async () => {
  const manager = await login("managerA");
  const path = "/api/inventory-logs";
  const log = { itemName: "Flour", change: 1, reason: "Test" };
  await manager.post(path).send({ ...log, inventoryItemId: ids.otherInventory }).expect(404);
  await manager.post(path).send({ ...log, inventoryItemId: ids.inventory }).expect(201);
  const { body } = await manager.get(path).expect(200);
  expect(body).toMatchObject([{ establishment: SITE_A, inventoryItemId: ids.inventory }]);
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
