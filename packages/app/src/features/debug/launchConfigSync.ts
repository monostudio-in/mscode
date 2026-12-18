// src/features/debug/launchConfigSync.ts
// Centralized workspace launch.json path matcher & live configuration reload helper.

import { fs } from '@/core/fileSystem';
import {
  debugPathsEqual,
  debugSessionManager,
  useDebugStore,
  type LaunchFileSourceMode,
} from '@/core/debug';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';

function stripTrailingSlashes(p: string): string {
  const norm = p.replace(/\\/g, '/').trim();
  return norm.length > 1 ? norm.replace(/\/+$/, '') : norm;
}

/**
 * Returns `true` when `filePath` is `.mscode/launch.json`, `.vscode/launch.json`,
 * or one of those config directories inside `workspacePath` (or anywhere when omitted).
 */
export function isWorkspaceLaunchFilePath(
  filePath: string | null | undefined,
  workspacePath?: string | null,
): boolean {
  if (!filePath) return false;
  const normFile = stripTrailingSlashes(filePath);
  if (!normFile) return false;

  if (workspacePath) {
    const wsRoot = stripTrailingSlashes(workspacePath);
    const base = wsRoot === '/' ? '' : wsRoot;
    const candidates = [
      `${base}/.mscode/launch.json`,
      `${base}/.vscode/launch.json`,
      `${base}/.mscode`,
      `${base}/.vscode`,
    ];
    return candidates.some((c) => debugPathsEqual(normFile, c));
  }

  return /(?:^|\/)\.(?:mscode|vscode)(?:\/launch\.json)?$/i.test(normFile);
}

/**
 * Reloads `.mscode/launch.json` and `.vscode/launch.json` for the current workspace
 * and updates `useDebugStore` (which controls the compact `[▶] [Launch Program ▼] [⚙]` row).
 */
export async function reloadWorkspaceLaunchConfigs(): Promise<void> {
  const workspacePath = useExplorerStore.getState().workspacePath;
  if (workspacePath) {
    debugSessionManager.breakpoints.setWorkspace(workspacePath);
  }
  const modeRaw = useSettingsStore.getState().settings['debug.launchFileSources'];
  const mode: LaunchFileSourceMode =
    modeRaw === 'mscode' || modeRaw === 'vscode' ? modeRaw : 'both';

  const data = await debugSessionManager.configurations.loadWorkspaceLaunchFiles(
    workspacePath || undefined,
    async (p) => {
      try {
        return await fs.readFile(p);
      } catch {
        return null;
      }
    },
    mode,
  );
  useDebugStore.getState().setLaunchData(data);
}
