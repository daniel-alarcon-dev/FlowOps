import type { z } from "zod";
import type { saleRequestSchema } from "@shared/requests";
import type { ChatMessage } from "@shared/schema";
import type { UserRole } from "@shared/access";
import type { WasteReport } from "@shared/inventory";
import { useEffect } from "react";
import { useInfiniteQuery, useQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { api, LIST_PAGE_SIZE } from './api';

export interface SalesDailyTotal {
  date: string;
  quantity: number;
}

export interface SalesDailyItem extends SalesDailyTotal {
  menuItemId: string | null;
}

export interface SalesReport {
  sales: Array<{
    id: string;
    menuItemId: string | null;
    quantitySold: number;
    date: string;
    establishment: string;
  }>;
  daily: SalesDailyTotal[];
  dailyByItem: SalesDailyItem[];
}

export function useCurrentUser() {
  return useQuery({
    queryKey: ['currentUser'],
    queryFn: api.auth.me,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
}

export function useUsers() {
  return useQuery({
    queryKey: ['users'],
    queryFn: api.users.getAll,
  });
}

export function usePendingUsers(enabled: boolean = true) {
  return useQuery({
    queryKey: ['users', 'pending'],
    queryFn: api.users.getPending,
    enabled,
    refetchInterval: 10000,
  });
}

export function useApproveUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, role }: { id: string; role: UserRole }) =>
      api.users.approve(id, role),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['users', 'pending'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
    },
  });
}

export function useRejectUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.users.reject(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['users', 'pending'] });
    },
  });
}

export function useUpdateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: Parameters<typeof api.users.update>[1] }) =>
      api.users.update(id, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
    },
  });
}

export function useRemoveUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.users.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
    },
  });
}

export function useInventory() {
  return useQuery({
    queryKey: ['inventory'],
    queryFn: api.inventory.getAll,
  });
}

export function useCreateInventory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.inventory.create,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-logs'] });
    },
  });
}

export function useUpdateInventory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: Parameters<typeof api.inventory.update>[1] }) =>
      api.inventory.update(id, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-logs'] });
    },
  });
}

export function useWasteInventory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof api.inventory.waste>[1] }) =>
      api.inventory.waste(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-logs'] });
      queryClient.invalidateQueries({ queryKey: ['waste-report'] });
    },
  });
}

export function useDeleteInventory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.inventory.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-logs'] });
    },
  });
}

export function useEquipment() {
  return useQuery({
    queryKey: ['equipment'],
    queryFn: api.equipment.getAll,
  });
}

export function useCreateEquipment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.equipment.create,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['equipment'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
    },
  });
}

export function useUpdateEquipment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: Parameters<typeof api.equipment.update>[1] }) =>
      api.equipment.update(id, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['equipment'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
    },
  });
}

export function useDeleteEquipment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.equipment.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['equipment'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
    },
  });
}

export function useChecklists(listType?: string) {
  return useQuery({
    queryKey: ['checklists', listType],
    queryFn: () => api.checklists.getByType(listType),
  });
}

export function useCreateChecklist() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.checklists.create,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['checklists'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
    },
  });
}

export function useUpdateChecklist() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: Parameters<typeof api.checklists.update>[1] }) =>
      api.checklists.update(id, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['checklists'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
    },
  });
}

export function useDeleteChecklist() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.checklists.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['checklists'] });
    },
  });
}

export function useTasks() {
  return useQuery({
    queryKey: ['tasks'],
    queryFn: api.tasks.getAll,
  });
}

export function useCreateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.tasks.create,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
    },
  });
}

export function useUpdateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: Parameters<typeof api.tasks.update>[1] }) =>
      api.tasks.update(id, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}

export function useDeleteTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.tasks.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}

export function useDailyChecks(date?: string) {
  return useQuery({
    queryKey: ['daily-checks', date],
    queryFn: () => api.dailyChecks.getAll(date),
  });
}

export function useCreateDailyCheck() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.dailyChecks.create,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['daily-checks'] });
    },
  });
}

export function useDeleteDailyCheck() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.dailyChecks.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['daily-checks'] });
    },
  });
}

export function useCompleteTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, photo }: { id: string; photo: string }) => 
      api.tasks.complete(id, photo),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
    },
  });
}

export function useTaskCompletions(id: string) {
  return useQuery({
    queryKey: ['tasks', id, 'completions'],
    queryFn: () => api.tasks.getCompletions(id),
    enabled: !!id,
  });
}

function appendChatMessage(
  current: InfiniteData<ChatMessage[]> | undefined,
  message: ChatMessage,
): InfiniteData<ChatMessage[]> | undefined {
  if (!current) return current;
  if (current.pages.some((page) => page.some((row) => row.id === message.id))) {
    return current;
  }
  const pages = current.pages.map((page) => [...page]);
  if (pages.length === 0) {
    return { ...current, pages: [[message]] };
  }
  pages[0] = [...pages[0], message];
  return { ...current, pages };
}

