import { describe, expect, it } from "vitest";
import {
  canDeleteInventory,
  canEditOperations,
  canManageMenu,
  canManageUsers,
  isGlobalUser,
  isSystemAdminUser,
} from "@shared/access";

const employee = { role: "employee", isSystemAdmin: false };
const lead = { role: "lead", isSystemAdmin: false };
const supervisor = { role: "supervisor", isSystemAdmin: false };
const manager = { role: "manager", isSystemAdmin: false };
const admin = { role: "admin", isSystemAdmin: false };
const systemAdmin = { role: "admin", isSystemAdmin: true };
const systemAdminEmployee = { role: "employee", isSystemAdmin: true };

describe("shared access helpers", () => {
  it("treats only the isSystemAdmin flag as a system administrator", () => {
    expect(isSystemAdminUser(systemAdmin)).toBe(true);
    expect(isSystemAdminUser(systemAdminEmployee)).toBe(true);
    expect(isSystemAdminUser(admin)).toBe(false);
    expect(isSystemAdminUser(manager)).toBe(false);
    expect(isSystemAdminUser(undefined)).toBe(false);
  });

  it("treats the admin role and the system-admin flag as global accounts", () => {
    expect(isGlobalUser(admin)).toBe(true);
    expect(isGlobalUser(systemAdmin)).toBe(true);
    expect(isGlobalUser(systemAdminEmployee)).toBe(true);
    expect(isGlobalUser(manager)).toBe(false);
    expect(isGlobalUser(employee)).toBe(false);
  });

  it("lets managers and global accounts manage users and the menu", () => {
    for (const user of [manager, admin, systemAdmin]) {
      expect(canManageUsers(user)).toBe(true);
      expect(canManageMenu(user)).toBe(true);
    }
    for (const user of [employee, lead, supervisor]) {
      expect(canManageUsers(user)).toBe(false);
      expect(canManageMenu(user)).toBe(false);
    }
  });

  it("lets managers, leads, and global accounts edit operations", () => {
    for (const user of [lead, manager, admin, systemAdmin]) {
      expect(canEditOperations(user)).toBe(true);
    }
    expect(canEditOperations(supervisor)).toBe(false);
    expect(canEditOperations(employee)).toBe(false);
  });

  it("lets managers and global accounts delete inventory, but not leads", () => {
    for (const user of [manager, admin, systemAdmin]) {
      expect(canDeleteInventory(user)).toBe(true);
    }
    expect(canDeleteInventory(lead)).toBe(false);
    expect(canDeleteInventory(employee)).toBe(false);
  });
});
