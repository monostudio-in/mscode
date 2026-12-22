// src/core/bootstrap/actions/lspActions.ts
// Global Language Features (LSP) commands for Command Palette, Status Bar, and Settings buttons.

import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useExtensionStore } from '@/features/extensions/store/extensionStore';
import { useOutputStore } from '@/features/termis/components/output/store/outputStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { toast } from '@/store/toastStore';
import { t } from '@/core/l10n';

export function registerLspActions(): void {
  commands.registerCommand('lsp.toggle', () => {
    const store = useSettingsStore.getState();
    const currentlyEnabled = store.settings['lsp.enabled'] !== false;
    store.updateSetting('lsp.enabled', !currentlyEnabled, 'user');
    toast.info(
      !currentlyEnabled
        ? t('Language Servers enabled')
        : t('Language Servers disabled'),
    );
  });

  commands.registerCommand('lsp.enableAll', () => {
    useSettingsStore.getState().updateSetting('lsp.enabled', true, 'user');
    toast.info(t('Language Servers enabled'));
  });

  commands.registerCommand('lsp.disableAll', () => {
    useSettingsStore.getState().updateSetting('lsp.enabled', false, 'user');
    toast.info(t('Language Servers disabled'));
  });

  commands.registerCommand('lsp.restartAll', () => {
    window.dispatchEvent(new CustomEvent('ms-lsp-restart', { detail: {} }));
    toast.info(t('Restarting language servers…'));
  });

  commands.registerCommand('lsp.stopAll', () => {
    window.dispatchEvent(new CustomEvent('ms-lsp-stop', { detail: {} }));
    toast.info(t('Stopped running language servers'));
  });

  commands.registerCommand('lsp.openSettings', () => {
    void commands.executeCommand('workbench.action.openSettings', 'lsp.');
  });

  commands.registerCommand('lsp.browseExtensions', () => {
    const sidebar = useSidebarStore.getState();
    if (sidebar.activePanel !== 'extensions') {
      sidebar.clickActivityIcon('extensions');
    } else if (sidebar.state !== 'expanded') {
      sidebar.setState('expanded');
    }
    useExtensionStore.getState().setFilter({ query: 'language' });
  });

  commands.registerCommand('lsp.openLog', () => {
    const outStore = useOutputStore.getState();
    const channels = Object.keys(outStore.channels || {});
    const lspChannel = channels.find((c) => c.startsWith('LSP:')) || channels[0];
    if (lspChannel) {
      outStore.setActiveChannel(lspChannel);
    }
    useTermisStore.getState().openTermis('output', 'auto');
  });
}
