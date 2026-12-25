import bcrypt from "bcrypt";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import {
  E2E_BUNS_PER_BURGER,
  E2E_DISH_CATEGORY,
  E2E_DISH_NAME,
  E2E_PASSWORD,
  E2E_STOCK_NAME,
  E2E_STOCK_START,
  E2E_USERNAME,
} from "./fixtures";
import { startE2eDatabase } from "./database";

const PORT = process.env.E2E_PORT || "5055";

async function main(): Promise<void> {
  const database = await startE2eDatabase();
  process.env.DATABASE_URL = database.url;
  process.env.SESSION_SECRET = process.env.SESSION_SECRET || "e2e-session-secret";
  process.env.SYSTEM_ADMIN_PASSWORD = process.env.SYSTEM_ADMIN_PASSWORD || "e2e-system-admin";
  process.env.SEED_DEMO = "false";
  // Production cookies are Secure, and this server is plain HTTP.
  process.env.NODE_ENV = "development";
  process.env.PORT = PORT;

  const { db, pool } = await import("../api/db");
  const schema = await import("../shared/schema");
  const { createApp } = await import("../api/app");
  const { bootstrapSystemAdmin } = await import("../api/bootstrap");
  const { servePublicAssets, serveSpaFallback } = await import("../api/static");

  await migrate(db, { migrationsFolder: "migrations" });
  await pool.query(`
    TRUNCATE TABLE
      daily_checks, notifications, task_completions, ingredients, sales, inventory_logs,
      chat_messages, checklist_items, weekly_tasks, timeline_events,
      menu_items, inventory, equipment, stored_images, users
    RESTART IDENTITY CASCADE
  `);

  const password = await bcrypt.hash(E2E_PASSWORD, 4);
  await db.insert(schema.users).values({
    name: "E2E Manager",
    email: "e2e-manager@test.flowops",
    username: E2E_USERNAME,
    password,
    role: "manager",
    status: "active",
    establishment: "Bison Den",
    isSystemAdmin: false,
  });

  const [stock] = await db.insert(schema.inventory).values({
    emoji: "🍞",
    name: E2E_STOCK_NAME,
    category: "E2E Stock",
    quantity: E2E_STOCK_START,
    unit: "units",
    minStock: 1,
    status: "OK",
    costPerUnit: 1,
    establishment: "Bison Den",
    updatedBy: "E2E Manager",
  }).returning();

  const [dish] = await db.insert(schema.menuItems).values({
    name: E2E_DISH_NAME,
    category: E2E_DISH_CATEGORY,
    establishment: "Bison Den",
  }).returning();

  await db.insert(schema.ingredients).values({
    menuItemId: dish.id,
    inventoryItemId: stock.id,
    name: "Bun",
    quantity: E2E_BUNS_PER_BURGER,
    unit: "units",
  });

  await bootstrapSystemAdmin();
  const app = await createApp();
  servePublicAssets(app);
  serveSpaFallback(app);
  const server = app.listen(Number(PORT), "0.0.0.0", () => {
    console.log(`E2E server listening on ${PORT}`);
  });

  const shutdown = async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    await pool.end();
    await database.stop();
  };

  process.on("SIGINT", () => { void shutdown().finally(() => process.exit(0)); });
  process.on("SIGTERM", () => { void shutdown().finally(() => process.exit(0)); });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
