// src/features/extensions/extensionsBootstrap.ts

import { sidebarRegistry } from '@/core/extensionAPI/registry/sidebarRegistry';
import { useExtensionStore } from './store/extensionStore';
import { useFilePickerStore } from '@/store/filePickerStore';
import { MarketplaceSection } from './components/MarketplaceSection';
import { InstalledSection } from './components/InstalledSection';
import { ExtensionSearchWrapper } from './components/ExtensionSearchWrapper';
import { installMsxtExtensionWithFeedback } from './services/msxtIconService';
import { t } from '@/core/l10n';
import './ExtensionsPanel.css';

export function bootstrapExtensions() {
  sidebarRegistry.registerPanel({
    activityBarId: 'extensions',
    
    header: {
      title: 'Extensions',
      maxOverflow: 0,
      actions: [
        {
          id: 'refresh-ext', 
          icon: 'refresh', 
          label: 'Check for Updates', 
          order:0,
          onClick: () => useExtensionStore.getState().fetchMarketplace(0, true) 
        },
        { type: 'separator', id: 'sep-1' },
        {
          id: 'install-local',
          label: 'Install from msxt/zip',
          icon: 'folder', 
          order:2,
          onClick: async () => {
            const selectedPath = await useFilePickerStore.getState().showPicker({
              mode: 'file', title: 'Select MS Code Extension', buttonText: 'Install', filters: [{ label: 'Extension Packages', extensions: ['msxt', 'zip'] }]
            });
            if (selectedPath) {
              const lower = selectedPath.toLowerCase();
              if (!lower.endsWith('.msxt') && !lower.endsWith('.zip')) {
                const { useNotificationStore } = await import('@/store/notificationStore');
                useNotificationStore.getState().addNotification({
                  type: 'error',
                  title: t('Invalid Extension Package'),
                  message: t('Please select a .msxt or .zip extension package.'),
                  source: t('Extensions'),
                });
              } else {
                await installMsxtExtensionWithFeedback(selectedPath);
              }
            }
          }
        },
        { type: 'separator', id: 'sep-2' , order: 4},
        {
          id: 'link-local',
          label: 'Link Local Extension',
          icon: 'vm-connect',
          order: 3,
          onClick: async () => {
            const selectedPath = await useFilePickerStore.getState().showPicker({
              mode: 'folder', 
              title: 'Select Extension Folder', 
              buttonText: 'Link' , 
              requiredFiles: ['manifest.json', 'manifest.jsonc']
            });
            if (selectedPath) {
              await useExtensionStore.getState().linkLocalExtension(selectedPath);
            }
          }
        },
        {
          id: 'manage-extensions',
          label: 'Manage',
          order:1,
          icon: 'symbol-property',
          children: [
            { id: 'enable-all', label: 'Enable All Extensions', onClick: () => useExtensionStore.getState().enableAll() },
            { id: 'disable-all', label: 'Disable All Extensions', onClick: () => useExtensionStore.getState().disableAll() }
          ]
        },
        {
          id: 'refresh-ext-local', 
          icon: 'refresh', 
          label: 'Reload Linked Extensions', 
          order: 4,
          onClick: async () => {
            await useExtensionStore.getState().reloadLinkedExtensions();
          } 
        }
      ],
    },
    
    sections: [
      {
        id: 'ext-search',
        title: '', // Title = ""  =>  Behave as block 
        content: ExtensionSearchWrapper,
        showGuideLine: false,
        hidden: false,
        defaultExpanded: true,
      },
      {
        id: 'store',
        title: 'EXTENSIONS STORE',
        content: MarketplaceSection,
        showGuideLine: false,
        fillHeight: true,
        scrollX: false,
        sticky: true,
        stickyTop: 0,
        stickyZIndex: 40,
        defaultHeight: 400,
        defaultExpanded: false,
        actions: [
          { id: 'sort-popular', icon: 'sort-precedence', label: 'Sort by Popularity' }
        ]
      },
      {
        id: 'ext-installed',
        title: 'INSTALLED',
        content: InstalledSection,
        showGuideLine: false,
        defaultExpanded: true,
        defaultHeight: 100,
        minHeight: 80,
      },
    ],
  });
}