// src/features/git/ui/scm/fileRowMenu.ts
// Rich VS Code-parity file row context menu using MS Code's native menuStore.

import { useMenuStore, type MenuItem } from '@/store/menuStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useGitStore } from '../../store/gitStore';
import { getCwd } from '../../store/_helpers';
import { openGitDiff } from '../../components/GitChangesSection';
import type { GitChangedFile } from '../../types';
import { t } from '@/core/l10n';

function copyText(text: string, label: string) {
  if (navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).then(() => {
      useNotificationStore.getState().addNotification({
        type: 'info',
        title: t('Copied'),
        source: t('Git'),
        message: label,
      });
    });
  }
}

export function openFileRowContextMenu(
  x: number,
  y: number,
  file: GitChangedFile,
  isStaged: boolean,
): void {
  const store = useGitStore.getState();
  const cwd = getCwd() || '';
  const relPath = cwd && file.path.startsWith(`${cwd}/`)
    ? file.path.slice(cwd.length + 1)
    : file.path;
  const baseName = file.name || file.path.split('/').pop() || file.path;
  const dotIdx = baseName.lastIndexOf('.');
  const hasExt = dotIdx > 0 && dotIdx < baseName.length - 1;
  const extPattern = hasExt ? `*${baseName.slice(dotIdx)}` : '';
  const isUntracked = file.status === 'untracked';
  const hasSelection = store.selectedPaths.includes(file.path);

  const items: MenuItem[] = [
    {
      id: 'git-row-open-changes',
      label: t('Open Changes'),
      icon: 'git-compare',
      onClick: () => void openGitDiff(file, isStaged),
    },
    {
      id: 'git-row-open-file',
      label: t('Open File'),
      icon: 'file',
      onClick: () => {
        void commands.executeCommand('workbench.action.openFile', file.path);
      },
    },
    { id: 'sep-row-1', type: 'separator' },
    isStaged
      ? {
          id: 'git-row-unstage',
          label: t('Unstage Changes'),
          icon: 'remove',
          onClick: () => void store.unstageFile(file.path),
        }
      : {
          id: 'git-row-stage',
          label: t('Stage Changes'),
          icon: 'add',
          onClick: () => void store.stageFile(file.path),
        },
    ...(!isStaged
      ? [
          {
            id: 'git-row-discard',
            label: isUntracked ? t('Discard Untracked File') : t('Discard Changes'),
            icon: 'discard',
            onClick: () => void store.discardFile(file.path),
          },
        ]
      : []),
    {
      id: 'git-row-toggle-select',
      label: hasSelection ? t('Deselect File') : t('Select for Multi-Select'),
      icon: hasSelection ? 'check' : 'list-selection',
      onClick: () => store.toggleSelectedPath(file.path),
    },
    { id: 'sep-row-2', type: 'separator' },
    {
      id: 'git-row-ignore',
      label: t('Add to .gitignore'),
      icon: 'eye-closed',
      children: [
        {
          id: 'git-row-ignore-file',
          label: t('Ignore this file ({0})', baseName),
          onClick: () => void store.addToGitignore(file.path, 'file'),
        },
        ...(extPattern
          ? [
              {
                id: 'git-row-ignore-ext',
                label: t('Ignore extension ({0})', extPattern),
                onClick: () => void store.addToGitignore(file.path, 'extension'),
              },
            ]
          : []),
        ...(relPath.includes('/')
          ? [
              {
                id: 'git-row-ignore-folder',
                label: t('Ignore parent folder'),
                onClick: () => void store.addToGitignore(file.path, 'folder'),
              },
            ]
          : []),
      ],
    },
    { id: 'sep-row-3', type: 'separator' },
    {
      id: 'git-row-copy-path',
      label: t('Copy Path'),
      icon: 'copy',
      onClick: () => copyText(file.path, t('Copied file path.')),
    },
    {
      id: 'git-row-copy-rel',
      label: t('Copy Relative Path'),
      icon: 'copy',
      onClick: () => copyText(relPath, t('Copied relative path.')),
    },
    {
      id: 'git-row-reveal',
      label: t('Reveal in Explorer'),
      icon: 'folder-opened',
      onClick: () => {
        useSidebarStore.setState({ activePanel: 'explorer', state: 'expanded', lastActiveState: 'expanded' });
        useExplorerStore.getState().setSelectedPaths?.([file.path]);
      },
    },
    {
      id: 'git-row-history',
      label: t('View File History'),
      icon: 'history',
      onClick: () => void commands.executeCommand('workbench.action.showFileHistory', file.path),
    },
  ];

  useMenuStore.getState().openMenuDirect(x, y, items, 'top-left');
}
