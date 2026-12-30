// src/store/extensionModalStore.ts
import { create } from 'zustand';

export type CustomModalPresentation = 'auto' | 'modal' | 'page';
export type CustomModalSize = 'auto' | 'large' | 'fullscreen';
export type CustomModalCloseReason = 'user' | 'api' | 'back' | 'extension-disposed';

export interface CustomModalFooterAction {
  id: string;
  label: string;
  iconName?: string;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | string;
}

export interface CustomModalOptions {
  id?: string;
  title: string;
  iconName?: string;
  presentation?: CustomModalPresentation;
  size?: CustomModalSize;
  url?: string;
  html?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  footerActions?: CustomModalFooterAction[];
  keepMounted?: boolean;
}

export interface Disposable {
  dispose(): void;
}

export type EventSubscriber<T> = (listener: (e: T) => void) => Disposable;

export interface CustomModalHandle {
  readonly id: string;
  update(patch: Partial<CustomModalOptions>): void;
  postMessage(data: unknown): void;
  onDidReceiveMessage: EventSubscriber<unknown>;
  onDidClickFooterAction: EventSubscriber<string>;
  onDidClose: EventSubscriber<{ reason: CustomModalCloseReason }>;
  close(): void;
}

export interface ExtensionModalEntry {
  id: string;
  extId: string;
  nonce: string;
  expectedOrigin: string | null;
  options: CustomModalOptions;
  createdAt: number;
}

export const MAX_CUSTOM_MODALS_PER_EXTENSION = 1;
export const MAX_CUSTOM_MODALS_TOTAL = 3;

/**
 * Validates that a custom modal URL strictly targets local loopback HTTP (`127.0.0.1` or `localhost`)
 * with an explicit valid port and no embedded credentials.
 */
export function isAllowedLoopbackUrl(rawUrl: string): {
  allowed: boolean;
  origin?: string;
  error?: string;
} {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { allowed: false, error: 'URL must be a non-empty string.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, error: 'Invalid URL format.' };
  }
  if (parsed.protocol !== 'http:') {
    return { allowed: false, error: 'Only http:// loopback URLs are allowed in custom modals.' };
  }
  if (parsed.username || parsed.password) {
    return { allowed: false, error: 'Credentials in custom modal URLs are not allowed.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    return { allowed: false, error: 'Custom modal URL must target 127.0.0.1 or localhost.' };
  }
  if (!parsed.port) {
    return { allowed: false, error: 'Custom modal loopback URL must specify an explicit port.' };
  }
  const portNum = Number(parsed.port);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return { allowed: false, error: 'Invalid port in custom modal URL.' };
  }
  return { allowed: true, origin: parsed.origin };
}

/**
 * Validates incoming postMessage origin and per-modal cryptographic nonce.
 */
export function isValidModalMessageOrigin(
  eventOrigin: string,
  expectedOrigin: string | null,
  payloadNonce: unknown,
  expectedNonce: string,
  parentOrigin?: string | null,
): boolean {
  if (!expectedNonce || typeof payloadNonce !== 'string' || payloadNonce !== expectedNonce) {
    return false;
  }
  if (expectedOrigin) {
    return eventOrigin === expectedOrigin;
  }
  // Sandboxed srcdoc iframe emits opaque "null" origin, or parent origin when allow-same-origin is set.
  if (eventOrigin === 'null' || eventOrigin === '') {
    return true;
  }
  const resolvedParent =
    parentOrigin !== undefined
      ? parentOrigin
      : typeof window !== 'undefined'
        ? window.location?.origin
        : null;
  return Boolean(resolvedParent && eventOrigin === resolvedParent);
}

function generateNonce(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(18);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // fallback below
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
}

// ── Extension permission registry (decoupled from extensionHost to avoid circular imports) ──

const extensionPermissionsMap = new Map<string, Set<string>>();

export function registerExtensionPermissions(extId: string, permissions?: string[]): void {
  extensionPermissionsMap.set(extId, new Set(Array.isArray(permissions) ? permissions : []));
}

export function unregisterExtensionPermissions(extId: string): void {
  extensionPermissionsMap.delete(extId);
}

export function hasExtensionPermission(extId: string, permission: string): boolean {
  const perms = extensionPermissionsMap.get(extId);
  if (!perms) return false;
  return perms.has(permission);
}

