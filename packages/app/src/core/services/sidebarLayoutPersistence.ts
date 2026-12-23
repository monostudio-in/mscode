import { fs } from '@/core/fileSystem';
import { workspaceConfigService } from './workspaceConfigService';
import { useSettingsStore } from '@/features/settings/store/settingsStore';

export interface PersistedPanelLayoutState {
  expanded?: Record<string, boolean>;
  heights?: Record<string, number | 'auto'>;
  hidden?: Record<string, boolean>;
}

export interface PersistedSidebarStateFile {
  version: 1;
  panels: Record<string, PersistedPanelLayoutState>;
}

const LOCAL_CACHE_PREFIX = 'mscode.sidebarLayout:';
const memoryCache = new Map<string, PersistedSidebarStateFile>();
const dirtyWorkspaces = new Set<string>();
const writeTimers = new Map<string, ReturnType<typeof setTimeout>>();

function normalizeWs(workspacePath: string | null | undefined): string {
  return workspacePath ? workspacePath.replace(/\\/g, '/').replace(/\/+$/, '') : '';
}

function cacheKey(workspacePath: string | null | undefined): string {
  return normalizeWs(workspacePath) || '__global__';
}

function cloneState(state?: PersistedSidebarStateFile): PersistedSidebarStateFile {
  if (!state || !state.panels) {
    return { version: 1, panels: {} };
  }
  const panels: Record<string, PersistedPanelLayoutState> = {};
  for (const [panelId, panelState] of Object.entries(state.panels)) {
    panels[panelId] = {
      expanded: panelState.expanded ? { ...panelState.expanded } : {},
      heights: panelState.heights ? { ...panelState.heights } : {},
      hidden: panelState.hidden ? { ...panelState.hidden } : {},
    };
  }
  return { version: 1, panels };
}

function readLocalCache(key: string): PersistedSidebarStateFile | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${LOCAL_CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedSidebarStateFile;
    if (parsed && typeof parsed === 'object' && parsed.panels && typeof parsed.panels === 'object') {
      return cloneState(parsed);
    }
  } catch {
    /* ignore */
  }
  return null;
}

function writeLocalCache(key: string, state: PersistedSidebarStateFile): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${LOCAL_CACHE_PREFIX}${key}`, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

function getConfigFolderName(): string {
  try {
    return workspaceConfigService.getConfigFolderName(useSettingsStore.getState().settings);
  } catch {
    return '.mscode';
  }
}

export function getCachedPanelLayout(
  workspacePath: string | null | undefined,
  panelId: string,
): PersistedPanelLayoutState {
  const key = cacheKey(workspacePath);
  let state = memoryCache.get(key);
  if (!state) {
    state = readLocalCache(key) ?? { version: 1, panels: {} };
    memoryCache.set(key, state);
  }
  const panel = state.panels[panelId];
  return {
    expanded: panel?.expanded ? { ...panel.expanded } : {},
    heights: panel?.heights ? { ...panel.heights } : {},
    hidden: panel?.hidden ? { ...panel.hidden } : {},
  };
}

export async function loadWorkspaceSidebarLayout(
  workspacePath: string | null | undefined,
  panelId: string,
): Promise<PersistedPanelLayoutState> {
  const normWs = normalizeWs(workspacePath);
  if (!normWs) {
    return getCachedPanelLayout(null, panelId);
  }

  const key = cacheKey(normWs);
  const folder = getConfigFolderName();
  const filePath = `${workspaceConfigService.getConfigDir(normWs, folder)}/sidebarState.json`;

  try {
    const raw = await fs.readFile(filePath);
    if (raw && raw.trim()) {
      const parsed = JSON.parse(raw) as PersistedSidebarStateFile;
      if (parsed && typeof parsed === 'object' && parsed.panels && typeof parsed.panels === 'object') {
        const cloned = cloneState(parsed);
        // Merge any unsaved in-memory panel edits on top if dirty
        if (dirtyWorkspaces.has(key) && memoryCache.has(key)) {
          const currentMem = memoryCache.get(key)!;
          for (const [pid, pstate] of Object.entries(currentMem.panels)) {
            cloned.panels[pid] = {
              expanded: { ...(cloned.panels[pid]?.expanded ?? {}), ...(pstate.expanded ?? {}) },
              heights: { ...(cloned.panels[pid]?.heights ?? {}), ...(pstate.heights ?? {}) },
              hidden: { ...(cloned.panels[pid]?.hidden ?? {}), ...(pstate.hidden ?? {}) },
            };
          }
        }
        memoryCache.set(key, cloned);
        writeLocalCache(key, cloned);
      }
    }
  } catch {
    // No .mscode/sidebarState.json yet — keep cached/default values lazily
  }

  return getCachedPanelLayout(normWs, panelId);
}

async function flushWorkspaceSidebarFile(normWs: string): Promise<void> {
  if (!normWs) return;
  const key = cacheKey(normWs);
  const snapshot = memoryCache.get(key);
  if (!snapshot) return;

  dirtyWorkspaces.delete(key);
  try {
    const folder = getConfigFolderName();
    await workspaceConfigService.ensureConfigDir(normWs, folder);
    const filePath = `${workspaceConfigService.getConfigDir(normWs, folder)}/sidebarState.json`;
    await fs.writeFile(filePath, `${JSON.stringify(snapshot, null, 2)}\n`);
  } catch {
    // Non-fatal on read-only workspace directories
  }
}

export function persistPanelLayoutPatch(
  workspacePath: string | null | undefined,
  panelId: string,
  patch: PersistedPanelLayoutState,
): void {
  const normWs = normalizeWs(workspacePath);
  const key = cacheKey(normWs);
  const current = cloneState(memoryCache.get(key) ?? readLocalCache(key) ?? undefined);
  const existingPanel = current.panels[panelId] ?? { expanded: {}, heights: {}, hidden: {} };

  current.panels[panelId] = {
    expanded: patch.expanded ? { ...patch.expanded } : { ...(existingPanel.expanded ?? {}) },
    heights: patch.heights ? { ...patch.heights } : { ...(existingPanel.heights ?? {}) },
    hidden: patch.hidden ? { ...patch.hidden } : { ...(existingPanel.hidden ?? {}) },
  };

  memoryCache.set(key, current);
  writeLocalCache(key, current);

  if (!normWs) return;
  dirtyWorkspaces.add(key);

  const prevTimer = writeTimers.get(key);
  if (prevTimer) clearTimeout(prevTimer);
  writeTimers.set(
    key,
    setTimeout(() => {
      writeTimers.delete(key);
      void flushWorkspaceSidebarFile(normWs);
    }, 240),
  );
}
