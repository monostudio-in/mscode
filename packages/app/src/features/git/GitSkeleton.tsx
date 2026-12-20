// src/features/git/GitSkeleton.tsx

import React from 'react';
import { sidebarRegistry } from '@/core/extensionAPI/registry/sidebarRegistry';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { t, useLocale } from '@/core/l10n';
import { useGitStore } from './store/gitStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { getDisplayBaseName } from '@/features/workspace/workspacePathResolver';

import { getChangesActions } from './menu/actions';
import type { MenuItem } from '@/store/menuStore';

import { GitChangesSection } from './components/GitChangesSection';
import { GitRepositoriesSection } from './components/GitRepositoriesSection';
import { GitHistorySection } from './components/GitHistorySection';
import { GitStashesSection } from './components/GitStashesSection';
import { GitTagsSection } from './components/GitTagsSection';
import { GitEmptyState } from './components/GitEmptyState';

import './Git.css';

const CommitsTitle: React.FC = () => {
  useLocale();
  const recentCommits = useGitStore(state => state.recentCommits) || [];
  return (
    <span style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
      {t('Commit History ({0})', recentCommits.length)}
    </span>
  );
};

const StashesTitle: React.FC = () => {
  useLocale();
  const stashes = useGitStore(state => state.stashes) || [];
  return (
    <span style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
      {t('Stashes ({0})', stashes.length)}
    </span>
  );
};

const TagsTitle: React.FC = () => {
  useLocale();
  const tags = useGitStore(state => state.tags) || [];
  return (
    <span style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
      {t('Tags ({0})', tags.length)}
    </span>
  );
};