export function useChat() {
  return useInfiniteQuery({
    queryKey: ['chat'],
    queryFn: ({ pageParam }) => api.chat.getPage(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) =>
      // Live messages are appended to the newest page, so it can grow past the page size.
      lastPage.length >= LIST_PAGE_SIZE ? lastPage[0]?.id : undefined,
  });
}

export function useChatMessages(): ChatMessage[] {
  const chat = useChat();
  return [...(chat.data?.pages ?? [])].reverse().flat();
}

export function useChatStream(enabled: boolean) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    let source: EventSource | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      source = new EventSource('/api/chat/stream', { withCredentials: true });
      source.addEventListener('open', () => {
        // Recover messages sent while the stream was down.
        void queryClient.invalidateQueries({ queryKey: ['chat'] });
      });
      source.addEventListener('message', (event) => {
        try {
          const message = JSON.parse(event.data) as ChatMessage;
          queryClient.setQueryData<InfiniteData<ChatMessage[]>>(['chat'], (current) =>
            appendChatMessage(current, message),
          );
        } catch {
          // Ignore a malformed event and keep the stream open.
        }
      });
      source.addEventListener('error', () => {
        // The browser retries on its own unless the server rejected the stream (e.g. a 502).
        if (source?.readyState !== EventSource.CLOSED) return;
        void api.auth.me().catch(() => undefined); // a 401 redirects to login
        clearTimeout(retryTimer);
        retryTimer = setTimeout(connect, 5_000);
      });
    };

    connect();
    return () => {
      clearTimeout(retryTimer);
      source?.close();
    };
  }, [enabled, queryClient]);
}

export function useSendMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.chat.send,
    onSuccess: (message) => {
      queryClient.setQueryData<InfiniteData<ChatMessage[]>>(['chat'], (current) =>
        appendChatMessage(current, message),
      );
    },
  });
}

export function useWasteReport() {
  return useQuery<WasteReport>({
    queryKey: ['waste-report'],
    queryFn: api.wasteReport.get,
  });
}

export function useTimeline() {
  return useInfiniteQuery({
    queryKey: ['timeline'],
    queryFn: ({ pageParam }) => api.timeline.getPage(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) =>
      lastPage.length === LIST_PAGE_SIZE ? lastPage[lastPage.length - 1]?.id : undefined,
  });
}

export function useMenu() {
  return useQuery({
    queryKey: ['menu'],
    queryFn: api.menu.getAll,
  });
}

export function useCreateMenuItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.menu.create,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['menu'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
    },
  });
}

export function useUpdateMenuItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: Parameters<typeof api.menu.update>[1] }) =>
      api.menu.update(id, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['menu'] });
    },
  });
}

export function useDeleteMenuItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.menu.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['menu'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
    },
  });
}

export function useAddIngredient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof api.menu.addIngredient>[1] }) =>
      api.menu.addIngredient(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['menu'] });
    },
  });
}

export function useUpdateIngredient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof api.menu.updateIngredient>[1] }) =>
      api.menu.updateIngredient(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['menu'] });
    },
  });
}

export function useDeleteIngredient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.menu.deleteIngredient(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['menu'] });
    },
  });
}

export function useNotifications() {
  return useQuery({
    queryKey: ['notifications'],
    queryFn: api.notifications.getAll,
  });
}

export function useNotificationCount() {
  return useQuery({
    queryKey: ['notifications', 'count'],
    queryFn: api.notifications.getCount,
    refetchInterval: 30000,
  });
}

export function useMarkNotificationAsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.notifications.markAsRead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      queryClient.invalidateQueries({ queryKey: ['notifications', 'count'] });
    },
  });
}

export function useMarkAllNotificationsAsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.notifications.markAllAsRead(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      queryClient.invalidateQueries({ queryKey: ['notifications', 'count'] });
    },
  });
}

export function useCreateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.admin.createUser,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
    },
  });
}

export function useSales() {
  return useQuery<SalesReport>({
    queryKey: ['sales'],
    queryFn: async () => {
      const res = await fetch('/api/sales', { credentials: 'include' });
      if (res.status === 401) window.dispatchEvent(new Event("flowops:unauthorized"));
      if (!res.ok) throw new Error('Failed to fetch sales');
      return res.json() as Promise<SalesReport>;
    }
  });
}

export function useCreateSale() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (saleData: z.input<typeof saleRequestSchema>) => {
      const res = await fetch('/api/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(saleData)
      });
      if (res.status === 401) window.dispatchEvent(new Event("flowops:unauthorized"));
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || 'Failed to create sale');
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-logs'] });
      queryClient.invalidateQueries({ queryKey: ['timeline'] });
    },
  });
}

export function useInventoryLogs() {
  return useInfiniteQuery({
    queryKey: ['inventory-logs'],
    queryFn: ({ pageParam }) => api.inventoryLogs.getPage(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) =>
      lastPage.length === LIST_PAGE_SIZE ? lastPage[lastPage.length - 1]?.id : undefined,
  });
}