import multer from "multer";
import path from "path";
import fs from "fs";
import type { Express, NextFunction, Request, Response } from "express";
import { storage } from "./storage";
import bcrypt from "bcrypt";
import {
  adminCreateUserSchema,
  approveUserSchema,
  checklistPatchSchema,
  createChatMessageSchema,
  createChecklistSchema,
  createDailyCheckSchema,
  createEquipmentSchema,
  createIngredientSchema,
  createInventorySchema,
  createMenuItemSchema,
  createTaskSchema,
  dailyCheckQuerySchema,
  emptyBodySchema,
  equipmentPatchSchema,
  ingredientPatchSchema,
  inventoryPatchSchema,
  loginSchema,
  menuPatchSchema,
  registerUserSchema,
  saleRequestSchema,
  taskCompletionSchema,
  taskPatchSchema,
  updateUserSchema,
  updateUserWithRoleSchema,
  wasteInventorySchema,
  wasteReportQuerySchema,
} from "@shared/requests";
import { inventoryStatus, wasteCost } from "@shared/inventory";
import { chatHeartbeatMs, publishChat, subscribeChat } from "./chat-hub";
import { loadWasteReport } from "./waste-report";
import { db } from "./db";
import { eq, and, asc, desc, gte, lte, sql, count } from "drizzle-orm";
import {
  assignableRoles, canAccessEstablishment, canDeleteInventory, canEditOperations,
  canEditUserProfile, canEditUserRoles, canManageMenu, canManageUsers, convertQuantity,
  hasLowerRank, isGlobalUser, isSystemAdminUser, type UserRole,
} from "@shared/access";
import { asyncHandler } from "./errors";
import {
  ingredientsByMenuItem, listChatMessages, listChatMessagesAfter, listInventoryLogs,
  listNotifications, listTaskCompletions, listTaskHistory, listTimeline, readListPage,
} from "./pages";
import {
  users, inventory, inventoryLogs, equipment, checklistItems, weeklyTasks, dailyChecks,
  timelineEvents, menuItems, ingredients, sales, type User,
} from "@shared/schema";
import {
  decodePhotoDataUrl, deleteStoredImage, imagePublicPath, insertStoredImage,
  mimeTypeFromImageBytes, sendStoredImage, storedImageIdFromUrl,
} from "./images";

const SALT_ROUNDS = 10;

/** Express 5 types route params as `string | string[]`. These routes use a single `:id`. */
function routeParam(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value === "string" && value.length > 0) return value;
  if (Array.isArray(value) && typeof value[0] === "string" && value[0].length > 0) return value[0];
  const error = new Error("Missing route parameter") as Error & { statusCode: number };
  error.statusCode = 400;
  throw error;
}

type PublicUser = Omit<User, "password">;

interface SessionUser {
  id: string;
  name: string;
  role: string;
  establishment: string;
  isSystemAdmin: boolean;
}

declare module 'express-session' {
  interface SessionData {
    user?: PublicUser;
  }
}

/** User shape safe for JSON responses and the session store. The password hash stays on the server. */
function toPublicUser(user: User): PublicUser {
  const { password: _password, ...publicUser } = user;
  return publicUser;
}

function sessionFieldValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  return value ?? null;
}

function publicUsersEqual(left: PublicUser, right: PublicUser): boolean {
  const keys: (keyof PublicUser)[] = [
    "id",
    "name",
    "email",
    "username",
    "role",
    "status",
    "establishment",
    "phoneNumber",
    "isSystemAdmin",
    "createdAt",
    "avatarUrl",
  ];
  for (const key of keys) {
    if (sessionFieldValue(left[key]) !== sessionFieldValue(right[key])) return false;
  }
  return true;
}

function establishmentForCreate(actor: SessionUser, requested: string | undefined): string {
  if (requested === undefined) return actor.establishment;
  if (!isGlobalUser(actor)) {
    throw Object.assign(new Error("Only admins may specify an establishment"), { status: 400 });
  }
  return requested;
}

/** Daily checks used to live in weekly_tasks.notes as DATE:...|CAT:...|REF:... */
function isDailyCheckNotes(notes: string | null | undefined): boolean {
  return typeof notes === "string" && notes.includes("DATE:") && notes.includes("REF:");
}

function readDailyCheckDate(req: Request): string | undefined {
  const value = req.query.date;
  if (value === undefined) return dailyCheckQuerySchema.parse({}).date;
  if (typeof value !== "string") {
    throw Object.assign(new Error("date must be YYYY-MM-DD"), { status: 400 });
  }
  return dailyCheckQuerySchema.parse({ date: value }).date;
}

function validateEmptyBody(req: Request): void {
  const hasUnparsedBody = req.body === undefined
    && (Number(req.get("content-length")) > 0 || req.get("transfer-encoding") !== undefined);
  emptyBodySchema.parse(req.body === undefined && !hasUnparsedBody ? {} : req.body);
}

function canReviewUser(actor: SessionUser, target: { role: string; establishment: string; isSystemAdmin: boolean }): boolean {
  if (target.isSystemAdmin && !isSystemAdminUser(actor)) return false;
  if (!canAccessEstablishment(actor, target.establishment)) return false;
  if (isSystemAdminUser(actor)) return true;
  return hasLowerRank(actor.role, target.role);
}

interface EstablishmentResource {
  establishment: string;
}

async function requireResourceInScope(
  actor: SessionUser,
  lookup: PromiseLike<EstablishmentResource[]>,
  notFoundMessage: string,
): Promise<EstablishmentResource> {
  const [resource] = await lookup;
  if (!resource || !canAccessEstablishment(actor, resource.establishment)) {
    throw Object.assign(new Error(notFoundMessage), { status: 404 });
  }
  return resource;
}

function loadEstablishmentResource(
  actor: SessionUser,
  table: typeof equipment | typeof checklistItems | typeof weeklyTasks | typeof dailyChecks | typeof menuItems,
  id: string,
  notFoundMessage: string,
): Promise<EstablishmentResource> {
  const lookup = db.select({ establishment: table.establishment })
    .from(table)
    .where(eq(table.id, id))
    .limit(1);
  return requireResourceInScope(actor, lookup, notFoundMessage);
}

function loadIngredientResource(actor: SessionUser, id: string): Promise<EstablishmentResource> {
  const lookup = db.select({ establishment: menuItems.establishment })
    .from(ingredients)
    .innerJoin(menuItems, eq(ingredients.menuItemId, menuItems.id))
    .where(eq(ingredients.id, id))
    .limit(1);
  return requireResourceInScope(actor, lookup, "Ingredient not found");
}

type TimelineType = "alert" | "info" | "success" | "warning";

type InventoryTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function syncInventoryStatus(
  tx: InventoryTx,
  actor: SessionUser,
  item: {
    id: string;
    name: string;
    establishment: string;
    quantity: number | null;
    minStock: number | null;
    status: string;
    lowComment: string | null;
  },
) {
  const status = inventoryStatus(Number(item.quantity ?? 0), Number(item.minStock ?? 0));
  if (status === item.status) return item;
  const [updated] = await tx.update(inventory).set({ status }).where(eq(inventory.id, item.id)).returning();
  if (status === "LOW" || status === "OUT") {
    await tx.insert(timelineEvents).values(timelineRow(
      actor,
      item.establishment,
      `${item.name} marked ${status}`,
      status === "OUT" ? "alert" : "warning",
      item.lowComment,
    ));
  }
  return updated ?? { ...item, status };
}

function timelineRow(
  actor: SessionUser,
  establishment: string,
  text: string,
  type: TimelineType,
  comment?: string | null,
) {
  return {
    text,
    establishment,
    author: actor.name,
    authorRole: actor.role,
    type,
    ...(comment !== undefined ? { comment } : {}),
  };
}

async function isLocalInventoryReference(
  id: string | null | undefined,
  establishment: string,
): Promise<boolean> {
  if (id == null) return true;
  const [item] = await db.select({ id: inventory.id }).from(inventory)
    .where(and(eq(inventory.id, id), eq(inventory.establishment, establishment)))
    .limit(1);
  return item !== undefined;
}

function toVisibleUser(user: User, actor: SessionUser) {
  const publicUser = toPublicUser(user);
  if (actor.id === user.id || isGlobalUser(actor) || canManageUsers(actor)) return publicUser;
  const { email: _email, phoneNumber: _phone, ...rest } = publicUser;
  return rest;
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.session.user) {
    res.status(401).json({ message: "Not authenticated" });
    return;
  }
  next();
}

/** Allows the listed roles. System administrators pass even when their role is not listed. */
function requireRole(...roles: UserRole[]) {
  const allowed = new Set<string>(roles);
  return (req: Request, res: Response, next: NextFunction): void => {
    requireAuth(req, res, () => {
      const user = req.session.user;
      if (user && (isSystemAdminUser(user) || allowed.has(user.role))) {
        next();
        return;
      }
      res.status(403).json({ message: "Forbidden" });
    });
  };
}

function requireSystemAdmin(req: Request, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (!isSystemAdminUser(req.session.user)) {
      res.status(403).json({ message: "Only system admins can perform this action" });
      return;
    }
    next();
  });
}

function denyUnlessCanManageMenu(actor: SessionUser, res: Response, message: string): boolean {
  if (canManageMenu(actor)) return false;
  res.status(403).json({ message });
  return true;
}

function denyUnless(allowed: boolean, res: Response, message: string): boolean {
  if (allowed) return false;
  res.status(403).json({ message });
  return true;
}

/** True when a partial update changes anything beyond the fields open to every account. */
function touchesOtherFields(
  updates: object,
  openFields: readonly string[],
): boolean {
  return Object.keys(updates).some((key) => !openFields.includes(key));
}

const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

