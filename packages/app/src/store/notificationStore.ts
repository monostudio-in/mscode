// src/store/notificationStore.ts
import { create } from 'zustand';

/**
 * Defines the operational categories for notifications.
 * 'confirmation' type is used for user-interactive blocking dialogues.
 */
export type NotificationType = 'info' | 'warning' | 'error' | 'loading' | 'confirmation' | 'success';

/**
 * Action configuration for interactive notifications.
 */
export interface NotificationAction {
  label: string;
  onClick: () => void;
  variant?: 'type1' | 'type2';
  customStyle?: React.CSSProperties;
  /** Keep notification card open after clicking this action (defaults to auto-removing prompt). */
  keepOpen?: boolean;
}

/**
 * The core notification data structure tracking system state and lifecycle.
 */
export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  message?: string;
  fullMessage?: string;
  source: string;
  timestamp: number;
  read: boolean;
  collapsed: boolean;
  progress?: number; 
  actions?: NotificationAction[];
  isToast: boolean; 
  /** Built-in Codicon name (e.g. 'terminal', 'rocket') or safe image URL. */
  icon?: string;
  /** Explicit image URL / data URI / ms-storage:// asset path. */
  iconUrl?: string;
  /** Originating extension ID when triggered from the Extension Host API. */
  extensionId?: string;
  count?: number;
  /** Optional custom toast auto-dismiss timeout in milliseconds (defaults to 5000). */
  autoDismissMs?: number;
  /** When true, dismisses this floating toast on pointerdown outside the toast stack. */
  dismissOnOutside?: boolean;
}

interface NotificationState {
  notifications: AppNotification[];
  isCenterOpen: boolean;
  
  /** Adds a new notification and triggers automatic cleanup for transient types. */
  addNotification: (n: Omit<AppNotification, 'id' | 'timestamp' | 'read' | 'collapsed' | 'isToast' | 'count'> & { id?: string; collapsed?: boolean }) => string;
  updateNotification: (id: string, updates: Partial<AppNotification>) => void;
  dismissToast: (id: string) => void;
  /** Freeze a floating toast while the user is reading it. */
  pauseToast: (id: string) => void;
  /** Restart one toast's auto-dismiss timer. */
  rescheduleToast: (id: string, ms: number) => void;
  /** Restart every visible toast timer (icon tap). Loading/confirmation stay pinned. */
  rescheduleAllToasts: (ms: number) => void;
  removeNotification: (id: string) => void;
  clearAll: () => void;
  markAllRead: () => void;
  toggleCenter: () => void;
  toggleCollapse: (id: string) => void;
}

/** Maximum number of floating toasts displayed at once. */
export const MAX_VISIBLE_TOASTS = 3;

// Track timeouts globally to prevent premature toast dismissal during grouping
const toastTimeouts = new Map<string, NodeJS.Timeout>();

function enforceToastCap(
  notifications: AppNotification[],
  maxToasts = MAX_VISIBLE_TOASTS,
): { list: AppNotification[]; demotedIds: string[] } {
  const activeIndices: number[] = [];
  for (let i = 0; i < notifications.length; i++) {
    if (notifications[i]!.isToast) activeIndices.push(i);
  }
  if (activeIndices.length <= maxToasts) {
    return { list: notifications, demotedIds: [] };
  }

  let excess = activeIndices.length - maxToasts;
  const demoteIdxSet = new Set<number>();

  // First demote oldest transient toasts so active loading/confirmation stay visible if possible
  for (let j = activeIndices.length - 1; j >= 0 && excess > 0; j--) {
    const idx = activeIndices[j]!;
    const type = notifications[idx]!.type;
    if (type !== 'loading' && type !== 'confirmation') {
      demoteIdxSet.add(idx);
      excess--;
    }
  }

  // If still over the limit (e.g. > 3 loading/confirmation), demote oldest remaining toasts
  for (let j = activeIndices.length - 1; j >= 0 && excess > 0; j--) {
    const idx = activeIndices[j]!;
    if (!demoteIdxSet.has(idx)) {
      demoteIdxSet.add(idx);
      excess--;
    }
  }

  const demotedIds: string[] = [];
  const list = notifications.map((n, idx) => {
    if (!demoteIdxSet.has(idx)) return n;
    demotedIds.push(n.id);
    return { ...n, isToast: false };
  });

  return { list, demotedIds };
}

/**
 * Global store handling system-wide notifications, toast lifecycle, 
 * and user interaction feedback.
 */
