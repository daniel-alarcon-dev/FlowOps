import { sql } from "drizzle-orm";
import { pgTable, text, varchar, timestamp, boolean, integer, numeric, index, date, unique, customType } from "drizzle-orm/pg-core";

const timestamptz = (name: string) => timestamp(name, { withTimezone: true });
const quantityNumeric = (name: string) => numeric(name, { mode: "number" });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

// ============ USERS (ACTUALIZADO) ============
export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
  
  // AQUI EL CAMBIO: Añadimos 'supervisor' a los roles permitidos
  role: text("role").notNull().default('employee'), // 'admin' | 'manager' | 'supervisor' | 'lead' | 'employee'
  
  status: text("status").notNull().default('pending'), // 'active' | 'pending' | 'removed'
  establishment: text("establishment").notNull(), // 'Bison Den' | 'Trailblazer Café' | 'Global'
  phoneNumber: text("phone_number"),
  isSystemAdmin: boolean("is_system_admin").notNull().default(false),
  createdAt: timestamptz("created_at").defaultNow().notNull(),
  avatarUrl: text("avatar_url"),
}, (table) => ({
  establishmentIdx: index("users_establishment_idx").on(table.establishment),
}));


export type InsertUser = typeof users.$inferInsert;
export type User = typeof users.$inferSelect;

// ============ INVENTORY (ACTUALIZADO) ============
// Cambiamos la 'I' mayúscula por 'i' minúscula
export const inventory = pgTable("inventory", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  emoji: text("emoji").notNull(),
  name: text("name").notNull(),
  category: text("category"),
  
  // Recalculated from quantity and minStock on every stock change.
  status: text("status").notNull().default('OK'), 
  
  quantity: quantityNumeric("quantity").default(0),
  unit: text("unit").default('units'),
  costPerUnit: quantityNumeric("cost_per_unit"),
  minStock: quantityNumeric("min_stock").default(0),
  
  establishment: text("establishment").notNull(),
  lastUpdated: timestamptz("last_updated").defaultNow().notNull(),
  updatedBy: text("updated_by").notNull(),
  lowComment: text("low_comment"),
}, (table) => ({
  establishmentIdx: index("inventory_establishment_idx").on(table.establishment),
}));

export type InsertInventory = typeof inventory.$inferInsert;
export type Inventory = typeof inventory.$inferSelect;


// ============ EQUIPMENT ============
export const equipment = pgTable("equipment", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  category: text("category"),
  status: text("status").notNull().default('Working'), // 'Working' | 'Attention' | 'Broken'
  establishment: text("establishment").notNull(),
  lastIssue: text("last_issue"),
  location: text("location"),
  notes: text("notes"),
}, (table) => ({
  establishmentIdx: index("equipment_establishment_idx").on(table.establishment),
}));

export type InsertEquipment = typeof equipment.$inferInsert;
export type Equipment = typeof equipment.$inferSelect;

// ============ CHECKLIST ITEMS ============
export const checklistItems = pgTable("checklist_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  text: text("text").notNull(),
  listType: text("list_type").notNull(), // 'opening' | 'shift' | 'closing'
  establishment: text("establishment").notNull(),
  completed: boolean("completed").notNull().default(false),
  completedAt: timestamptz("completed_at"),
  completedBy: text("completed_by"),
  assignedTo: text("assigned_to"),
  notes: text("notes"),
}, (table) => ({
  establishmentCompletedIdx: index("checklist_items_establishment_completed_at_idx").on(table.establishment, table.completedAt),
}));

export type InsertChecklistItem = typeof checklistItems.$inferInsert;
export type ChecklistItem = typeof checklistItems.$inferSelect;

// ============ WEEKLY TASKS ============
export const weeklyTasks = pgTable("weekly_tasks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  text: text("text").notNull(),
  establishment: text("establishment").notNull(),
  assignedTo: text("assigned_to").notNull(),
  completed: boolean("completed").notNull().default(false),
  completedAt: timestamptz("completed_at"),
  notes: text("notes"),
}, (table) => ({
  establishmentCompletedIdx: index("weekly_tasks_establishment_completed_at_idx").on(table.establishment, table.completedAt),
}));