export async function registerRoutes(app: Express): Promise<void> {
  app.use("/api", asyncHandler(async (req, res, next) => {
    if (req.path === "/auth/login" || req.path === "/auth/register" || req.path === "/api/auth/login" || req.path === "/api/auth/register") {
      next();
      return;
    }
    if (!req.session.user) {
      res.status(401).json({ message: "Not authenticated" });
      return;
    }
    const fresh = await storage.getUser(req.session.user.id);
    if (!fresh || fresh.status !== "active") {
      req.session.user = undefined;
      res.status(401).json({ message: "Not authenticated" });
      return;
    }
    const publicUser = toPublicUser(fresh);
    if (!publicUsersEqual(req.session.user, publicUser)) {
      req.session.user = publicUser;
    }
    next();
  }));

  // ==================== AUTH ROUTES ====================
  app.post("/api/auth/register", async (req: Request, res: Response) => {
    const validatedData = registerUserSchema.parse(req.body);
    try {
      const existingUser = await storage.getUserByUsername(validatedData.username);
      const existingEmail = await storage.getUserByEmail(validatedData.email);

      if (existingUser) return res.status(400).json({ message: "Username already exists" });
      if (existingEmail) return res.status(400).json({ message: "Email already exists" });

      const hashedPassword = await bcrypt.hash(validatedData.password, SALT_ROUNDS);

      const user = await storage.createUser({
        name: validatedData.name,
        email: validatedData.email,
        username: validatedData.username,
        password: hashedPassword,
        establishment: validatedData.establishment,
        phoneNumber: validatedData.phoneNumber,
        status: 'pending',
        role: 'employee',
        isSystemAdmin: false,
      });

      try {
        const systemAdmins = await storage.getSystemAdmins();
        for (const admin of systemAdmins) {
          await storage.createNotification({
            recipientId: admin.id,
            type: 'user_registration',
            title: 'New User Registration',
            message: `${user.name} (${user.username}) requested access`,
            relatedUserId: user.id,
            isRead: false
          });
        }
      } catch {}

      res.status(201).json(toPublicUser(user));
    } catch {
      res.status(500).json({ message: "Registration failed" });
    }
  });

  app.post("/api/auth/login", async (req: Request, res: Response) => {
    const { usernameOrEmail, password } = loginSchema.parse(req.body);
    try {
      let user = await storage.getUserByUsername(usernameOrEmail);
      if (!user) user = await storage.getUserByEmail(usernameOrEmail);
      if (!user) return res.status(401).json({ message: "Invalid credentials" });

      const passwordMatch = await bcrypt.compare(password, user.password);
      if (!passwordMatch) return res.status(401).json({ message: "Invalid credentials" });

      if (user.status === 'pending') return res.status(403).json({ message: "Account pending approval" });
      if (user.status === 'removed') return res.status(403).json({ message: "Account deactivated" });

      const publicUser = toPublicUser(user);
      req.session.user = publicUser;
      req.session.save((err) => {
        if (err) {
          res.status(500).json({ message: "Login failed" });
          return;
        }
        res.json(publicUser);
      });
    } catch {
      res.status(500).json({ message: "Login failed" });
    }
  });

  app.post("/api/auth/logout", async (req, res) => {
    validateEmptyBody(req);
    req.session.destroy(() => res.json({ message: "Logged out successfully" }));
  });

  app.get("/api/auth/me", async (req, res) => {
    if (!req.session.user) return res.status(401).json({ message: "Not authenticated" });
    const user = await storage.getUser(req.session.user.id);
    if (!user) return res.status(404).json({ message: "User not found" });
    res.json(toPublicUser(user));
  });

  // ==================== USERS MANAGEMENT ====================
  // List all users
  app.get("/api/users", requireAuth, async (req, res) => {
    const actor = req.session.user;
    if (!actor) return res.sendStatus(401);
    let query = db.select().from(users);
    if (!isGlobalUser(actor)) {
      query.where(eq(users.establishment, actor.establishment));
    }
    const allUsers = await query;
    res.json(allUsers.map((user) => toVisibleUser(user, actor)));
  });

  // List pending users
  app.get("/api/users/pending", requireAuth, async (req, res) => {
    const actor = req.session.user;
    if (!actor) return res.sendStatus(401);

    const conditions = [eq(users.status, 'pending')];
    if (!isGlobalUser(actor)) {
      conditions.push(eq(users.establishment, actor.establishment));
    }

    const pendingUsers = await db.select().from(users).where(and(...conditions));
    const filteredUsers = pendingUsers.filter((user) => canReviewUser(actor, user));
    res.json(filteredUsers.map((user) => toVisibleUser(user, actor)));
  });

  app.post("/api/users/:id/approve", requireAuth, async (req, res) => {
    const actor = req.session.user;
    if (!actor) return res.sendStatus(401);
    const [targetUser] = await db.select().from(users).where(eq(users.id, routeParam(req, "id"))).limit(1);
    if (!targetUser || !canReviewUser(actor, targetUser)) return res.status(404).json({ message: "User not found" });

    const { role } = approveUserSchema.parse(req.body);
    if (!assignableRoles(actor).includes(role)) {
      return res.status(403).json({ message: "You cannot assign this role" });
    }

    const approved = await db.transaction(async (tx) => {
      const [updated] = await tx.update(users).set({ status: "active", role }).where(and(
        eq(users.id, targetUser.id),
        eq(users.status, "pending"),
        eq(users.role, targetUser.role),
      )).returning({ name: users.name, establishment: users.establishment });
      if (!updated) return false;

      await tx.insert(timelineEvents).values({
        text: `Approved ${updated.name} as ${role}`,
        establishment: updated.establishment,
        author: actor.name,
        authorRole: actor.role,
        type: "success",
      });
      return true;
    });

    if (!approved) return res.status(409).json({ message: "User is no longer pending approval or has changed" });
    res.json({ message: "User approved" });
  });

  // Reject user
  app.delete("/api/users/:id/reject", requireAuth, async (req, res) => {
    const actor = req.session.user;
    if (!actor) return res.sendStatus(401);
    const [targetUser] = await db.select().from(users).where(eq(users.id, routeParam(req, "id"))).limit(1);
    if (!targetUser || !canReviewUser(actor, targetUser)) return res.status(404).json({ message: "User not found" });

    await db.update(users).set({ status: 'removed' }).where(eq(users.id, targetUser.id));
    res.json({ message: "User rejected" });
  });

  app.patch("/api/users/:id", requireAuth, async (req: Request, res: Response) => {
    if (!req.session.user) return res.status(401).json({ message: "Not authenticated" });

    const actor = req.session.user;
    const targetId = routeParam(req, "id");

    const [existing] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (!existing || !canAccessEstablishment(actor, existing.establishment)) {
      return res.status(404).json({ message: "User not found" });
    }
    if (!canEditUserProfile(actor, existing)) {
      return res.status(403).json({ message: "You cannot edit this user" });
    }

    const updates: ReturnType<typeof updateUserWithRoleSchema.parse> = canEditUserRoles(actor)
      ? updateUserWithRoleSchema.parse(req.body)
      : updateUserSchema.parse(req.body);
    if (updates.role !== undefined &&
      (actor.id === targetId || !assignableRoles(actor).includes(updates.role))) {
      return res.status(403).json({ message: "You cannot assign this role" });
    }

    if (updates.email && updates.email !== existing.email) {
      const existingEmail = await storage.getUserByEmail(updates.email);
      if (existingEmail) return res.status(400).json({ message: "Email already exists" });
    }

    const user = await storage.updateUser(targetId, updates);
    if (!user) return res.status(404).json({ message: "User not found" });

    res.json(toPublicUser(user));
  });

  app.delete("/api/users/:id", requireAuth, async (req, res) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const [existing] = await db.select().from(users).where(eq(users.id, routeParam(req, "id"))).limit(1);
    if (!existing || !canReviewUser(actor, existing) || existing.id === actor.id) {
      return res.status(404).json({ message: "User not found" });
    }
    await db.update(users).set({ status: "removed" }).where(eq(users.id, existing.id));
    res.json({ message: "User removed" });
  });

  const uploadDir = path.join(process.cwd(), "uploads");
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }

  // Keep the bytes in memory until the signature check passes, so a rejected
  // SVG or HTML file is never written under the uploads directory.
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: AVATAR_MAX_BYTES, files: 1, fields: 0 },
  });

  function receiveAvatar(req: Request, res: Response, next: NextFunction): void {
    upload.single("avatar")(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (err instanceof multer.MulterError) {
        const message = err.code === "LIMIT_FILE_SIZE" ? "Image too large (max 5MB)" : "Only one avatar file is allowed";
        res.status(400).json({ message });
        return;
      }
      next(err);
    });
  }

  app.post("/api/user/avatar", requireAuth, receiveAvatar, async (req: Request, res: Response) => {
    const sessionUser = req.session.user;
    if (!sessionUser) {
      res.status(401).json({ message: "Not authenticated" });
      return;
    }
    emptyBodySchema.parse(req.body ?? {});
    if (!req.file) {
      res.status(400).json({ message: "No file uploaded" });
      return;
    }

    const mimeType = mimeTypeFromImageBytes(req.file.buffer);
    if (mimeType !== "image/jpeg" && mimeType !== "image/png" && mimeType !== "image/webp") {
      res.status(400).json({ message: "Only JPEG, PNG and WebP images are allowed" });
      return;
    }

    try {
      const [existing] = await db.select({ avatarUrl: users.avatarUrl, establishment: users.establishment })
        .from(users)
        .where(eq(users.id, sessionUser.id))
        .limit(1);
      if (!existing) {
        res.status(404).json({ message: "User not found" });
        return;
      }

      const imageId = await insertStoredImage({
        mimeType,
        bytes: req.file.buffer,
        establishment: existing.establishment,
      });
      const fileUrl = imagePublicPath(imageId);

      const [updatedUser] = await db.update(users)
        .set({ avatarUrl: fileUrl })
        .where(eq(users.id, sessionUser.id))
        .returning();

      if (!updatedUser) {
        await deleteStoredImage(imageId);
        res.status(404).json({ message: "User not found" });
        return;
      }

      const previousImageId = storedImageIdFromUrl(existing.avatarUrl);
      if (previousImageId) {
        await deleteStoredImage(previousImageId).catch(() => undefined);
      } else if (existing.avatarUrl?.startsWith("/uploads/")) {
        const previousName = path.basename(existing.avatarUrl);
        await fs.promises.unlink(path.join(uploadDir, previousName)).catch(() => undefined);
      }

      const publicUser = toPublicUser(updatedUser);
      req.session.user = publicUser;

      res.json({ success: true, avatarUrl: fileUrl, user: publicUser });
    } catch (error) {
      console.error("Avatar upload error:", error);
      res.status(500).json({ message: "Error uploading avatar" });
    }
  });

  app.get("/api/images/:id", requireAuth, async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) {
      res.status(401).json({ message: "Not authenticated" });
      return;
    }
    await sendStoredImage(req, res, actor, routeParam(req, "id"));
  });
  
  // ==================== INVENTORY ====================
  app.get("/api/inventory", async (req, res) => {
    const actor = req.session.user;
    if (!actor) return res.sendStatus(401);
    let query = db.select().from(inventory);
    if (!isGlobalUser(actor)) {
      query.where(eq(inventory.establishment, actor.establishment));
    }
    query.orderBy(asc(inventory.name));
    res.json(await query);
  });

  app.post("/api/inventory", async (req, res) => {
    const actor = req.session.user;
    if (!actor) return res.sendStatus(401);
    if (denyUnless(canEditOperations(actor), res, "You cannot edit operations")) return;
    const { establishment: requested, ...data } = createInventorySchema.parse(req.body);
    const establishment = establishmentForCreate(actor, requested);
    try {
      const item = await db.transaction(async (tx) => {
        const [created] = await tx.insert(inventory).values({
          ...data,
          establishment,
          updatedBy: actor.name,
          status: inventoryStatus(Number(data.quantity ?? 0), Number(data.minStock ?? 0)),
        }).returning();
        await tx.insert(inventoryLogs).values({
          itemName: created.name,
          change: Number(created.quantity ?? 0),
          reason: "New Item",
          user: actor.name,
          establishment: created.establishment,
          inventoryItemId: created.id,
        });
        await tx.insert(timelineEvents).values(timelineRow(
          actor, created.establishment, `Added new item: ${created.name}`, "info",
        ));
        return created;
      });

      res.status(201).json(item);
    } catch {
      res.status(500).json({ message: "Failed to create inventory item" });
    }
  });

  app.patch("/api/inventory/:id", async (req, res) => {
    const actor = req.session.user;
    if (!actor) return res.sendStatus(401);
    const id = routeParam(req, "id");
    const [existing] = await db.select().from(inventory).where(eq(inventory.id, id)).limit(1);
    if (!existing || !canAccessEstablishment(actor, existing.establishment)) {
      return res.status(404).json({ message: "Item not found" });
    }
    if (denyUnless(canEditOperations(actor), res, "You cannot edit operations")) return;
    const updates = inventoryPatchSchema.parse(req.body);
    try {
      const item = await db.transaction(async (tx) => {
        const [updated] = await tx.update(inventory).set({
          ...updates,
          lastUpdated: new Date(),
          updatedBy: actor.name,
        }).where(eq(inventory.id, id)).returning();
        if (!updated) {
          throw Object.assign(new Error("Item not found"), { status: 404 });
        }

        if (updates.quantity !== undefined && updates.quantity !== existing.quantity) {
          await tx.insert(inventoryLogs).values({
            itemName: updated.name,
            change: updates.quantity - Number(existing.quantity ?? 0),
            reason: "Adjustment",
            user: actor.name,
            establishment: existing.establishment,
            inventoryItemId: updated.id,
          });
        }

        return syncInventoryStatus(tx, actor, updated);
      });

      res.json(item);
    } catch (error) {
      const status = typeof error === "object" && error !== null && "status" in error
        ? Number((error as { status: number }).status)
        : 500;
      if (status >= 400 && status < 500) {
        const message = error instanceof Error ? error.message : "Failed to update inventory item";
        return res.status(status).json({ message });
      }
      console.error("Inventory update error:", error);
      res.status(500).json({ message: "Failed to update inventory item" });
    }
  });

  app.delete("/api/inventory/:id", async (req, res) => {
    const actor = req.session.user;
    if (!actor) return res.sendStatus(401);
    const id = routeParam(req, "id");
    const [existing] = await db.select().from(inventory).where(eq(inventory.id, id)).limit(1);
    if (!existing || !canAccessEstablishment(actor, existing.establishment)) {
      return res.status(404).json({ message: "Item not found" });
    }
    if (denyUnless(canDeleteInventory(actor), res, "You cannot delete inventory")) return;
    await db.transaction(async (tx) => {
      await tx.delete(inventory).where(eq(inventory.id, id));
      await tx.insert(timelineEvents).values(timelineRow(
        actor, existing.establishment, `Removed item: ${existing.name}`, "info",
      ));
    });
    res.json({ message: "Inventory item deleted" });
  });

  app.post("/api/inventory/:id/waste", async (req, res) => {
    const actor = req.session.user;
    if (!actor) return res.sendStatus(401);
    const id = routeParam(req, "id");
    const [existing] = await db.select().from(inventory).where(eq(inventory.id, id)).limit(1);
    if (!existing || !canAccessEstablishment(actor, existing.establishment)) {
      return res.status(404).json({ message: "Item not found" });
    }
    const { quantity, reason } = wasteInventorySchema.parse(req.body);
    try {
      const item = await db.transaction(async (tx) => {
        const [updated] = await tx.update(inventory).set({
          quantity: sql`${inventory.quantity} - ${quantity}`,
          lastUpdated: new Date(),
          updatedBy: actor.name,
        }).where(and(
          eq(inventory.id, id),
          gte(inventory.quantity, quantity),
        )).returning();
        if (!updated) {
          throw Object.assign(new Error(`Not enough ${existing.name}`), { status: 409 });
        }

        await tx.insert(inventoryLogs).values({
          itemName: updated.name,
          change: -quantity,
          reason,
          cost: wasteCost(quantity, updated.costPerUnit),
          user: actor.name,
          establishment: existing.establishment,
          inventoryItemId: updated.id,
        });

        return syncInventoryStatus(tx, actor, updated);
      });
      res.status(201).json(item);
    } catch (error) {
      const status = typeof error === "object" && error !== null && "status" in error
        ? Number((error as { status: number }).status)
        : 500;
      if (status >= 400 && status < 500) {
        const message = error instanceof Error ? error.message : "Failed to record waste";
        return res.status(status).json({ message });
      }
      console.error("Inventory waste error:", error);
      res.status(500).json({ message: "Failed to record waste" });
    }
  });

  // ==================== INVENTORY LOGS ====================
  // The client cannot write logs. Creates, quantity changes, and sales insert them.
  app.get("/api/inventory-logs", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const page = readListPage(req);
    const logs = await listInventoryLogs(isGlobalUser(actor) ? undefined : actor.establishment, page);
    res.json(logs);
  });

  app.get("/api/waste-report", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const query = wasteReportQuerySchema.parse({
      from: typeof req.query.from === "string" ? req.query.from : undefined,
      to: typeof req.query.to === "string" ? req.query.to : undefined,
    });
    const report = await loadWasteReport({
      establishment: isGlobalUser(actor) ? undefined : actor.establishment,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
    });
    res.json(report);
  });

  // ==================== EQUIPMENT ====================
  app.get("/api/equipment", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const items = isGlobalUser(actor)
      ? await storage.getAllEquipment()
      : await storage.getEquipmentByEstablishment(actor.establishment);
    res.json(items);
  });
  
  app.post("/api/equipment", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    if (denyUnless(canEditOperations(actor), res, "You cannot edit operations")) return;
    const { establishment: requested, ...data } = createEquipmentSchema.parse(req.body);
    const establishment = establishmentForCreate(actor, requested);
    try {
      const item = await storage.createEquipmentItem({ ...data, establishment });
      
      await storage.createTimelineEvent({
        text: `Added new equipment: ${item.name}`,
        establishment: item.establishment,
        author: actor.name,
        authorRole: actor.role,
        type: 'info'
      });
      
      res.status(201).json(item);
    } catch {
      res.status(500).json({ message: "Failed to create equipment item" });
    }
  });
  
  app.patch("/api/equipment/:id", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const equipmentId = routeParam(req, "id");
    await loadEstablishmentResource(actor, equipment, equipmentId, "Item not found");

    const equipmentUpdates = equipmentPatchSchema.parse(req.body);
    const mayUpdateEquipment = canEditOperations(actor)
      || !touchesOtherFields(equipmentUpdates, ["status", "lastIssue"]);
    if (denyUnless(mayUpdateEquipment, res, "You cannot edit operations")) return;
    const item = await storage.updateEquipmentItem(equipmentId, equipmentUpdates);
    if (!item) return res.status(404).json({ message: "Item not found" });

    if (equipmentUpdates.status) {
      const event = {
        Broken: { text: `${item.name} reported BROKEN`, type: "alert", comment: equipmentUpdates.lastIssue },
        Attention: { text: `${item.name} needs attention`, type: "warning" },
        Working: { text: `${item.name} fixed/working`, type: "success" },
      }[equipmentUpdates.status];
      await storage.createTimelineEvent({
        ...event,
        establishment: item.establishment,
        author: actor.name,
        authorRole: actor.role,
      });
    }

    res.json(item);
  });
  
  app.delete("/api/equipment/:id", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const id = routeParam(req, "id");
    const [existing] = await db.select().from(equipment).where(eq(equipment.id, id)).limit(1);
    if (!existing || !canAccessEstablishment(actor, existing.establishment)) {
      return res.status(404).json({ message: "Item not found" });
    }
    if (denyUnless(canEditOperations(actor), res, "You cannot edit operations")) return;
    await db.transaction(async (tx) => {
      await tx.delete(equipment).where(eq(equipment.id, id));
      await tx.insert(timelineEvents).values(timelineRow(
        actor, existing.establishment, `Removed equipment: ${existing.name}`, "info",
      ));
    });
    res.json({ message: "Equipment item deleted" });
  });

  // ==================== CHECKLISTS ====================
  app.get("/api/checklists", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const listType = req.query.listType as string | undefined;
    const items = isGlobalUser(actor)
      ? await storage.getAllChecklistItems(listType)
      : await storage.getChecklistItemsByEstablishment(actor.establishment, listType);
    res.json(items);
  });
  
  app.post("/api/checklists", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    if (denyUnless(canEditOperations(actor), res, "You cannot edit operations")) return;
    const { establishment: requested, ...data } = createChecklistSchema.parse(req.body);
    const establishment = establishmentForCreate(actor, requested);
    try {
      const item = await storage.createChecklistItem({
        ...data,
        establishment,
        ...(data.completed ? { completedBy: actor.name, completedAt: new Date() } : {}),
      });
      
      await storage.createTimelineEvent({
        text: `New ${data.listType} item: ${item.text} (Assigned to ${item.assignedTo})`,
        establishment: item.establishment,
        author: actor.name,
        authorRole: actor.role,
        type: 'info'
      });
      
      res.status(201).json(item);
    } catch {
      res.status(500).json({ message: "Failed to create checklist item" });
    }
  });
  
  app.patch("/api/checklists/:id", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const id = routeParam(req, "id");
    await loadEstablishmentResource(actor, checklistItems, id, "Item not found");
    const updates = checklistPatchSchema.parse(req.body);
    const mayUpdateChecklist = canEditOperations(actor) || !touchesOtherFields(updates, ["completed"]);
    if (denyUnless(mayUpdateChecklist, res, "You cannot edit operations")) return;

    const item = await storage.updateChecklistItem(id, {
      ...updates,
      ...(updates.completed !== undefined ? {
        completedBy: updates.completed ? actor.name : null,
        completedAt: updates.completed ? new Date() : null,
      } : {}),
    });
    if (!item) return res.status(404).json({ message: "Item not found" });
    
    if (updates.completed === true) {
      await storage.createTimelineEvent({
        text: `${item.listType} Checklist: ${item.text} completed`,
        establishment: item.establishment,
        author: actor.name,
        authorRole: actor.role,
        type: 'success'
      });
    }
    
    res.json(item);
  });
  
  app.delete("/api/checklists/:id", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const id = routeParam(req, "id");
    await loadEstablishmentResource(actor, checklistItems, id, "Item not found");
    if (denyUnless(canEditOperations(actor), res, "You cannot edit operations")) return;
    await storage.deleteChecklistItem(id);
    res.json({ message: "Checklist item deleted" });
  });

  // ==================== WEEKLY TASKS ====================
  app.get("/api/tasks", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });

    const storedTasks = isGlobalUser(actor)
      ? await storage.getAllWeeklyTasks()
      : await storage.getWeeklyTasksByEstablishment(actor.establishment);
    // Copied daily-check rows stay in weekly_tasks until F5. The schedule reads this list.
    const tasks = storedTasks.filter((task) => !isDailyCheckNotes(task.notes));

    const historyRows = await listTaskHistory(tasks.map((task) => task.id));
    const historyByTask = new Map<string, typeof historyRows>();
    for (const row of historyRows) {
      const list = historyByTask.get(row.taskId) ?? [];
      list.push(row);
      historyByTask.set(row.taskId, list);
    }
    const tasksWithHistory = tasks.map((task) => ({
      ...task,
      history: historyByTask.get(task.id) ?? [],
    }));

    res.json(tasksWithHistory);
  });
  
  app.post("/api/tasks", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    if (denyUnless(canEditOperations(actor), res, "You cannot edit operations")) return;
    const { establishment: requested, ...data } = createTaskSchema.parse(req.body);
    const establishment = establishmentForCreate(actor, requested);
    try {
      const task = await storage.createWeeklyTask({
        ...data,
        establishment,
        ...(data.completed ? { completedAt: new Date() } : {}),
      });
      
      if (!isDailyCheckNotes(task.notes)) {
        await storage.createTimelineEvent({
          text: `New Weekly Task: ${task.text} (Assigned to ${task.assignedTo})`,
          establishment: task.establishment,
          author: actor.name,
          authorRole: actor.role,
          type: 'info'
        });
      }
      
      res.status(201).json(task);
    } catch {
      res.status(500).json({ message: "Failed to create task" });
    }
  });
  
  app.patch("/api/tasks/:id", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const id = routeParam(req, "id");
    await loadEstablishmentResource(actor, weeklyTasks, id, "Task not found");
    const updates = taskPatchSchema.parse(req.body);
    const mayUpdateTask = canEditOperations(actor) || !touchesOtherFields(updates, ["completed"]);
    if (denyUnless(mayUpdateTask, res, "You cannot edit operations")) return;

    const task = await storage.updateWeeklyTask(id, {
      ...updates,
      ...(updates.completed !== undefined ? { completedAt: updates.completed ? new Date() : null } : {}),
    });
    if (!task) return res.status(404).json({ message: "Task not found" });
    
    res.json(task);
  });
  
  app.delete("/api/tasks/:id", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const id = routeParam(req, "id");
    await loadEstablishmentResource(actor, weeklyTasks, id, "Task not found");
    if (denyUnless(canEditOperations(actor), res, "You cannot edit operations")) return;
    await storage.deleteWeeklyTask(id);
    res.json({ message: "Task deleted" });
  });

  // ==================== DAILY CHECKS ====================
  app.get("/api/daily-checks", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const checkDate = readDailyCheckDate(req);
    const checks = isGlobalUser(actor)
      ? await storage.getAllDailyChecks(checkDate)
      : await storage.getDailyChecksByEstablishment(actor.establishment, checkDate);
    res.json(checks);
  });

  app.post("/api/daily-checks", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const { checklistItemId, date } = createDailyCheckSchema.parse(req.body);
    const item = await loadEstablishmentResource(actor, checklistItems, checklistItemId, "Item not found");

    const existing = await storage.findDailyCheck(checklistItemId, date);
    if (existing) {
      if (!canAccessEstablishment(actor, existing.establishment)) {
        return res.status(404).json({ message: "Item not found" });
      }
      return res.status(200).json(existing);
    }

    try {
      const created = await storage.createDailyCheck({
        checklistItemId,
        userId: actor.id,
        checkDate: date,
        establishment: item.establishment,
        completedAt: new Date(),
      });
      res.status(201).json(created);
    } catch {
      const raced = await storage.findDailyCheck(checklistItemId, date);
      if (raced && canAccessEstablishment(actor, raced.establishment)) {
        return res.status(200).json(raced);
      }
      res.status(500).json({ message: "Failed to save daily check" });
    }
  });

  app.delete("/api/daily-checks/:id", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const id = routeParam(req, "id");
    await loadEstablishmentResource(actor, dailyChecks, id, "Daily check not found");
    await storage.deleteDailyCheck(id);
    res.json({ message: "Daily check deleted" });
  });

  // ==================== TASK COMPLETIONS ====================
  app.post("/api/tasks/:id/complete", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const taskId = routeParam(req, "id");
    await loadEstablishmentResource(actor, weeklyTasks, taskId, "Task not found");
    const { photo } = taskCompletionSchema.parse(req.body);
    const decoded = decodePhotoDataUrl(photo);
    try {
      const [taskRow] = await db.select({ establishment: weeklyTasks.establishment, text: weeklyTasks.text })
        .from(weeklyTasks)
        .where(eq(weeklyTasks.id, taskId))
        .limit(1);
      if (!taskRow) {
        res.status(404).json({ message: "Task not found" });
        return;
      }

      const imageId = await insertStoredImage({
        mimeType: decoded.mimeType,
        bytes: decoded.bytes,
        establishment: taskRow.establishment,
      });
      const photoUrl = imagePublicPath(imageId);

      const completion = await storage.createTaskCompletion({
        taskId,
        completedBy: actor.name,
        photo: photoUrl,
      });
      
      const task = await storage.updateWeeklyTask(taskId, {
        completed: true,
        completedAt: new Date()
      });
      
      if (task) {
        await storage.createTimelineEvent({
          text: `Weekly task completed: ${task.text} by ${actor.name}`,
          establishment: task.establishment,
          author: actor.name,
          authorRole: actor.role,
          type: 'success',
          comment: 'Photo proof attached',
          photo: photoUrl,
        });
      }
      
      res.status(201).json(completion);
    } catch (error) {
      console.error("Task completion error:", error);
      res.status(500).json({ message: "Failed to complete task" });
    }
  });
  
  app.get("/api/tasks/:id/completions", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const id = routeParam(req, "id");
    await loadEstablishmentResource(actor, weeklyTasks, id, "Task not found");
    const completions = await listTaskCompletions(id, readListPage(req));
    res.json(completions);
  });

  // ==================== CHAT ====================
  app.get("/api/chat", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const messages = await listChatMessages(
      isGlobalUser(actor) ? undefined : actor.establishment,
      readListPage(req),
    );
    res.json(messages);
  });

  // Server-sent events for the signed-in user's establishment. No compression:
  // buffering this stream would delay messages and heartbeats.
  app.get("/api/chat/stream", requireAuth, async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });

    req.socket.setTimeout(0);
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");

    const establishment = isGlobalUser(actor) ? undefined : actor.establishment;
    const seen = new Set<string>();
    let replaying = true;
    const pending: Array<Parameters<typeof publishChat>[0]> = [];

    const writeEvent = (message: Parameters<typeof publishChat>[0]) => {
      if (seen.has(message.id) || res.writableEnded) return;
      seen.add(message.id);
      res.write(`id: ${message.id}\n`);
      res.write("event: message\n");
      res.write(`data: ${JSON.stringify(message)}\n\n`);
    };

    const unsubscribe = subscribeChat(establishment, (message) => {
      if (replaying) {
        pending.push(message);
        return;
      }
      writeEvent(message);
    });

    res.flushHeaders();

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(": ping\n\n");
    }, chatHeartbeatMs());

    const close = () => {
      clearInterval(heartbeat);
      unsubscribe();
    };
    req.on("close", close);
    res.on("close", close);

    try {
      const lastEventId = req.get("Last-Event-ID")?.trim();
      if (lastEventId && lastEventId.length <= 80) {
        const missed = await listChatMessagesAfter(establishment, lastEventId);
        for (const message of missed) writeEvent(message);
      }
    } catch (error) {
      console.error("Chat stream catch-up error:", error);
      close();
      res.end();
      return;
    }

    replaying = false;
    for (const message of pending) writeEvent(message);
  });
  
  app.post("/api/chat", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const { establishment: requested, ...data } = createChatMessageSchema.parse(req.body);
    const establishment = establishmentForCreate(actor, requested);
    try {
      const message = await storage.createChatMessage({
        ...data,
        establishment,
        sender: actor.name,
        senderId: actor.id,
        senderRole: actor.role,
      });
      publishChat(message);
      res.status(201).json(message);
    } catch {
      res.status(500).json({ message: "Failed to send message" });
    }
  });

  // ==================== TIMELINE ====================
  // Events are written by the server when something changes. The client only reads them.
  app.get("/api/timeline", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const events = await listTimeline(isGlobalUser(actor) ? undefined : actor.establishment, readListPage(req));
    res.json(events);
  });

  // ==================== MENU ====================
  app.get("/api/menu", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const items = isGlobalUser(actor)
      ? await storage.getAllMenuItems()
      : await storage.getMenuItemsByEstablishment(actor.establishment);
    const grouped = await ingredientsByMenuItem(items.map((item) => item.id));
    res.json(items.map((item) => ({ ...item, ingredients: grouped.get(item.id) ?? [] })));
  });
  
  app.post("/api/menu", requireRole("admin", "manager"), async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const { establishment: requested, ...data } = createMenuItemSchema.parse(req.body);
    const establishment = establishmentForCreate(actor, requested);
    try {
      const item = await storage.createMenuItem({ ...data, establishment });
      
      await storage.createTimelineEvent({
        text: `Menu Item Added: ${item.name}`,
        establishment: item.establishment,
        author: actor.name,
        authorRole: actor.role,
        type: 'info'
      });
      
      res.status(201).json(item);
    } catch {
      res.status(500).json({ message: "Failed to create menu item" });
    }
  });
  
  app.patch("/api/menu/:id", requireAuth, async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const id = routeParam(req, "id");
    await loadEstablishmentResource(actor, menuItems, id, "Menu item not found");
    if (denyUnlessCanManageMenu(actor, res, "Only managers can update menu items")) return;
    const updates = menuPatchSchema.parse(req.body);
    
    const item = await storage.updateMenuItem(id, updates);
    if (!item) return res.status(404).json({ message: "Menu item not found" });
    res.json(item);
  });
  
  app.delete("/api/menu/:id", requireAuth, async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const id = routeParam(req, "id");
    const [existing] = await db.select().from(menuItems).where(eq(menuItems.id, id)).limit(1);
    if (!existing || !canAccessEstablishment(actor, existing.establishment)) {
      return res.status(404).json({ message: "Menu item not found" });
    }
    if (denyUnlessCanManageMenu(actor, res, "Only managers can delete menu items")) return;
    await db.transaction(async (tx) => {
      await tx.delete(menuItems).where(eq(menuItems.id, id));
      await tx.insert(timelineEvents).values(timelineRow(
        actor, existing.establishment, `Removed menu item: ${existing.name}`, "info",
      ));
    });
    res.json({ message: "Menu item deleted" });
  });

  // ==================== INGREDIENTS ====================
  app.post("/api/menu/:menuItemId/ingredients", requireAuth, async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const menuItemId = routeParam(req, "menuItemId");
    const menu = await loadEstablishmentResource(actor, menuItems, menuItemId, "Menu item not found");
    if (denyUnlessCanManageMenu(actor, res, "Only managers can add ingredients")) return;

    const data = createIngredientSchema.parse(req.body);
    if (!(await isLocalInventoryReference(data.inventoryItemId, menu.establishment))) {
      return res.status(404).json({ message: "Inventory item not found" });
    }
    const ingredient = await storage.createIngredient({ ...data, menuItemId });
    res.status(201).json(ingredient);
  });
  
  app.patch("/api/ingredients/:id", requireAuth, async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const id = routeParam(req, "id");
    const resource = await loadIngredientResource(actor, id);
    if (denyUnlessCanManageMenu(actor, res, "Only managers can update ingredients")) return;

    const updates = ingredientPatchSchema.parse(req.body);
    if (!(await isLocalInventoryReference(updates.inventoryItemId, resource.establishment))) {
      return res.status(404).json({ message: "Inventory item not found" });
    }
    const ingredient = await storage.updateIngredient(id, updates);
    if (!ingredient) return res.status(404).json({ message: "Ingredient not found" });
    res.json(ingredient);
  });
  
  app.delete("/api/ingredients/:id", requireAuth, async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });
    const id = routeParam(req, "id");
    await loadIngredientResource(actor, id);
    if (denyUnlessCanManageMenu(actor, res, "Only managers can delete ingredients")) return;
    await storage.deleteIngredient(id);
    res.json({ message: "Ingredient deleted" });
  });

  // ==================== NOTIFICATIONS ====================
  app.get("/api/notifications", async (req: Request, res: Response) => {
    if (!req.session.user) return res.status(401).json({ message: "Not authenticated" });
    const rows = await listNotifications(req.session.user.id, readListPage(req));
    res.json(rows);
  });
  
  app.get("/api/notifications/count", async (req: Request, res: Response) => {
    if (!req.session.user) return res.status(401).json({ message: "Not authenticated" });
    const count = await storage.getUnreadNotificationCount(req.session.user.id);
    res.json({ count });
  });
  
  app.post("/api/notifications/:id/read", async (req: Request, res: Response) => {
    if (!req.session.user) return res.status(401).json({ message: "Not authenticated" });
    validateEmptyBody(req);
    const notification = await storage.markNotificationAsRead(routeParam(req, "id"), req.session.user.id);
    if (!notification) return res.status(404).json({ message: "Notification not found" });
    res.json(notification);
  });
  
  app.post("/api/notifications/read-all", async (req: Request, res: Response) => {
    if (!req.session.user) return res.status(401).json({ message: "Not authenticated" });
    validateEmptyBody(req);
    await storage.markAllNotificationsAsRead(req.session.user.id);
    res.json({ message: "All notifications marked as read" });
  });

  // ==================== ADMIN & DB STATUS ====================
  // Create user directly (Admin only)
  app.post("/api/users/create", requireSystemAdmin, async (req: Request, res: Response) => {
    if (!req.session.user) {
      return res.status(401).json({ message: "Not authenticated" });
    }
    
    const input = adminCreateUserSchema.parse(req.body);
    try {
      const existingUser = await storage.getUserByUsername(input.username);
      const existingEmail = await storage.getUserByEmail(input.email);
      
      if (existingUser) return res.status(400).json({ message: "Username already exists" });
      if (existingEmail) return res.status(400).json({ message: "Email already exists" });
      
      const hashedPassword = await bcrypt.hash(input.password, SALT_ROUNDS);
      
      const user = await storage.createUser({
        username: input.username,
        email: input.email,
        name: input.name,
        password: hashedPassword,
        role: input.role,
        establishment: input.establishment,
        status: 'active',
        isSystemAdmin: false,
      });
      
      await storage.createTimelineEvent({
        text: `User created by Admin: ${user.name} as ${user.role}`,
        establishment: user.establishment,
        author: req.session.user.name,
        authorRole: 'admin',
        type: 'success'
      });
      
      res.status(201).json(toPublicUser(user));
    } catch (error) {
      console.error("User creation error:", error);
      res.status(500).json({ message: "Failed to create user" });
    }
  });

  // Admin Seed
  app.post("/api/admin/seed", requireSystemAdmin, async (req: Request, res: Response) => {
    validateEmptyBody(req);
    try {
      const { bootstrapSystemAdmin } = await import('./bootstrap');
      await bootstrapSystemAdmin();
      res.json({ message: "Seeding completed successfully" });
    } catch (error) {
      console.error("Seeding error:", error);
      res.status(500).json({ message: "Failed to seed data" });
    }
  });

  // DB Status
  app.get("/api/admin/db-status", requireSystemAdmin, async (_req: Request, res: Response) => {
    try {
      const [inventoryRows, equipmentRows, userRows, checklistRows, taskRows, menuRows] = await Promise.all([
        db.select({ value: count() }).from(inventory),
        db.select({ value: count() }).from(equipment),
        db.select({ value: count() }).from(users),
        db.select({ value: count() }).from(checklistItems),
        db.select({ value: count() }).from(weeklyTasks),
        db.select({ value: count() }).from(menuItems),
      ]);
      const asCount = (rows: { value: number }[]) => Number(rows[0]?.value ?? 0);

      res.json({
        inventory: asCount(inventoryRows),
        equipment: asCount(equipmentRows),
        users: asCount(userRows),
        checklists: asCount(checklistRows),
        tasks: asCount(taskRows),
        menu: asCount(menuRows),
        environment: process.env.NODE_ENV || 'development'
      });
    } catch (error) {
      console.error("DB status error:", error);
      res.status(500).json({ message: "Failed to get database status" });
    }
  });
 
 
  // ==================== SALES & STOCK DEDUCTION ====================
  app.get("/api/sales", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });

    const conditions = [];
    if (!isGlobalUser(actor)) conditions.push(eq(sales.establishment, actor.establishment));
    if (typeof req.query.from === "string" && !Number.isNaN(Date.parse(req.query.from))) {
      conditions.push(gte(sales.date, new Date(req.query.from)));
    }
    if (typeof req.query.to === "string" && !Number.isNaN(Date.parse(req.query.to))) {
      conditions.push(lte(sales.date, new Date(req.query.to)));
    }

    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const salesHistory = await db.select().from(sales)
      .where(where)
      .orderBy(desc(sales.date))
      .limit(500);

    // Stored timestamps are timestamptz. Group on the Denver calendar day.
    const saleDay = sql<string>`to_char(${sales.date} AT TIME ZONE 'America/Denver', 'YYYY-MM-DD')`;
    const grouped = await db.select({
      date: saleDay,
      menuItemId: sales.menuItemId,
      quantity: sql<number>`sum(${sales.quantitySold})::int`,
    }).from(sales)
      .where(where)
      .groupBy(saleDay, sales.menuItemId)
      .orderBy(saleDay);

    const totals = new Map<string, number>();
    const dailyByItem = grouped.map((row) => {
      const quantity = Number(row.quantity);
      totals.set(row.date, (totals.get(row.date) ?? 0) + quantity);
      return { date: row.date, menuItemId: row.menuItemId, quantity };
    });

    res.json({
      sales: salesHistory,
      daily: Array.from(totals.entries()).map(([date, quantity]) => ({ date, quantity })),
      dailyByItem,
    });
  });

  app.post("/api/sales", async (req: Request, res: Response) => {
    const actor = req.session.user;
    if (!actor) return res.status(401).json({ message: "Not authenticated" });

    const lines = saleRequestSchema.parse(req.body);
    try {
      const created = await db.transaction(async (tx) => {
        const recorded = [];
        for (const line of lines) {
          const [menu] = await tx.select().from(menuItems).where(eq(menuItems.id, line.menuItemId)).limit(1);
          if (!menu || !canAccessEstablishment(actor, menu.establishment)) {
            const error = new Error("Menu item not found") as Error & { statusCode: number };
            error.statusCode = 404;
            throw error;
          }

          const recipe = await tx.select().from(ingredients).where(eq(ingredients.menuItemId, menu.id));
          for (const ingredient of recipe) {
            if (!ingredient.inventoryItemId) continue;
            const [item] = await tx.select().from(inventory)
              .where(and(eq(inventory.id, ingredient.inventoryItemId), eq(inventory.establishment, menu.establishment)))
              .limit(1);
            if (!item) {
              const error = new Error(`Missing inventory for ${ingredient.name}`) as Error & { statusCode: number };
              error.statusCode = 400;
              throw error;
            }
            const used = convertQuantity(ingredient.quantity * line.quantitySold, ingredient.unit, item.unit ?? "units");
            if (used === undefined) {
              const error = new Error(`Cannot convert ${ingredient.unit} to ${item.unit ?? "units"}`) as Error & { statusCode: number };
              error.statusCode = 400;
              throw error;
            }
            const [updated] = await tx.update(inventory).set({
              quantity: sql`${inventory.quantity} - ${used}`,
              lastUpdated: new Date(),
              updatedBy: actor.name,
            }).where(and(
              eq(inventory.id, item.id),
              gte(inventory.quantity, used),
            )).returning();
            if (!updated) {
              const error = new Error(`Not enough ${item.name}`) as Error & { statusCode: number };
              error.statusCode = 409;
              throw error;
            }
            await tx.insert(inventoryLogs).values({
              itemName: item.name,
              change: -used,
              reason: "Sale",
              user: actor.name,
              establishment: item.establishment,
              inventoryItemId: item.id,
            });
            await syncInventoryStatus(tx, actor, updated);
          }

          const [sale] = await tx.insert(sales).values({
            menuItemId: menu.id,
            quantitySold: line.quantitySold,
            establishment: menu.establishment,
          }).returning();
          recorded.push(sale);
        }
        return recorded;
      });

      res.status(201).json({ sales: created });
    } catch (error) {
      const statusCode = typeof error === "object" && error !== null && "statusCode" in error
        ? Number((error as { statusCode: number }).statusCode)
        : 500;
      if (statusCode >= 400 && statusCode < 500) {
        const message = error instanceof Error ? error.message : "Failed to record sale";
        return res.status(statusCode).json({ message });
      }
      console.error(error);
      res.status(500).json({ message: "Failed to record sale" });
    }
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ message: "Not found" });
  });
}