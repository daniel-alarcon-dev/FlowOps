import type { z } from "zod";
import type { UserRole } from "@shared/access";
import type { ChatMessage, DailyCheck, Ingredient, Inventory, InventoryLog, MenuItem, TimelineEvent } from "@shared/schema";
import type { WasteReport } from "@shared/inventory";
import type {
  adminCreateUserSchema,
  checklistPatchSchema,
  createChatMessageSchema,
  createChecklistSchema,
  createDailyCheckSchema,
  createEquipmentSchema,
  createIngredientSchema,
  createInventorySchema,
  createMenuItemSchema,
  createTaskSchema,
  equipmentPatchSchema,
  ingredientPatchSchema,
  inventoryPatchSchema,
  menuPatchSchema,
  registerUserSchema,
  taskPatchSchema,
  updateUserWithRoleSchema,
  wasteInventorySchema,
} from "@shared/requests";
import type { User } from "./store";

const API_BASE = '/api';
export const LIST_PAGE_SIZE = 50;

function listQuery(before?: string): string {
  const params = new URLSearchParams({ limit: String(LIST_PAGE_SIZE) });
  if (before) params.set("before", before);
  return params.toString();
}

async function fetchAPI(endpoint: string, options?: RequestInit) {
  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
    credentials: 'include',
  });

  if (response.status === 401 && !endpoint.startsWith("/auth/login") && !endpoint.startsWith("/auth/register")) {
    window.dispatchEvent(new Event("flowops:unauthorized"));
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: 'Request failed' }));
    throw new Error(error.message || 'Request failed');
  }

  return response.json();
}

export const api = {
  auth: {
    login: (usernameOrEmail: string, password: string) =>
      fetchAPI('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ usernameOrEmail, password }),
      }),
    register: (userData: z.input<typeof registerUserSchema>) =>
      fetchAPI('/auth/register', {
        method: 'POST',
        body: JSON.stringify(userData),
      }),
    logout: () =>
      fetchAPI('/auth/logout', { method: 'POST' }),
    me: () =>
      fetchAPI('/auth/me'),
  },

  users: {
    getAll: (): Promise<User[]> => fetchAPI('/users'),
    getPending: (): Promise<User[]> => fetchAPI('/users/pending'),
    approve: (id: string, role: UserRole) =>
      fetchAPI(`/users/${id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ role }),
      }),
    reject: (id: string) =>
      fetchAPI(`/users/${id}/reject`, { method: 'DELETE' }),
    update: (id: string, updates: z.input<typeof updateUserWithRoleSchema>) =>
      fetchAPI(`/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      }),
    remove: (id: string) =>
      fetchAPI(`/users/${id}`, { method: 'DELETE' }),
  },

  inventory: {
    getAll: () => fetchAPI('/inventory'),
    create: (data: z.input<typeof createInventorySchema>): Promise<Pick<Inventory, "id" | "name" | "quantity">> =>
      fetchAPI('/inventory', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (id: string, updates: z.input<typeof inventoryPatchSchema>) =>
      fetchAPI(`/inventory/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      }),
    delete: (id: string) =>
      fetchAPI(`/inventory/${id}`, { method: 'DELETE' }),
    waste: (id: string, data: z.input<typeof wasteInventorySchema>): Promise<Inventory> =>
      fetchAPI(`/inventory/${id}/waste`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  },

  equipment: {
    getAll: () => fetchAPI('/equipment'),
    create: (data: z.input<typeof createEquipmentSchema>) =>
      fetchAPI('/equipment', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (id: string, updates: z.input<typeof equipmentPatchSchema>) =>
      fetchAPI(`/equipment/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      }),
    delete: (id: string) =>
      fetchAPI(`/equipment/${id}`, { method: 'DELETE' }),
  },

  checklists: {
    getByType: (listType?: string) =>
      fetchAPI(`/checklists${listType ? `?listType=${listType}` : ''}`),
    create: (data: z.input<typeof createChecklistSchema>) =>
      fetchAPI('/checklists', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (id: string, updates: z.input<typeof checklistPatchSchema>) =>
      fetchAPI(`/checklists/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      }),
    delete: (id: string) =>
      fetchAPI(`/checklists/${id}`, { method: 'DELETE' }),
  },

  tasks: {
    getAll: () => fetchAPI('/tasks'),
    create: (data: z.input<typeof createTaskSchema>) =>
      fetchAPI('/tasks', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (id: string, updates: z.input<typeof taskPatchSchema>) =>
      fetchAPI(`/tasks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      }),
    delete: (id: string) =>
      fetchAPI(`/tasks/${id}`, { method: 'DELETE' }),
    complete: (id: string, photo: string) =>
      fetchAPI(`/tasks/${id}/complete`, {
        method: 'POST',
        body: JSON.stringify({ photo }),
      }),
    getCompletions: (id: string) =>
      fetchAPI(`/tasks/${id}/completions`),
  },

  dailyChecks: {
    getAll: (date?: string): Promise<DailyCheck[]> =>
      fetchAPI(`/daily-checks${date ? `?date=${encodeURIComponent(date)}` : ''}`),
    create: (data: z.input<typeof createDailyCheckSchema>): Promise<DailyCheck> =>
      fetchAPI('/daily-checks', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    delete: (id: string) =>
      fetchAPI(`/daily-checks/${id}`, { method: 'DELETE' }),
  },

  chat: {
    getPage: (before?: string): Promise<ChatMessage[]> =>
      fetchAPI(`/chat?${listQuery(before)}`),
    send: (data: z.input<typeof createChatMessageSchema>): Promise<ChatMessage> =>
      fetchAPI('/chat', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  },

  wasteReport: {
    get: (): Promise<WasteReport> => fetchAPI('/waste-report'),
  },

  timeline: {
    getPage: (before?: string): Promise<TimelineEvent[]> =>
      fetchAPI(`/timeline?${listQuery(before)}`),
  },

  inventoryLogs: {
    getPage: (before?: string): Promise<InventoryLog[]> =>
      fetchAPI(`/inventory-logs?${listQuery(before)}`),
  },

  menu: {
    getAll: (): Promise<Array<MenuItem & { ingredients: Ingredient[] }>> => fetchAPI('/menu'),
    create: (data: z.input<typeof createMenuItemSchema>) =>
      fetchAPI('/menu', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (id: string, updates: z.input<typeof menuPatchSchema>) =>
      fetchAPI(`/menu/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      }),
    delete: (id: string) =>
      fetchAPI(`/menu/${id}`, { method: 'DELETE' }),
    addIngredient: (id: string, data: z.input<typeof createIngredientSchema>) =>
      fetchAPI(`/menu/${id}/ingredients`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    updateIngredient: (id: string, data: z.input<typeof ingredientPatchSchema>) =>
      fetchAPI(`/ingredients/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      }),
    deleteIngredient: (id: string) =>
      fetchAPI(`/ingredients/${id}`, { method: 'DELETE' }),
  },

  notifications: {
    getAll: () => fetchAPI('/notifications'),
    getCount: () => fetchAPI('/notifications/count'),
    markAsRead: (id: string) =>
      fetchAPI(`/notifications/${id}/read`, { method: 'POST' }),
    markAllAsRead: () =>
      fetchAPI('/notifications/read-all', { method: 'POST' }),
  },

  admin: {
    createUser: (data: z.input<typeof adminCreateUserSchema>) =>
      fetchAPI('/users/create', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
  },
};