export type InsertWeeklyTask = typeof weeklyTasks.$inferInsert;
export type WeeklyTask = typeof weeklyTasks.$inferSelect;

// ============ DAILY CHECKS ============
// One completed checklist item for one calendar day. The old weekly_tasks.notes
// encoding stays until F5 so a rollback can still read the copied source rows.
export const dailyChecks = pgTable("daily_checks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  checklistItemId: varchar("checklist_item_id").notNull().references(() => checklistItems.id, { onDelete: "cascade" }),
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  checkDate: date("check_date", { mode: "string" }).notNull(),
  establishment: text("establishment").notNull(),
  completedAt: timestamptz("completed_at").defaultNow().notNull(),
}, (table) => ({
  establishmentDateIdx: index("daily_checks_establishment_check_date_idx").on(table.establishment, table.checkDate),
  itemDateUnique: unique("daily_checks_checklist_item_id_check_date_unique").on(table.checklistItemId, table.checkDate),
}));

export type InsertDailyCheck = typeof dailyChecks.$inferInsert;
export type DailyCheck = typeof dailyChecks.$inferSelect;

// ============ TASK COMPLETIONS (History) ============
export const taskCompletions = pgTable("task_completions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  taskId: varchar("task_id").notNull().references(() => weeklyTasks.id, { onDelete: 'cascade' }),
  completedAt: timestamptz("completed_at").defaultNow().notNull(),
  completedBy: text("completed_by").notNull(),
  photo: text("photo").notNull(),
}, (table) => ({
  taskIdx: index("task_completions_task_id_idx").on(table.taskId),
}));

export type InsertTaskCompletion = typeof taskCompletions.$inferInsert;
export type TaskCompletion = typeof taskCompletions.$inferSelect;

// ============ CHAT MESSAGES ============
export const chatMessages = pgTable("chat_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  text: text("text").notNull(),
  establishment: text("establishment").notNull(),
  sender: text("sender").notNull(),
  senderId: varchar("sender_id").references(() => users.id, { onDelete: "set null" }),
  senderRole: text("sender_role").notNull(),
  timestamp: timestamptz("timestamp").defaultNow().notNull(),
  type: text("type").notNull().default('text'), // 'text' | 'action'
}, (table) => ({
  establishmentTimestampIdx: index("chat_messages_establishment_timestamp_idx").on(table.establishment, table.timestamp),
  senderIdx: index("chat_messages_sender_id_idx").on(table.senderId),
}));

export type InsertChatMessage = typeof chatMessages.$inferInsert;
export type ChatMessage = typeof chatMessages.$inferSelect;

// ============ TIMELINE EVENTS ============
export const timelineEvents = pgTable("timeline_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  text: text("text").notNull(),
  establishment: text("establishment").notNull(),
  author: text("author").notNull(),
  authorRole: text("author_role").notNull(),
  timestamp: timestamptz("timestamp").defaultNow().notNull(),
  type: text("type").notNull(), // 'alert' | 'info' | 'success' | 'warning'
  comment: text("comment"),
  photo: text("photo"),
}, (table) => ({
  establishmentTimestampIdx: index("timeline_events_establishment_timestamp_idx").on(table.establishment, table.timestamp),
}));

export type InsertTimelineEvent = typeof timelineEvents.$inferInsert;
export type TimelineEvent = typeof timelineEvents.$inferSelect;

// ============ MENU ITEMS ============
export const menuItems = pgTable("menu_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  category: text("category").notNull(),
  establishment: text("establishment").notNull(),
});

export type InsertMenuItem = typeof menuItems.$inferInsert;
export type MenuItem = typeof menuItems.$inferSelect;

