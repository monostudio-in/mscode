// src/core/services/workspaceTrustService.ts
// Persists Workspace Trust decisions per project path and prompts users via GlobalModal
// before extensions execute workspace code (e.g. Prettier JS configs, local CLI binaries, plugins).

import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useModalStore } from '@/store/modalStore';
import { msEvents } from '@/core/extensionAPI/events/EventManager';

const TRUSTED_WORKSPACES_FILE = 'storage/user/trustedWorkspaces.json';
const WEB_STORAGE_KEY = 'mscode.trustedWorkspaces.v1';

const trustedPathsCache = new Set<string>();
const pendingTrustPrompts = new Map<string, Promise<boolean>>();
let initialized = false;

function normalizeWorkspaceKey(workspacePath?: string | null): string {
  const raw = (workspacePath || '').trim();
  if (!raw || raw === '/') return '/';
  return raw.endsWith('/') ? raw.slice(0, -1) : raw;
}

async function persistTrustedPaths(): Promise<void> {
  const list = Array.from(trustedPathsCache).sort();
  const json = JSON.stringify({ trustedWorkspaces: list }, null, 2);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(WEB_STORAGE_KEY, json);
    }
  } catch {
    /* ignore */
  }
  try {
    await Filesystem.writeFile({
      path: TRUSTED_WORKSPACES_FILE,
      data: json,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
      recursive: true,
    });
  } catch {
    /* ignore write error on non-native environments */
  }
}

export async function initWorkspaceTrust(): Promise<void> {
  if (initialized) return;
  initialized = true;

  let loaded: unknown = null;
  try {
    const res = await Filesystem.readFile({
      path: TRUSTED_WORKSPACES_FILE,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
    });
    if (typeof res.data === 'string' && res.data.trim()) {
      loaded = JSON.parse(res.data);
    }
  } catch {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(WEB_STORAGE_KEY);
        if (raw) loaded = JSON.parse(raw);
      }
    } catch {
      /* ignore */
    }
  }

  const list = (loaded as { trustedWorkspaces?: unknown } | null)?.trustedWorkspaces;
  if (Array.isArray(list)) {
    for (const item of list) {
      if (typeof item === 'string' && item.trim()) {
        trustedPathsCache.add(normalizeWorkspaceKey(item));
      }
    }
  }
}

export function isWorkspaceTrusted(workspacePath?: string | null): boolean {
  const target = normalizeWorkspaceKey(
    workspacePath !== undefined ? workspacePath : useExplorerStore.getState().workspacePath,
  );
  if (trustedPathsCache.has(target)) return true;
  // Also allow parent-folder trust when nested under a trusted folder
  if (target !== '/') {
    for (const trusted of trustedPathsCache) {
      if (trusted !== '/' && target.startsWith(`${trusted}/`)) {
        return true;
      }
    }
  }
  return false;
}

export async function setWorkspaceTrusted(
  workspacePath: string | null | undefined,
  trusted: boolean,
): Promise<void> {
  await initWorkspaceTrust();
  const key = normalizeWorkspaceKey(workspacePath);
  if (trusted) {
    trustedPathsCache.add(key);
    await persistTrustedPaths();
    msEvents.emit('onDidGrantWorkspaceTrust', { workspacePath: key });
  } else {
    trustedPathsCache.delete(key);
    await persistTrustedPaths();
  }
}

export async function requestWorkspaceTrust(options?: {
  reason?: string;
  workspacePath?: string | null;
  extensionName?: string;
}): Promise<boolean> {
  await initWorkspaceTrust();
  const rawWs =
    options?.workspacePath !== undefined
      ? options.workspacePath
      : useExplorerStore.getState().workspacePath;
  const key = normalizeWorkspaceKey(rawWs);

  if (isWorkspaceTrusted(key)) return true;

  const existing = pendingTrustPrompts.get(key);
  if (existing) return existing;

  const promptPromise = (async () => {
    try {
      const targetLabel = key === '/' ? 'this device folder' : key;
      const reasonLine = options?.reason?.trim()
        ? `\n\nReason: ${options.reason.trim()}`
        : '';
      const extLabel = options?.extensionName?.trim() || 'An extension';

      const choice = await useModalStore.getState().showModal({
        title: 'Do you trust the authors of the files in this workspace?',
        iconName: 'shield',
        message:
          `${extLabel} wants to execute code or CLI tools configured inside "${targetLabel}".${reasonLine}\n\n` +
          `Only grant trust if you recognize and trust the source of this workspace.`,
        buttons: ['Trust Workspace', "Don't Trust"],
      });

      if (choice === 'Trust Workspace') {
        await setWorkspaceTrusted(key, true);
        return true;
      }
      return false;
    } finally {
      pendingTrustPrompts.delete(key);
    }
  })();

  pendingTrustPrompts.set(key, promptPromise);
  return promptPromise;
}

/** Test-only helper to clear cached state between specs. */
export function _resetWorkspaceTrustForTests(): void {
  trustedPathsCache.clear();
  pendingTrustPrompts.clear();
  initialized = false;
}
