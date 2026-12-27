interface AccessUser {
  role: string;
  isSystemAdmin?: boolean;
}

/**
 * System administrator flag. Exclusive to creating users directly,
 * seeding, reading database status, and editing `isSystemAdmin` accounts.
 * An `admin` role without this flag is not a system administrator.
 */
export function isSystemAdminUser(user: { isSystemAdmin?: boolean } | undefined): boolean {
  return user?.isSystemAdmin === true;
}

/**
 * Global account: `admin` role or system administrator.
 * Sees every establishment and may manage the menu and operations.
 * Broader than `isSystemAdminUser`.
 */
export function isGlobalUser(user: AccessUser | undefined): boolean {
  return isSystemAdminUser(user) || user?.role === "admin";
}

export const ESTABLISHMENTS = ["Bison Den", "Trailblazer Café"] as const;
export const GLOBAL_ESTABLISHMENT = "Global";

export type Establishment = typeof ESTABLISHMENTS[number];

export const UNITS = [
  "units",
  "box",
  "pack",
  "jar",
  "can",
  "btl",
  "bag",
  "case",
  "grams",
  "g",
  "kilograms",
  "kg",
  "oz",
  "lb",
  "milliliters",
  "ml",
  "liters",
  "L",
  "gal",
  "qt",
  "pt",
  "fl oz",
  "cups",
  "cup",
  "bowls",
  "tablespoons",
  "pieces",
] as const;

export type Unit = typeof UNITS[number];
const unitSet: ReadonlySet<string> = new Set(UNITS);

export function isUnit(value: unknown): value is Unit {
  return typeof value === "string" && unitSet.has(value);
}

export const USER_ROLES = ["admin", "manager", "supervisor", "lead", "employee"] as const;
export type UserRole = typeof USER_ROLES[number];

interface UserAccess {
  role: string;
  establishment: string;
  isSystemAdmin?: boolean;
}

export const ROLE_RANK: Record<string, number> = {
  admin: 5,
  manager: 4,
  supervisor: 3,
  lead: 2,
  employee: 1,
};

export function hasLowerRank(actorRole: string, targetRole: string): boolean {
  const actorRank = ROLE_RANK[actorRole];
  const targetRank = ROLE_RANK[targetRole];
  if (actorRank === undefined || targetRank === undefined) return false;
  return targetRank < actorRank;
}

export function assignableRoles(actor: Pick<UserAccess, "role" | "isSystemAdmin"> | undefined): UserRole[] {
  if (!actor) return [];
  return USER_ROLES.filter((role) => isSystemAdminUser(actor) || hasLowerRank(actor.role, role));
}

/** Managers and global accounts may list users with contact details and assign roles. */
export function canManageUsers(user: AccessUser | undefined): boolean {
  return isGlobalUser(user) || user?.role === "manager";
}

export function canEditUserRoles(actor: Pick<UserAccess, "role" | "isSystemAdmin"> | undefined): boolean {
  return canManageUsers(actor);
}

/** Managers and global accounts may create, edit, and delete menu items and ingredients. */
export function canManageMenu(user: AccessUser | undefined): boolean {
  return isGlobalUser(user) || user?.role === "manager";
}

/** Managers, leads, and global accounts may edit inventory, equipment, schedules, and checklists. */
export function canEditOperations(user: AccessUser | undefined): boolean {
  return isGlobalUser(user) || user?.role === "manager" || user?.role === "lead";
}

/** Managers and global accounts may delete inventory items. Leads may edit stock but not delete it. */
export function canDeleteInventory(user: AccessUser | undefined): boolean {
  return isGlobalUser(user) || user?.role === "manager";
}

export function canEditUserProfile(actor: UserAccess, target: UserAccess): boolean {
  if (target.isSystemAdmin && !isSystemAdminUser(actor)) return false;
  return isGlobalUser(actor) || (
    actor.establishment === target.establishment && hasLowerRank(actor.role, target.role)
  );
}

export function canAccessEstablishment(
  user: { role: string; isSystemAdmin?: boolean; establishment: string },
  establishment: string,
): boolean {
  return isGlobalUser(user) || user.establishment === establishment;
}

/** Convert a recipe amount into the inventory item's unit. Undefined means the units are incompatible. */
export function convertQuantity(quantity: number, fromUnit: string, toUnit: string): number | undefined {
  if (fromUnit === toUnit && isUnit(fromUnit)) return quantity;

  const from = unitBase(fromUnit);
  const to = unitBase(toUnit);
  if (!from || !to || from.base !== to.base) return undefined;
  return (quantity * from.factor) / to.factor;
}

function unitBase(unit: string): { base: string; factor: number } | undefined {
  switch (unit.trim().toLowerCase()) {
    case "g":
    case "gram":
    case "grams":
      return { base: "g", factor: 1 };
    case "kg":
    case "kilogram":
    case "kilograms":
      return { base: "g", factor: 1000 };
    case "oz":
      return { base: "g", factor: 28.3495 };
    case "lb":
      return { base: "g", factor: 453.59237 };
    case "ml":
    case "milliliter":
    case "milliliters":
      return { base: "ml", factor: 1 };
    case "l":
    case "liter":
    case "liters":
      return { base: "ml", factor: 1000 };
    case "cup":
    case "cups":
      return { base: "ml", factor: 240 };
    case "tablespoon":
    case "tablespoons":
      return { base: "ml", factor: 15 };
    case "gal":
      return { base: "ml", factor: 3785.411784 };
    case "qt":
      return { base: "ml", factor: 946.352946 };
    case "pt":
      return { base: "ml", factor: 473.176473 };
    case "fl oz":
      return { base: "ml", factor: 29.5735295625 };
    case "piece":
    case "pieces":
    case "unit":
    case "units":
    case "bowl":
    case "bowls":
      return { base: "piece", factor: 1 };
    default:
      return undefined;
  }
}