export const useNotificationStore = create<NotificationState>((set, get) => {
  const clearToastTimer = (id: string) => {
    const existing = toastTimeouts.get(id);
    if (existing) {
      clearTimeout(existing);
      toastTimeouts.delete(id);
    }
  };

  const armToast = (id: string, ms: number) => {
    clearToastTimer(id);
    const timeoutId = setTimeout(() => {
      get().dismissToast(id);
      toastTimeouts.delete(id);
    }, ms);
    toastTimeouts.set(id, timeoutId);
  };

  return ({
  notifications: [],
  isCenterOpen: false,

  addNotification: (n) => {
    let resolvedId = n.id;
    let isGroupedOrNew = false;
    let demotedIds: string[] = [];

    set((state) => {
      //️ 1. FINGERPRINT MATCHING: Check if an identical notification already exists
      const isGroupable = n.title || n.message;
      
      // If no explicit ID was provided, try to match by content fingerprint
      if (isGroupable && !n.id) {
        const existingIndex = state.notifications.findIndex(existing => 
          existing.title === n.title &&
          existing.message === n.message &&
          existing.source === n.source &&
          existing.type === n.type
        );

        if (existingIndex !== -1) {
          const existing = state.notifications[existingIndex];
          resolvedId = existing.id;
          isGroupedOrNew = true;
          
          // Update the existing notification
          const updatedNotif: AppNotification = {
            ...existing,
            ...n, // Override with any new progress/actions
            id: existing.id, 
            count: (existing.count || 1) + 1, // Increment the badge count
            timestamp: Date.now(),
            isToast: true, // Re-trigger the toast
            read: false,
            collapsed: n.collapsed ?? (n.type === 'confirmation' || Boolean(n.actions?.length) ? false : existing.collapsed)
          };

          const newNotifications = [...state.notifications];
          newNotifications.splice(existingIndex, 1); // Remove from old position
          newNotifications.unshift(updatedNotif); // Bring to the top (most recent)

          const capped = enforceToastCap(newNotifications);
          demotedIds = capped.demotedIds;
          return { notifications: capped.list };
        }
      }

      // 2. EXPLICIT ID UPDATE: If ID matches an existing one (e.g. updating progress)
      resolvedId = resolvedId || `notif_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      const existsIndex = state.notifications.findIndex(x => x.id === resolvedId);

      if (existsIndex !== -1) {
        const newNotifications = [...state.notifications];
        newNotifications[existsIndex] = { ...newNotifications[existsIndex], ...n };
        const capped = enforceToastCap(newNotifications);
        demotedIds = capped.demotedIds;
        return { notifications: capped.list };
      }

      //  3. NEW NOTIFICATION
      isGroupedOrNew = true;
      const newNotif: AppNotification = {
        ...n, 
        id: resolvedId, 
        timestamp: Date.now(), 
        read: false, 
        collapsed: n.collapsed ?? (n.type === 'confirmation' || Boolean(n.actions?.length) ? false : true), 
        isToast: true,
        count: 1 // Default count
      };
      
      const capped = enforceToastCap([newNotif, ...state.notifications]);
      demotedIds = capped.demotedIds;
      return { notifications: capped.list };
    });

    for (const demotedId of demotedIds) {
      clearToastTimer(demotedId);
    }

    // TIMEOUT MANAGEMENT: Auto-dismiss transient notifications
    if (isGroupedOrNew) {
      const addedNotif = get().notifications.find(x => x.id === resolvedId);
      
      if (addedNotif && addedNotif.isToast && addedNotif.type !== 'loading' && addedNotif.type !== 'confirmation') {
        // Clear previous timeout if this is a grouped notification
        if (toastTimeouts.has(resolvedId!)) {
          clearToastTimer(resolvedId!);
        }

        armToast(resolvedId!, addedNotif.autoDismissMs ?? 5000);
      }
    }

    return resolvedId!;
  },

  updateNotification: (id, updates) => {
    let demotedIds: string[] = [];
    set((state) => {
      const next = state.notifications.map(n => n.id === id ? { ...n, ...updates } : n);
      const capped = enforceToastCap(next);
      demotedIds = capped.demotedIds;
      return { notifications: capped.list };
    });
    for (const demotedId of demotedIds) {
      clearToastTimer(demotedId);
    }
  },

  dismissToast: (id) => {
    clearToastTimer(id);
    set((state) => ({
      notifications: state.notifications.map(n => n.id === id ? { ...n, isToast: false } : n)
    }));
  },

  pauseToast: (id) => {
    clearToastTimer(id);
  },

  rescheduleToast: (id, ms) => {
    const n = get().notifications.find(x => x.id === id);
    if (!n?.isToast || n.type === 'loading' || n.type === 'confirmation') return;
    armToast(id, ms);
  },

  rescheduleAllToasts: (ms) => {
    for (const n of get().notifications) {
      if (!n.isToast || n.type === 'loading' || n.type === 'confirmation') continue;
      armToast(n.id, ms);
    }
  },

  removeNotification: (id) => {
    clearToastTimer(id);
    set((state) => ({
      notifications: state.notifications.filter(n => n.id !== id)
    }));
  },

  clearAll: () => {
    toastTimeouts.forEach(clearTimeout);
    toastTimeouts.clear();
    set({ notifications: [] });
  },

  markAllRead: () => set((state) => ({
    notifications: state.notifications.map(n => ({ ...n, read: true }))
  })),

  toggleCenter: () => set((state) => {
    if (!state.isCenterOpen) get().markAllRead(); 
    return { isCenterOpen: !state.isCenterOpen };
  }),

  toggleCollapse: (id) => set((state) => ({
    notifications: state.notifications.map(n => n.id === id ? { ...n, collapsed: !n.collapsed } : n)
  })),
});
});