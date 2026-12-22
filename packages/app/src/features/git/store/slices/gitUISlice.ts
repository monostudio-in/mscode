// src/features/git/store/slices/gitUISlice.ts

import type { StateCreator } from 'zustand';
import { useSettingsStore }  from '@/features/settings/store/settingsStore';
import { readWorkspaceViewMode, writeWorkspaceViewMode } from '../../ui/scm/viewModeStorage';
import { getWorkspaceCwd }   from '../_helpers';
import type { GitState, UISlice, GitSortMode, GitViewMode } from '../../types';

export const createUISlice: StateCreator<GitState, [], [], UISlice> = (set) => {
  // Read initial settings
  const settings = useSettingsStore.getState().settings;
  const initialSort = (settings['git.defaultChangesSortOrder'] ?? 'discovery') as GitSortMode;
  const defaultView = (settings['scm.defaultViewMode'] ?? 'tree') as GitViewMode;
  const initialView = readWorkspaceViewMode(getWorkspaceCwd() || '', defaultView);

  return {
    commitMessage:     '',
    showRepositories:  true,
    showChanges:       true,
    sortMode:          initialSort,
    viewMode:          initialView,
    selectedPaths:     [],
    commitOptionsOpen: false,
    commitEditorOpen:  false,
    commitFlags:       {},

    remotesSheetOpen:   false,
    worktreesSheetOpen: false,
    reflogSheetOpen:    false,
    sshSheetOpen:       false,
    compareDiffState:   null,
    mergeEditorFile:    null,

    stagedSectionExpanded:   true,
    unstagedSectionExpanded: true,
    mergeSectionExpanded:    true,
    expandedChangeFolders:   {},
    busyActions:             {},
    isIdentityLoading:       false,

    setCommitMessage:   (msg)  => set({ commitMessage: msg }),
    toggleRepositories: ()     => set(s => ({ showRepositories: !s.showRepositories })),
    toggleChanges:      ()     => set(s => ({ showChanges: !s.showChanges })),
    setSortMode:        (mode: GitSortMode) => set({ sortMode: mode }),
    setViewMode:        (mode: GitViewMode) => {
      const ws = getWorkspaceCwd() || '';
      writeWorkspaceViewMode(ws, mode);
      set({ viewMode: mode });
    },
    toggleSelectedPath: (path) => set(s => ({
      selectedPaths: s.selectedPaths.includes(path)
        ? s.selectedPaths.filter(p => p !== path)
        : [...s.selectedPaths, path],
    })),
    setSelectedPaths: (paths) => set({ selectedPaths: Array.from(new Set(paths)) }),
    clearSelection:   ()      => set({ selectedPaths: [] }),
    setCommitOptionsOpen: (open) => set({ commitOptionsOpen: open }),
    setCommitEditorOpen:  (open) => set({ commitEditorOpen: open }),
    setCommitFlags:   (flags) => set(s => ({ commitFlags: { ...s.commitFlags, ...flags } })),
    resetCommitFlags: ()      => set({ commitFlags: {} }),
    setRemotesSheetOpen:   (open) => set({ remotesSheetOpen: open }),
    setWorktreesSheetOpen: (open) => set({ worktreesSheetOpen: open }),
    setReflogSheetOpen:    (open) => set({ reflogSheetOpen: open }),
    setSshSheetOpen:       (open) => set({ sshSheetOpen: open }),
    setCompareDiffState:   (state) => set({ compareDiffState: state }),
    setMergeEditorFile:    (filePath) => set({ mergeEditorFile: filePath }),
    openMergeEditor: (filePath) => {
      set({ mergeEditorFile: filePath });
      void import('@/store/tabStore').then(({ useTabStore }) => {
        const name = filePath.split('/').pop() || filePath;
        useTabStore.getState().addTab({
          id: `merge-editor:${filePath}`,
          title: `Merge: ${name}`,
          type: 'mergeEditor',
          filePath,
          icon: 'git-merge',
          isDirty: false,
        });
      });
    },

    setStagedSectionExpanded:   (v) => set({ stagedSectionExpanded: v }),
    setUnstagedSectionExpanded: (v) => set({ unstagedSectionExpanded: v }),
    setMergeSectionExpanded:    (v) => set({ mergeSectionExpanded: v }),
    setChangeFolderExpanded: (path, expanded) => set(s => {
      const next = { ...s.expandedChangeFolders };
      if (expanded) next[path] = true;
      else delete next[path];
      return { expandedChangeFolders: next };
    }),
    setExpandedChangeFolders: (paths, expanded) => set(s => {
      const next = { ...s.expandedChangeFolders };
      for (const p of paths) {
        if (expanded) next[p] = true;
        else delete next[p];
      }
      return { expandedChangeFolders: next };
    }),
    replaceExpandedChangeFolders: (map) => set({ expandedChangeFolders: map }),
    setBusyAction: (key, busy) => set(s => {
      if (busy) {
        if (s.busyActions[key]) return s;
        return { busyActions: { ...s.busyActions, [key]: true } };
      }
      if (!s.busyActions[key]) return s;
      const next = { ...s.busyActions };
      delete next[key];
      return { busyActions: next };
    }),
  };
};