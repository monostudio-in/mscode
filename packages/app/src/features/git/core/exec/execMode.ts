// src/features/git/core/exec/execMode.ts
// Detects active terminal execution mode (`native` | `proot`) and passive readiness.

import { Capacitor } from '@capacitor/core';
import { taskManager } from '@/core/extensionAPI/tasks/taskManager';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { NativeTerminal } from '@/features/termis/components/terminal/core/TerminalProcess';

export type GitExecMode = 'native' | 'proot';

/** Set of backends where `git --version` has already succeeded in this session. */
export const verifiedExecModes = new Set<GitExecMode>();

export function gitExecMode(): GitExecMode {
  try {
    const mode = useSettingsStore.getState().settings?.['terminal.defaultExecMode'];
    return mode === 'native' ? 'native' : 'proot';
  } catch {
    return 'proot';
  }
}

export function getActiveGitExecMode(): GitExecMode {
  return gitExecMode();
}

/**
 * Passive non-intrusive check for whether Git is already available in the
 * user's currently selected terminal backend (`proot` Alpine or `native`).
 * Never triggers installation, never opens Output/Terminal, and NEVER switches backends.
 */
export async function isGitReadyPassive(): Promise<boolean> {
  const preferred = gitExecMode();
  if (verifiedExecModes.has(preferred)) return true;

  try {
    if (preferred === 'proot' && Capacitor.isNativePlatform()) {
      const setup = await NativeTerminal.checkSetup?.().catch(() => null);
      if (setup && setup.isReady === false) {
        return false;
      }
    }

    const check = taskManager.execute('git --version', '/', () => {}, false, preferred);
    const res = await check.result;
    if (res.exitCode === 0) {
      verifiedExecModes.add(preferred);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
