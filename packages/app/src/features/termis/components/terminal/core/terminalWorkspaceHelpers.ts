// packages/app/src/features/termis/components/terminal/core/terminalWorkspaceHelpers.ts
// Pure path helpers plus runtime wiring for:
//   - Opening a new terminal tab at a folder (Explorer / Command Palette)
//   - Resolving the active editor file's closest parent folder
//   - Prompting the user when the workspace changes while an active terminal is open

import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { t } from '@/core/l10n';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useWorkspaceFoldersStore } from '@/features/workspace/workspaceFoldersStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useTabStore } from '@/store/tabStore';
import { toast } from '@/store/toastStore';
import { useTerminalStore } from '../store/terminalStore';
import { terminalProcessRegistry } from './TerminalRegistry';

export const TERMINAL_WORKSPACE_CHANGE_NOTIF_ID = 'terminal-workspace-change-prompt';
export const TERMINAL_WORKSPACE_CHANGE_SETTING_KEY = 'terminal.notifyOnWorkspaceChange';
export const TERMINAL_WORKSPACE_CHANGE_AUTO_HIDE_MS = 3000;

/**
 * Normalizes a local filesystem path or `file://` URI for shell usage.
 * Rejects empty paths, SAF `content://` URIs, and virtual untitled URIs.
 */
export function normalizeShellPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = String(raw).trim();
  if (!value) return null;
  if (/^content:\/\//i.test(value) || /^untitled:/i.test(value)) return null;
  if (/^file:\/\//i.test(value)) {
    value = value.replace(/^file:\/\//i, '');
    try {
      value = decodeURIComponent(value);
    } catch {
      /* keep raw */
    }
  }
  value = value.replace(/\\/g, '/');
  if (!value.startsWith('/')) return null;
  if (value.length > 1) {
    value = value.replace(/\/+$/, '');
  }
  return value || '/';
}

/**
 * Returns the closest parent directory for a file path (e.g. `/a/b/c.ts` -> `/a/b`).
 * Returns null for SAF/untitled/invalid paths.
 */
export function getClosestParentDir(filePath: string | null | undefined): string | null {
  const normalized = normalizeShellPath(filePath);
  if (!normalized) return null;
  if (normalized === '/') return '/';
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash <= 0) return '/';
  return normalized.slice(0, lastSlash);
}

/**
 * Extracts a short folder label for terminal tab titles.
 */
export function getFolderDisplayName(dirPath: string): string {
  const clean = dirPath.replace(/\/+$/, '');
  if (!clean) return 'Terminal';
  const idx = clean.lastIndexOf('/');
  return (idx >= 0 ? clean.slice(idx + 1) : clean) || 'Terminal';
}

/**
 * Builds a POSIX single-quoted `cd` command safe for paths with spaces/quotes.
 */
