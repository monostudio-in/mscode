// src/core/bootstrap/actions/settingsActions.ts
// Workbench commands for UI Settings, User Settings (JSON), Workspace Settings (JSON), and Default Settings (JSON).

import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useTabStore } from '@/store/tabStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import {
  DEFAULT_SETTINGS_VIRTUAL_URI,
  useSettingsStore,
  USER_SETTINGS_VIRTUAL_URI,
} from '@/features/settings/store/settingsStore';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { EMPTY_SETTINGS_JSONC_TEMPLATE } from '@/utils/jsoncUtils';
import { toast } from '@/store/toastStore';

export function registerSettingsActions(): void {
  commands.registerCommand(
    'workbench.action.openSettings',
    (searchQuery?: string) => {
      useTabStore.getState().addTab({
        id: 'mscode://internal/settings.ui',
        type: 'settings',
        title: 'Settings',
        icon: 'settings',
      });
      if (typeof searchQuery === 'string' && searchQuery.trim()) {
        const q = searchQuery.trim();
        requestAnimationFrame(() => {
          document.dispatchEvent(new CustomEvent('ms-settings-search', { detail: q }));
        });
        setTimeout(() => {
          document.dispatchEvent(new CustomEvent('ms-settings-search', { detail: q }));
        }, 120);
      }
    },
    { title: 'Open Settings', category: 'Preferences', icon: 'settings', shortcut: 'Ctrl+,' },
  );

  commands.registerCommand(
    'workbench.action.openSettingsJson',
    () => {
      useTabStore.getState().addTab({
        id: USER_SETTINGS_VIRTUAL_URI,
        type: 'code',
        title: 'settings.json',
        icon: 'json',
        filePath: USER_SETTINGS_VIRTUAL_URI,
      });
    },
    {
      title: 'Preferences: Open User Settings (JSON)',
      category: 'Preferences',
      icon: 'json',
    },
  );

  commands.registerCommand(
    'workbench.action.openWorkspaceSettingsFile',
    async () => {
      const ws =
        useExplorerStore.getState().workspacePath ||
        useSettingsStore.getState().workspacePath;
      if (!ws) {
        toast.warning('Open a workspace folder first.');
        return;
      }

      const { settings } = useSettingsStore.getState();
      const folderName = workspaceConfigService.getConfigFolderName(settings);
      const filePath = workspaceConfigService.getFilePath(ws, 'settings.json', folderName);

      // Read-only inspect: never create `.mscode/`, `settings.json`, or modify `.gitignore` on open.
      const existing = await workspaceConfigService.readWorkspaceSettingsResult(ws, folderName);
      if (existing.status === 'missing') {
        const existingVs = useEditorViewStateStore.getState().viewStates[filePath];
        if (!existingVs?.isDirty && existingVs?.content === undefined) {
          useEditorViewStateStore.getState().updateViewState(filePath, {
            content: EMPTY_SETTINGS_JSONC_TEMPLATE,
            isDirty: false,
          });
        }
      }

      useTabStore.getState().addTab({
        id: filePath,
        type: 'code',
        title: 'settings.json',
        icon: 'json',
        filePath,
      });
    },
    {
      title: 'Preferences: Open Workspace Settings (JSON)',
      category: 'Preferences',
      icon: 'json',
      when: 'workspacePath',
    },
  );

  commands.registerCommand(
    'workbench.action.openRawDefaultSettings',
    () => {
      useTabStore.getState().addTab({
        id: DEFAULT_SETTINGS_VIRTUAL_URI,
        type: 'code',
        title: 'Default Settings',
        icon: 'json',
        filePath: DEFAULT_SETTINGS_VIRTUAL_URI,
        readOnly: true,
      });
    },
    {
      title: 'Preferences: Open Default Settings (JSON)',
      category: 'Preferences',
      icon: 'lock',
    },
  );

  commands.registerCommand(
    'workbench.action.showAbout',
    () => {
      void import('@/ui/components/Modal/AboutDialog').then((m) => m.openAboutModal());
    },
    {
      title: 'Help: About MS Code',
      category: 'Help',
      icon: 'info',
    },
  );

  commands.registerCommand(
    'workbench.action.showChangelog',
    () => {
      void import('@/ui/components/Modal/AboutDialog').then((m) => m.openChangelogTab());
    },
    {
      title: 'Help: Show Release Notes / Changelog',
      category: 'Help',
      icon: 'book',
    },
  );

  commands.registerCommand(
    'workbench.action.openThirdPartyNotices',
    () => {
      void import('@/ui/components/Modal/AboutDialog').then((m) => m.openThirdPartyNoticesTab());
    },
    {
      title: 'Help: Open Source Licenses / Third-Party Notices',
      category: 'Help',
      icon: 'law',
    },
  );
}
