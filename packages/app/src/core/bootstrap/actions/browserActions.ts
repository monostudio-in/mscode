// src/core/bootstrap/actions/browserActions.ts

import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useBrowserStore, MONO_BROWSER_TAB_ID } from '@/features/browser/store/browserStore';
import { useTabStore } from '@/store/tabStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { usePaletteStore } from '@/store/paletteStore';
import { toast } from '@/store/toastStore';
import { t } from '@/core/l10n';
import type { BrowserOpenOptions } from '@/features/browser/types';

export function registerBrowserActions(): void {
  commands.registerCommand('mscode.browser.open', (input?: string | BrowserOpenOptions) => {
    const store = useBrowserStore.getState();
    if (!input) {
      const home = String(useSettingsStore.getState().settings['browser.homePage'] || 'mono://newtab');
      if (store.tabs.length > 0) {
        useTabStore.getState().addTab({
          id: MONO_BROWSER_TAB_ID,
          type: 'browser',
          title: t('Mono Browser'),
          icon: 'globe',
          showStatusBar: false,
          showBreadcrumb: false,
        });
        return;
      }
      store.openUrl({ url: home });
      return;
    }
    store.openUrl(input);
  }, { title: t('Open Mono Browser'), category: t('Browser') });

  commands.registerCommand('mscode.browser.openUrlPrompt', () => {
    usePaletteStore.getState().openInputBox(
      t('Enter a URL (e.g. http://localhost:8080) or search term…'),
      (val) => {
        usePaletteStore.getState().closePalette();
        if (val && val.trim()) {
          useBrowserStore.getState().openUrl(val.trim());
        }
      },
    );
  }, { title: t('Open URL in Mono Browser…'), category: t('Browser') });

  commands.registerCommand('mscode.browser.openFile', async (filePath?: string, opts?: Partial<BrowserOpenOptions>) => {
    const targetPath =
      filePath ||
      useTabStore.getState().tabs.find((tb) => tb.id === useTabStore.getState().activeTabId)?.filePath;
    if (!targetPath) {
      toast.info(t('No active file to preview.'));
      return;
    }
    await useBrowserStore.getState().openFile(targetPath, opts);
  }, { title: t('Preview File in Mono Browser'), category: t('Browser') });

  commands.registerCommand('mscode.browser.previewActiveFile', async (location?: 'tab' | 'overlay' | 'external') => {
    const tabStore = useTabStore.getState();
    const activeTab = tabStore.tabs.find((tb) => tb.id === tabStore.activeTabId);
    if (!activeTab?.filePath) {
      useBrowserStore.getState().openUrl('mono://newtab');
      return;
    }

    const saveBeforeRun = useSettingsStore.getState().settings['browser.preview.saveBeforeRun'] !== false;
    if (saveBeforeRun) {
      try {
        await commands.executeCommand('workbench.action.files.save');
      } catch {
        /* ignore if editor not dirty */
      }
    }

    await useBrowserStore.getState().openFile(activeTab.filePath, {
      location: location || undefined,
    });
  }, { title: t('Preview in Mono Browser'), category: t('Browser') });

  commands.registerCommand('mscode.browser.toggleOverlay', () => {
    const store = useBrowserStore.getState();
    if (store.tabs.length === 0) {
      store.newTab();
    }
    store.setOverlay({ open: !store.overlay.open });
  }, { title: t('Toggle Browser Overlay'), category: t('Browser') });

  commands.registerCommand('mscode.browser.devtools.toggle', () => {
    useBrowserStore.getState().toggleDevtools();
  }, { title: t('Toggle Browser Developer Tools'), category: t('Browser') });

  commands.registerCommand('mscode.browser.newTab', (url?: string) => {
    useBrowserStore.getState().newTab(url ? { url } : undefined);
    useTabStore.getState().addTab({
      id: MONO_BROWSER_TAB_ID,
      type: 'browser',
      title: t('Mono Browser'),
      icon: 'globe',
      showStatusBar: false,
      showBreadcrumb: false,
    });
  }, { title: t('New Browser Tab'), category: t('Browser') });

  commands.registerCommand('mscode.browser.focusAddress', () => {
    window.dispatchEvent(new CustomEvent('mono-browser:focus-address'));
  }, { title: t('Focus Browser Address Bar'), category: t('Browser') });
}