export function buildShellCdCommand(dirPath: string): string {
  const escaped = dirPath.replace(/'/g, `'\\''`);
  return `cd '${escaped}'`;
}

/**
 * Resolves the target directory for the Command Palette "Open in Terminal" command:
 *   1. Explicit target directory passed by caller
 *   2. Closest parent folder of the active editor tab's file
 *   3. Active workspace root folder
 */
export function resolveCommandPaletteTerminalDir(explicitDir?: string | null): string | null {
  if (explicitDir) {
    const normalized = normalizeShellPath(explicitDir);
    if (normalized) return normalized;
  }

  const { tabs, activeTabId } = useTabStore.getState();
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  if (activeTab?.filePath) {
    const parent = getClosestParentDir(activeTab.filePath);
    if (parent) return parent;
  }

  const activeFolder = useWorkspaceFoldersStore.getState().getActiveFolder();
  const wsPath = activeFolder?.uri || useExplorerStore.getState().workspacePath;
  return normalizeShellPath(wsPath);
}

/**
 * Opens a NEW terminal tab rooted at `dirPath` and focuses the terminal panel.
 */
export async function openNewTerminalAtDir(
  dirPath: string | null | undefined,
  title?: string,
): Promise<boolean> {
  const safeDir = normalizeShellPath(dirPath);
  if (!safeDir) {
    toast.info(t('Terminal is unavailable for this folder.'));
    return false;
  }
  const tabTitle = title?.trim() || getFolderDisplayName(safeDir);
  try {
    const { createTerminalAPI } = await import('@/core/extensionAPI/modules/window/terminalAPI');
    const api = createTerminalAPI();
    const term = api.createTerminal({ name: tabTitle, cwd: safeDir });
    term.show();
    return true;
  } catch {
    useTermisStore.getState().openTermis('terminal', 'auto');
    return false;
  }
}

/**
 * Changes the working directory of an existing live terminal session and brings it into view.
 */
export function switchTerminalWorkingDir(terminalId: string, nextDir: string): boolean {
  const safeDir = normalizeShellPath(nextDir);
  if (!safeDir) return false;
  const termStore = useTerminalStore.getState();
  const instance = termStore.instances.find((inst) => inst.id === terminalId);
  if (!instance) return false;

  termStore.updateInstance(terminalId, { workingDir: safeDir });
  termStore.setActive(terminalId);
  terminalProcessRegistry.enqueueOrWrite(terminalId, `${buildShellCdCommand(safeDir)}\r`);
  useTermisStore.getState().openTermis('terminal', 'auto');
  return true;
}

let watcherInitialized = false;
let lastPromptedSignature = '';

/**
 * Subscribes once to `onDidChangeWorkspace` and shows a 3-second toast prompting
 * to switch the active terminal's path when it differs from the newly opened workspace.
 */
export function initTerminalWorkspaceChangeWatcher(): void {
  if (watcherInitialized) return;
  watcherInitialized = true;

  msEvents.on('onDidChangeWorkspace', (payload: { name?: string | null; path?: string | null }) => {
    const enabled =
      useSettingsStore.getState().settings[TERMINAL_WORKSPACE_CHANGE_SETTING_KEY] !== false;
    if (!enabled) return;

    const nextPath = normalizeShellPath(payload?.path);
    if (!nextPath) return;

    const termState = useTerminalStore.getState();
    const liveInstances = termState.instances.filter(
      (inst) => inst.status !== 'exited' && inst.status !== 'error',
    );
    if (liveInstances.length === 0) return;

    const target =
      liveInstances.find((inst) => inst.id === termState.activeId) ??
      liveInstances[liveInstances.length - 1]!;

    const currentDir = normalizeShellPath(target.workingDir);
    if (currentDir === nextPath) return;

    const signature = `${target.id}::${nextPath}`;
    if (lastPromptedSignature === signature) return;
    lastPromptedSignature = signature;
    // Allow re-prompting later if the user switches away and back again
    setTimeout(() => {
      if (lastPromptedSignature === signature) lastPromptedSignature = '';
    }, 800);

    const nextName = payload?.name?.trim() || getFolderDisplayName(nextPath);
    const notifStore = useNotificationStore.getState();
    notifStore.removeNotification(TERMINAL_WORKSPACE_CHANGE_NOTIF_ID);

    notifStore.addNotification({
      id: TERMINAL_WORKSPACE_CHANGE_NOTIF_ID,
      type: 'info',
      title: t('Workspace Changed'),
      message: t('Switch active terminal to "{0}"?', nextName),
      source: t('Terminal'),
      icon: 'terminal',
      collapsed: false,
      autoDismissMs: TERMINAL_WORKSPACE_CHANGE_AUTO_HIDE_MS,
      dismissOnOutside: true,
      actions: [
        {
          label: t('Cancel'),
          variant: 'type2',
          onClick: () => {},
        },
        {
          label: t('Open'),
          variant: 'type1',
          onClick: () => {
            switchTerminalWorkingDir(target.id, nextPath);
          },
        },
      ],
    });
  });
}