export function bootstrapGitPanel() {
  const registerSidebarView = (
    isGitRepo: boolean,
    isParentRepo: boolean,
    activeRepoRoot: string | null,
    hasLocalRepo: boolean,
  ) => {
    const settings = useSettingsStore.getState().settings;
    const isEnabled = settings['git.enabled'] ?? true;

    if (!isGitRepo) {
      sidebarRegistry.registerPanel({
        activityBarId: 'git',
        header: { title: 'Source Control' },
        sections: [
          {
            id: 'git-empty',
            title: '',
            content: GitEmptyState,
            defaultExpanded: true,
            fillHeight: true,
          },
        ],
      });
      return;
    }

    const parentRepoName = isParentRepo && activeRepoRoot
      ? getDisplayBaseName(activeRepoRoot, activeRepoRoot)
      : null;
    const headerTitle = parentRepoName
      ? `Source Control: ${parentRepoName} (parent)`
      : 'Source Control';

    sidebarRegistry.registerPanel({
      activityBarId: 'git',
      header: {
        title: headerTitle,
        maxOverflow: hasLocalRepo ? 2 : 3,
        actions: isEnabled ? () => {
          const actions: MenuItem[] = [
            {
              id: 'git-refresh',
              icon: 'refresh',
              label: 'Refresh',
              order: 0,
              onClick: () => useGitStore.getState().refresh({ userInitiated: true }),
            },
            {
              id: 'git-virtual-cleanup',
              icon: 'trash',
              label: 'Virtual Git Storage Cleanup…',
              order: 0.1,
              onClick: () => commands.executeCommand('git.cleanupVirtualRepos'),
            },
          ];
          if (!hasLocalRepo) {
            actions.push({
              id: 'git-init-local',
              icon: 'repo',
              label: 'Initialize Repository in Current Folder',
              order: 0.2,
              onClick: () => useGitStore.getState().initRepo(),
            });
          }
          actions.push({
            id: 'git-views-container',
            label: 'Views',
            flat: true,
            order: 1,
            views: [
              {
                id: 'toggle-git-sections',
                packIn: null,
                order: 1,
                children: [
                  { id: 'repositories', label: 'Repositories', order: 1 },
                  { id: 'changes', label: 'Changes', disabled: true, order: 2 },
                  { id: 'commits', label: 'Commit History', order: 3 },
                  { id: 'stashes', label: 'Stashes', order: 4 },
                  { id: 'tags', label: 'Tags', order: 5 },
                ],
              },
            ],
          });
          return actions;
        } : [],
      },
      sections: isEnabled ? [
        {
          id: 'repositories',
          title: 'Repositories',
          content: GitRepositoriesSection,
          showGuideLine: false,
          defaultExpanded: true,
          maxOverflow: 0,
          fillHeight: false,
          defaultHeight: 'auto',
          scrollX: true,
          sticky: true,
          stickyTop: 0,
          stickyZIndex: 40,
          actions: () => {
            const sortMode = useGitStore.getState().sortMode;
            return [
              {
                id: 'discovery',
                label: 'Sort by Discovery Time',
                checked: sortMode === 'discovery',
                onClick: () => {
                  useGitStore.getState().setSortMode('discovery');
                  sidebarRegistry.updateSection('git', 'repositories', {});
                },
              },
              {
                id: 'name',
                label: 'Sort by Name',
                checked: sortMode === 'name',
                onClick: () => {
                  useGitStore.getState().setSortMode('name');
                  sidebarRegistry.updateSection('git', 'repositories', {});
                },
              },
              {
                id: 'path',
                label: 'Sort by Path',
                checked: sortMode === 'path',
                onClick: () => {
                  useGitStore.getState().setSortMode('path');
                  sidebarRegistry.updateSection('git', 'repositories', {});
                },
              },
            ];
          },
        },
        {
          id: 'changes',
          title: 'Changes',
          permanent: true,
          content: GitChangesSection,
          showGuideLine: false,
          fillHeight: true,
          defaultExpanded: true,
          maxOverflow: 2,
          defaultHeight: 330,
          scrollX: true,
          sticky: true,
          stickyTop: 0,
          stickyZIndex: 40,
          actions: getChangesActions,
        },
        {
          id: 'commits',
          title: <CommitsTitle />,
          viewLabel: 'Commit History',
          content: GitHistorySection,
          showGuideLine: false,
          defaultExpanded: false,
          maxOverflow: 1,
          fillHeight: true,
          scrollX: true,
          sticky: true,
          stickyTop: 0,
          stickyZIndex: 40,
          defaultHeight: 230,
          actions: () => [
            {
              id: 'git-open-graph',
              icon: 'repo-forked',
              label: 'Open Commit Graph',
              onClick: () => commands.executeCommand('git.openGraph'),
            },
          ],
        },
        {
          id: 'stashes',
          title: <StashesTitle />,
          viewLabel: 'Stashes',
          content: GitStashesSection,
          showGuideLine: false,
          defaultExpanded: false,
          maxOverflow: 1,
          fillHeight: true,
          scrollX: true,
          sticky: true,
          stickyTop: 0,
          stickyZIndex: 40,
          actions: () => [
            {
              id: 'drop-all',
              icon: 'trash',
              label: 'Drop All Stashes',
              disabled: useGitStore.getState().stashes.length === 0,
              onClick: () => useGitStore.getState().dropAllStashes(),
            },
          ],
        },
        {
          id: 'tags',
          title: <TagsTitle />,
          viewLabel: 'Tags',
          content: GitTagsSection,
          defaultExpanded: false,
          maxOverflow: 2,
          fillHeight: true,
          scrollX: true,
          sticky: true,
          stickyTop: 0,
          stickyZIndex: 40,
          actions: () => {
            const st = useGitStore.getState();
            return [
              {
                id: 'create-tag',
                icon: 'add',
                label: 'Create Tag...',
                onClick: () => st.createTag(),
              },
              {
                id: 'push-tags',
                icon: 'cloud-upload',
                label: 'Push Tags',
                disabled: st.tags.length === 0 || !st.hasUpstream,
                onClick: () => st.pushTags(),
              },
              {
                id: 'delete-tag',
                icon: 'trash',
                label: 'Delete Tag...',
                disabled: st.tags.length === 0,
                onClick: () => st.deleteTag(),
              },
            ];
          },
        },
      ] : [],
    });
  };

  const initialState = useGitStore.getState();
  registerSidebarView(
    initialState.isGitRepo,
    initialState.isParentRepo,
    initialState.activeRepoRoot,
    initialState.hasLocalRepo,
  );

  useGitStore.subscribe((state, prevState) => {
    if (
      state.isGitRepo !== prevState.isGitRepo ||
      state.isParentRepo !== prevState.isParentRepo ||
      state.activeRepoRoot !== prevState.activeRepoRoot ||
      state.hasLocalRepo !== prevState.hasLocalRepo
    ) {
      registerSidebarView(
        state.isGitRepo,
        state.isParentRepo,
        state.activeRepoRoot,
        state.hasLocalRepo,
      );
      return;
    }
    if (!state.isGitRepo) return;

    if (
      state.stagedFiles !== prevState.stagedFiles ||
      state.unstagedFiles !== prevState.unstagedFiles ||
      state.isRebasing !== prevState.isRebasing ||
      state.hasUpstream !== prevState.hasUpstream ||
      state.stashes !== prevState.stashes ||
      state.tags !== prevState.tags ||
      state.recentCommits !== prevState.recentCommits
    ) {
      sidebarRegistry.updateSection('git', 'changes', {});
      sidebarRegistry.updateSection('git', 'stashes', {});
      sidebarRegistry.updateSection('git', 'tags', {});
    }
  });
}