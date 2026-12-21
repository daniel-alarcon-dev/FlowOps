import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Establishment, GLOBAL_ESTABLISHMENT, Unit, UserRole } from '@shared/access';
import { api } from './api';
import { queryClient } from './queryClient';

export type Status = 'OK' | 'LOW' | 'OUT';
export type EquipmentStatus = 'Working' | 'Attention' | 'Broken';
export type { Establishment, UserRole };
export type UserStatus = 'active' | 'pending' | 'removed';

export interface User {
  id: string;
  name: string;
  email?: string;
  username: string;
  role: UserRole;
  status: UserStatus;
  establishment: Establishment | typeof GLOBAL_ESTABLISHMENT;
  phoneNumber?: string;
  isSystemAdmin?: boolean;
  avatarUrl?: string | null;
}

export interface InventoryItem {
  id: string;
  emoji: string;
  name: string;
  category?: string;
  status: Status;
  lastUpdated: string;
  updatedBy: string;
  lowComment?: string;
}

export interface EquipmentItem {
  id: string;
  name: string;
  category?: string;
  status: EquipmentStatus;
  lastIssue?: string;
}

export interface ChecklistItem {
  id: string;
  text: string;
  completed: boolean;
  completedAt?: string;
  completedBy?: string;
  assignedTo?: string; // User Name
  notes?: string;
}

export interface TaskCompletion {
  id: string;
  completedAt: string;
  completedBy: string;
  photo: string;
}

export interface TaskItem {
  id: string;
  text: string;
  assignedTo: string; // User Name
  completed: boolean;
  notes?: string;
  completedAt?: string;
  history: TaskCompletion[];
}

export interface ChatMessage {
  id: string;
  text: string;
  sender: string;
  role: UserRole;
  isMe: boolean;
  timestamp: string;
  type: 'text' | 'action';
}

export interface TimelineEvent {
  id: string;
  text: string;
  author: string;
  role: UserRole;
  timestamp: string;
  type: 'alert' | 'info' | 'success' | 'warning';
  comment?: string;
  photo?: string;
}

export type MeasurementUnit = Unit;

export interface Ingredient {
  id: string;
  name: string;
  quantity: number;
  unit: MeasurementUnit;
  notes?: string;
}

export interface MenuItem {
  id: string;
  name: string;
  category: string;
  ingredients: Ingredient[];
}

interface FlowState {
  currentUser: User | null;
  setCurrentUser: (user: User | null) => void;
  logout: () => Promise<void>;
}

export const useStore = create<FlowState>()(
  persist(
    (set, _get, store) => ({
      currentUser: null,
      
      setCurrentUser: (user) => set({ currentUser: user }),
      
      logout: async () => {
        try {
          await api.auth.logout();
        } catch (error) {
          console.error('Logout error:', error);
        } finally {
          queryClient.clear();
          set({ currentUser: null });
          try {
            store.persist.clearStorage();
            localStorage.clear();
          } catch (error) {
            console.error('Failed to clear local session data:', error);
          }
        }
      },
    }),
    {
      name: 'flowops-storage',
      partialize: (state) => ({ currentUser: state.currentUser }),
    }
  )
);
