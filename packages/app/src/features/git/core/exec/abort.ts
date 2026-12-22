// src/features/git/core/exec/abort.ts
// Active background Git process registry + abort epoch for Output Stop button.

import { useNotificationStore } from '@/store/notificationStore';
import { useOutputStore } from '@/features/termis/components/output/store/outputStore';
import { GIT_CHANNEL } from '../modules/gitLogger';

let nextGitExecId = 1;
let gitAbortEpoch = 0;
const activeGitExecs = new Map<
  number,
  { visible: boolean; kill: () => void; abort: () => void }
>();

export function getGitAbortEpoch(): number {
  return gitAbortEpoch;
}

export function isGitAbortedError(err: unknown): boolean {
  const msg = String((err as any)?.message ?? err ?? '').toLowerCase();
  return msg.includes('stopped by user') || msg.includes('process killed');
}

function syncGitKillHandler(): void {
  try {
    const outputStore = useOutputStore.getState();
    const hasVisibleActive = Array.from(activeGitExecs.values()).some((entry) => entry.visible);
    if (hasVisibleActive) {
      outputStore.registerKillHandler(GIT_CHANNEL, () =>
        stopActiveGitOperations({ fromKillHandler: true }),
      );
    } else if (outputStore.killHandlers[GIT_CHANNEL]) {
      outputStore.unregisterKillHandler(GIT_CHANNEL);
    }
  } catch {
    /* ignore if store unavailable */
  }
}

export function registerActiveGitExec(entry: {
  visible: boolean;
  kill: () => void;
  abort: () => void;
}): number {
  const execId = nextGitExecId++;
  activeGitExecs.set(execId, entry);
  syncGitKillHandler();
  return execId;
}

export function unregisterActiveGitExec(execId: number): void {
  activeGitExecs.delete(execId);
  syncGitKillHandler();
}

export function stopActiveGitOperations(opts?: { fromKillHandler?: boolean }): void {
  gitAbortEpoch += 1;
  const entries = Array.from(activeGitExecs.values());
  activeGitExecs.clear();

  for (const entry of entries) {
    try { entry.kill(); } catch { /* ignore */ }
    try { entry.abort(); } catch { /* ignore */ }
  }

  try {
    const outputStore = useOutputStore.getState();
    if (outputStore.killHandlers[GIT_CHANNEL]) {
      outputStore.unregisterKillHandler(GIT_CHANNEL);
    }
    if (!opts?.fromKillHandler) {
      outputStore.appendLog(GIT_CHANNEL, '[Stopped] Git operation stopped by user.');
    }
  } catch {
    /* ignore */
  }

  try {
    const notifStore = useNotificationStore.getState();
    for (const n of notifStore.notifications) {
      if (n.type === 'loading' && n.source?.toLowerCase().includes('git')) {
        notifStore.removeNotification(n.id);
      }
    }
  } catch {
    /* ignore */
  }

  void import('../../store/gitStore')
    .then(({ useGitStore }) => {
      useGitStore.setState({ isLoading: false });
    })
    .catch(() => {});
}
