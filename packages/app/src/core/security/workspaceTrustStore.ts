// src/core/security/workspaceTrustStore.ts
// Minimal per-workspace trust state & hook for P3 Workspace Trust integration.

const WORKSPACE_TRUST_STORAGE_KEY = 'mscode.workspaceTrust.v1';

function normalizeWorkspaceKey(workspaceFolder?: string): string {
  return (workspaceFolder || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
}

const memoryTrustMap: Record<string, boolean> = {};

function readTrustMap(): Record<string, boolean> {
  if (typeof localStorage === 'undefined') return { ...memoryTrustMap };
  try {
    const raw = localStorage.getItem(WORKSPACE_TRUST_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, boolean>;
    }
  } catch {
    /* ignore */
  }
  return {};
}

function writeTrustMap(map: Record<string, boolean>): void {
  if (typeof localStorage === 'undefined') {
    for (const key of Object.keys(memoryTrustMap)) delete memoryTrustMap[key];
    Object.assign(memoryTrustMap, map);
    return;
  }
  try {
    localStorage.setItem(WORKSPACE_TRUST_STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

/**
 * Returns whether the given workspace folder is trusted.
 * Defaults to `true` when no explicit restriction has been recorded
 * until full folder-open P3 Workspace Trust onboarding is enabled.
 */
export function isWorkspaceTrusted(workspaceFolder?: string): boolean {
  const key = normalizeWorkspaceKey(workspaceFolder);
  if (!key) return true;
  const map = readTrustMap();
  if (Object.prototype.hasOwnProperty.call(map, key)) {
    return Boolean(map[key]);
  }
  return true;
}

export function setWorkspaceTrusted(workspaceFolder: string, trusted: boolean): void {
  const key = normalizeWorkspaceKey(workspaceFolder);
  if (!key) return;
  const map = readTrustMap();
  map[key] = Boolean(trusted);
  writeTrustMap(map);
}

export function clearWorkspaceTrust(workspaceFolder?: string): void {
  if (!workspaceFolder) {
    for (const key of Object.keys(memoryTrustMap)) delete memoryTrustMap[key];
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(WORKSPACE_TRUST_STORAGE_KEY);
      } catch {
        /* ignore */
      }
    }
    return;
  }
  const key = normalizeWorkspaceKey(workspaceFolder);
  const map = readTrustMap();
  delete map[key];
  writeTrustMap(map);
}