export function isExtensionRegisteredForPermissions(extId: string): boolean {
  return extensionPermissionsMap.has(extId);
}

export function assertExtensionPermission(extId: string, permission: string): void {
  if (extensionPermissionsMap.has(extId) && !extensionPermissionsMap.get(extId)!.has(permission)) {
    throw new Error(
      `Extension "${extId}" does not declare required permission "${permission}" in manifest.json.`,
    );
  }
}

// ── Per-modal runtime listener & postMessage registries (outside Zustand state) ──

interface ModalRuntimeChannels {
  messageListeners: Set<(data: unknown) => void>;
  footerListeners: Set<(actionId: string) => void>;
  closeListeners: Set<(e: { reason: CustomModalCloseReason }) => void>;
  postToIframe: ((data: unknown) => void) | null;
}

const runtimeChannels = new Map<string, ModalRuntimeChannels>();

function getOrCreateChannels(id: string): ModalRuntimeChannels {
  let ch = runtimeChannels.get(id);
  if (!ch) {
    ch = {
      messageListeners: new Set(),
      footerListeners: new Set(),
      closeListeners: new Set(),
      postToIframe: null,
    };
    runtimeChannels.set(id, ch);
  }
  return ch;
}

function finalizeClose(id: string, reason: CustomModalCloseReason): void {
  const ch = runtimeChannels.get(id);
  if (!ch) return;
  runtimeChannels.delete(id);
  for (const fn of Array.from(ch.closeListeners)) {
    try {
      fn({ reason });
    } catch {
      // isolate extension listener errors
    }
  }
}

interface ExtensionModalState {
  modals: ExtensionModalEntry[];
  openModal: (extId: string, options: CustomModalOptions) => CustomModalHandle;
  updateModal: (id: string, patch: Partial<CustomModalOptions>) => void;
  closeModal: (id: string, reason?: CustomModalCloseReason) => void;
  closeByExtension: (extId: string) => void;
  closeTopmost: (reason?: CustomModalCloseReason) => boolean;
  setIframePostHandler: (id: string, fn: ((data: unknown) => void) | null) => void;
  emitMessage: (id: string, data: unknown) => void;
  emitFooterAction: (id: string, actionId: string) => void;
  resetAll: () => void;
}

let modalSeq = 0;