// ============ INGREDIENTS (ACTUALIZADO) ============
export const ingredients = pgTable("ingredients", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  menuItemId: varchar("menu_item_id").notNull().references(() => menuItems.id, { onDelete: 'cascade' }),
  
  // --- NUEVO CAMPO: EL LINK AL INVENTARIO ---
  inventoryItemId: varchar("inventory_item_id").references(() => inventory.id, { onDelete: "set null" }), 
  // ------------------------------------------

  name: text("name").notNull(),
  quantity: quantityNumeric("quantity").notNull(),
  unit: text("unit").notNull(), 
  notes: text("notes"),
}, (table) => ({
  menuItemIdx: index("ingredients_menu_item_id_idx").on(table.menuItemId),
}));

export type InsertIngredient = typeof ingredients.$inferInsert;
export type Ingredient = typeof ingredients.$inferSelect;



// ============ NOTIFICATIONS ============
export const notifications = pgTable("notifications", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  recipientId: varchar("recipient_id").notNull().references(() => users.id, { onDelete: 'cascade' }),
  type: text("type").notNull(), // 'user_registration' | 'system'
  title: text("title").notNull(),
  message: text("message").notNull(),
  relatedUserId: varchar("related_user_id"),
  isRead: boolean("is_read").notNull().default(false),
  createdAt: timestamptz("created_at").defaultNow().notNull(),
}, (table) => ({
  recipientIdx: index("notifications_recipient_id_idx").on(table.recipientId),
}));

export type InsertNotification = typeof notifications.$inferInsert;
export type Notification = typeof notifications.$inferSelect;

// The `session` table belongs to connect-pg-simple (createTableIfMissing),
// including its IDX_session_expire index. Drizzle must not manage it, or a
// migration would fight that table on every deploy.

// ============ SALES (NUEVA TABLA) ============
export const sales = pgTable("sales", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  menuItemId: varchar("menu_item_id").references(() => menuItems.id, { onDelete: "set null" }),
  quantitySold: integer("quantity_sold").notNull(), // Ej: 3
  date: timestamptz("date").defaultNow().notNull(),
  establishment: text("establishment").notNull(), // Importante para filtrar por local
}, (table) => ({
  establishmentIdx: index("sales_establishment_idx").on(table.establishment),
  dateIdx: index("sales_date_idx").on(table.date),
}));

export type InsertSale = typeof sales.$inferInsert;
export type Sale = typeof sales.$inferSelect;

// ============ INVENTORY LOGS (NUEVA TABLA) ============
export const inventoryLogs = pgTable("inventory_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  itemName: text("item_name").notNull(),
  change: quantityNumeric("change").notNull(),    // Puede ser decimal (ej: 1.5 kg)
  reason: text("reason").notNull(),    // "New Item", "Adjustment", "Sale", or a waste reason
  cost: quantityNumeric("cost"),
  user: text("user").notNull(),        // Quién hizo el cambio
  date: timestamptz("date").defaultNow().notNull(),
  establishment: text("establishment").notNull(),
  inventoryItemId: varchar("inventory_item_id").references(() => inventory.id, { onDelete: "set null" }),
}, (table) => ({
  establishmentIdx: index("inventory_logs_establishment_idx").on(table.establishment),
}));

export type InsertInventoryLog = typeof inventoryLogs.$inferInsert;
export type InventoryLog = typeof inventoryLogs.$inferSelect;

// ============ STORED IMAGES ============
// Photo bytes live here so listings only carry a short URL. Avatars use the
// same table, which keeps them after a Render deploy wipes the local disk.
export const storedImages = pgTable("stored_images", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  mimeType: text("mime_type").notNull(),
  bytes: bytea("bytes").notNull(),
  establishment: text("establishment").notNull(),
  createdAt: timestamptz("created_at").defaultNow().notNull(),
}, (table) => ({
  establishmentIdx: index("stored_images_establishment_idx").on(table.establishment),
}));

export type InsertStoredImage = typeof storedImages.$inferInsert;
export type StoredImage = typeof storedImages.$inferSelect;