// src/core/bootstrap/actions/processActions.ts
// Registers Process Manager commands and native notification action listeners.

import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { t } from '@/core/l10n';
import { useProcessRegistryStore } from '@/core/processes/processRegistryStore';
import { nativeProcessBridge } from '@/core/processes/nativeBridge';
import { useSettingsStore } from '@/features/settings/store/settingsStore';

let initializedActions = false;

export function registerProcessActions(): void {
  if (!initializedActions) {
    initializedActions = true;
    void useProcessRegistryStore.getState().initialize();

    if (typeof window !== 'undefined') {
      window.addEventListener('mscode:openProcessManager', () => {
        useProcessRegistryStore.getState().openPanel();
      });
    }

    // Propagate logBufferMB setting changes to native supervisor dynamically
    useSettingsStore.subscribe((state, prev) => {
      const nextMb = state.settings?.['mscode.processes.logBufferMB'];
      const prevMb = prev?.settings?.['mscode.processes.logBufferMB'];
      if (typeof nextMb === 'number' && nextMb !== prevMb) {
        void nativeProcessBridge.setConfig(nextMb);
      }
    });
  }

  commands.registerCommand(
    'mscode.processManager.open',
    (selectedId?: string) => {
      useProcessRegistryStore.getState().openPanel(
        typeof selectedId === 'string' ? selectedId : undefined,
      );
    },
    {
      title: t('Process Manager'),
      category: t('View'),
      icon: 'server-process',
    },
  );

  commands.registerCommand(
    'mscode.processes.killAllUserTasks',
    async () => {
      await useProcessRegistryStore.getState().killAll('user-tasks');
    },
    {
      title: t('Processes: Stop All Background Tasks'),
      category: t('Tasks'),
      icon: 'debug-stop',
    },
  );

  commands.registerCommand(
    'mscode.processes.scanOrphans',
    async () => {
      const found = await useProcessRegistryStore.getState().scanOrphans();
      useProcessRegistryStore.getState().openPanel();
      return found.length;
    },
    {
      title: t('Processes: Scan Leftover Orphan Processes'),
      category: t('Tasks'),
      icon: 'search',
    },
  );
}