export const useExtensionModalStore = create<ExtensionModalState>((set, get) => ({
  modals: [],

  openModal: (extId, options) => {
    const title = typeof options?.title === 'string' ? options.title.trim() : '';
    if (!title) {
      throw new Error('Custom modal requires a non-empty user-visible title.');
    }

    let expectedOrigin: string | null = null;
    if (options.url !== undefined) {
      const check = isAllowedLoopbackUrl(options.url);
      if (!check.allowed) {
        throw new Error(check.error || 'Custom modal URL rejected.');
      }
      expectedOrigin = check.origin ?? null;
    }

    const id = options.id?.trim() || `${extId}:modal:${++modalSeq}`;
    const nonce = generateNonce();
    const normalizedOptions: CustomModalOptions = {
      ...options,
      id,
      title,
      presentation: options.presentation ?? 'auto',
      size: options.size ?? 'auto',
      closeOnBackdrop: options.closeOnBackdrop ?? false,
      closeOnEscape: options.closeOnEscape ?? true,
    };

    const existing = get().modals;
    const toEvict: string[] = [];

    // 1. Replace same id or enforce max 1 per extension
    const sameIdOrExt = existing.filter((m) => m.id === id || m.extId === extId);
    const sameId = existing.find((m) => m.id === id && m.extId === extId);
    const kept = existing.filter((m) => m.id !== id && m.extId !== extId);

    for (const m of sameIdOrExt) {
      if (!sameId || m.id !== sameId.id) {
        toEvict.push(m.id);
      }
    }

    // 2. Enforce max 3 total across all extensions (evict oldest)
    while (kept.length >= MAX_CUSTOM_MODALS_TOTAL) {
      const oldest = kept.shift();
      if (oldest) toEvict.push(oldest.id);
    }

    const entry: ExtensionModalEntry = {
      id,
      extId,
      nonce,
      expectedOrigin,
      options: normalizedOptions,
      createdAt: Date.now(),
    };

    const channels = getOrCreateChannels(id);

    set({ modals: [...kept, entry] });

    for (const evictedId of toEvict) {
      finalizeClose(evictedId, 'api');
    }

    const handle: CustomModalHandle = {
      get id() {
        return id;
      },
      update(patch) {
        get().updateModal(id, patch);
      },
      postMessage(data) {
        const ch = runtimeChannels.get(id);
        ch?.postToIframe?.(data);
      },
      onDidReceiveMessage(listener) {
        channels.messageListeners.add(listener);
        return {
          dispose: () => {
            channels.messageListeners.delete(listener);
          },
        };
      },
      onDidClickFooterAction(listener) {
        channels.footerListeners.add(listener);
        return {
          dispose: () => {
            channels.footerListeners.delete(listener);
          },
        };
      },
      onDidClose(listener) {
        channels.closeListeners.add(listener);
        return {
          dispose: () => {
            channels.closeListeners.delete(listener);
          },
        };
      },
      close() {
        get().closeModal(id, 'api');
      },
    };

    return handle;
  },

  updateModal: (id, patch) => {
    if (!patch || typeof patch !== 'object') return;
    let nextOrigin: string | null | undefined;
    if (patch.url !== undefined) {
      const check = isAllowedLoopbackUrl(patch.url);
      if (!check.allowed) {
        throw new Error(check.error || 'Custom modal URL rejected.');
      }
      nextOrigin = check.origin ?? null;
    }
    if (patch.title !== undefined && !String(patch.title).trim()) {
      throw new Error('Custom modal title cannot be empty.');
    }

    set((state) => ({
      modals: state.modals.map((m) => {
        if (m.id !== id) return m;
        return {
          ...m,
          expectedOrigin: nextOrigin !== undefined ? nextOrigin : m.expectedOrigin,
          options: {
            ...m.options,
            ...patch,
            id: m.id,
          },
        };
      }),
    }));
  },

  closeModal: (id, reason = 'user') => {
    const exists = get().modals.some((m) => m.id === id);
    if (!exists) return;
    set((state) => ({
      modals: state.modals.filter((m) => m.id !== id),
    }));
    finalizeClose(id, reason);
  },

  closeByExtension: (extId) => {
    const owned = get().modals.filter((m) => m.extId === extId);
    if (owned.length === 0) return;
    set((state) => ({
      modals: state.modals.filter((m) => m.extId !== extId),
    }));
    for (const m of owned) {
      finalizeClose(m.id, 'extension-disposed');
    }
  },

  closeTopmost: (reason = 'back') => {
    const list = get().modals;
    if (list.length === 0) return false;
    const top = list[list.length - 1]!;
    get().closeModal(top.id, reason);
    return true;
  },

  setIframePostHandler: (id, fn) => {
    const ch = runtimeChannels.get(id);
    if (ch) {
      ch.postToIframe = fn;
    }
  },

  emitMessage: (id, data) => {
    const ch = runtimeChannels.get(id);
    if (!ch) return;
    for (const fn of Array.from(ch.messageListeners)) {
      try {
        fn(data);
      } catch {
        // isolate extension listener errors
      }
    }
  },

  emitFooterAction: (id, actionId) => {
    const ch = runtimeChannels.get(id);
    if (!ch) return;
    for (const fn of Array.from(ch.footerListeners)) {
      try {
        fn(actionId);
      } catch {
        // isolate extension listener errors
      }
    }
  },

  resetAll: () => {
    const all = get().modals;
    set({ modals: [] });
    for (const m of all) {
      finalizeClose(m.id, 'api');
    }
    runtimeChannels.clear();
  },
}));

export const MODAL_PRESENTATION_STORAGE_KEY = 'mscode.extensionModal.presentationMode';

export function loadSavedModalPresentation(): 'modal' | 'page' {
  if (typeof window === 'undefined') return 'modal';
  try {
    const raw = window.localStorage?.getItem(MODAL_PRESENTATION_STORAGE_KEY);
    if (raw === 'page' || raw === 'modal') return raw;
  } catch {
    // ignore storage access failures
  }
  return 'modal';
}

export function saveModalPresentation(mode: 'modal' | 'page'): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage?.setItem(MODAL_PRESENTATION_STORAGE_KEY, mode);
  } catch {
    // ignore storage access failures
  }
}
