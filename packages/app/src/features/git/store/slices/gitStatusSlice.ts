// src/features/git/store/slices/gitStatusSlice.ts

import type { StateCreator }    from 'zustand';
import { useDecorationStore }   from '@/features/explorer/store/decorationStore';
import { useTabStore }          from '@/store/tabStore';
import { usePaletteStore }      from '@/store/paletteStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useSettingsStore }     from '@/features/settings/store/settingsStore';
import { GitBackend }           from '../../core/GitBackend';
import { getCwd, notifyError, notifySuccess, syncDecorations, assertNative } from '../_helpers';
import type { GitState, StatusSlice, GitRepository } from '../../types';
import { t } from '@/core/l10n';

export const createStatusSlice: StateCreator<GitState, [], [], StatusSlice> = (set, get) => ({
  isGitRepo:           false,
  isLoading:           false,
  error:               null,
  stagedFiles:         [],
  unstagedFiles:       [],
  hasUpstream:         false,
  repositories:        [],
  isRebasing:          false,
  isMerging:           false,
  hasConflicts:        false,
  ahead:               0,
  behind:              0,
  upstream:            undefined,
  stashes:             [],
  tags:                [],
  showPartiallyStaged: true,

  // ── refresh ────────────────────────────────────────────────────────────────
  refresh: async () => {
    const cwd = getCwd();

    const clearGitState = (errMsg: string | null = null) => {
      set({
        isGitRepo: false,
        isLoading: false,
        stagedFiles: [],
        unstagedFiles: [],
        recentCommits: [],
        branches: [],
        tags: [],
        stashes: [],
        repositories: [],
        hasUpstream: false,
        upstream: undefined,
        ahead: 0,
        behind: 0,
        isRebasing: false,
        isMerging: false,
        hasConflicts: false,
        currentBranch: 'main',
        error: errMsg,
      });
      useDecorationStore.getState().clearDecorations();
    };

    if (!cwd || !assertNative('refresh')) {
      clearGitState();
      return;
    }

    const settings = useSettingsStore.getState().settings;
    set({ isLoading: true, error: null });

    try {
      await GitBackend.run('rev-parse --is-inside-work-tree', cwd, true);

      const [summary, commits, branches, stashes, tags] = await Promise.all([
        GitBackend.getStatusSummary(cwd),
        GitBackend.getRecentCommits(cwd),
        GitBackend.listBranches(cwd),
        GitBackend.getStashes(cwd),
        GitBackend.getTags(cwd),
      ]);

      const { staged, unstaged, branch, upstream, ahead, behind, isRebasing, isMerging, hasConflicts } = summary;
      const currentBranchObj = branches.find(b => b.isCurrent);
      let resolvedBranch = branch || currentBranchObj?.name || '';
      if (!resolvedBranch) {
        resolvedBranch = (await GitBackend.getCurrentBranch(cwd)) || 'main';
      }
      const resolvedUpstream = upstream ?? currentBranchObj?.upstream;
      const hasUpstream = Boolean(resolvedUpstream);
      const resolvedAhead = ahead || currentBranchObj?.ahead || 0;
      const resolvedBehind = behind || currentBranchObj?.behind || 0;

      const repoName = cwd.split('/').pop() || cwd;
      const repositories: GitRepository[] = [{
        id: cwd,
        name: repoName,
        path: cwd,
        branch: resolvedBranch,
        ahead: resolvedAhead,
        behind: resolvedBehind,
      }];

      // Setting: Show Partially Staged
      const showPartiallyStaged = settings['git.showPartiallyStaged'] ?? true;
      let finalUnstaged = unstaged;

      if (!showPartiallyStaged) {
        const stagedPaths = new Set(staged.map(f => f.path));
        finalUnstaged = unstaged.filter(f => !stagedPaths.has(f.path));
      }

      // Setting: Status Limit Warning
      const limit = settings['git.statusLimit'] ?? 10000;
      const ignoreWarning = settings['git.ignoreLimitWarning'] ?? false;
      const totalChanges = staged.length + finalUnstaged.length;

      if (totalChanges > limit && !ignoreWarning) {
        useNotificationStore.getState().addNotification({
          type: 'warning',
          title: t('Git Performance'),
          source: t('Git'),
          message: t('The repository has {0} changes, exceeding the limit of {1}. Some features may be slow.', totalChanges, limit),
        });
      }

      set({
        isGitRepo: true,
        isLoading: false,
        stagedFiles: staged,
        unstagedFiles: finalUnstaged,
        currentBranch: resolvedBranch,
        recentCommits: commits,
        branches,
        hasUpstream,
        upstream: resolvedUpstream,
        ahead: resolvedAhead,
        behind: resolvedBehind,
        repositories,
        isRebasing,
        isMerging,
        hasConflicts,
        stashes,
        tags,
        error: null,
        showPartiallyStaged,
      });
      syncDecorations(staged, finalUnstaged);
    } catch (e: any) {
      const isNotRepo = e?.message?.includes('not a git') || e?.message?.includes('fatal');
      clearGitState(isNotRepo ? null : (e?.message ?? t('Git error')));
    }
  },

  // ── stageFile / unstageFile / stageAll / unstageAll ────────────────────────
  stageFile: async (path) => {
    const cwd = getCwd(); if (!cwd || !assertNative('stageFile')) return;
    try { await GitBackend.stage(cwd, path); await get().refresh(); }
    catch (e: any) { notifyError(t('Stage Failed'), e?.message ?? t('Could not stage file')); }
  },
  unstageFile: async (path) => {
    const cwd = getCwd(); if (!cwd || !assertNative('unstageFile')) return;
    try { await GitBackend.unstage(cwd, path); await get().refresh(); }
    catch (e: any) { notifyError(t('Unstage Failed'), e?.message ?? t('Could not unstage file')); }
  },
  unstageAll: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('unstageAll')) return;
    try { await GitBackend.unstageAll(cwd); await get().refresh(); }
    catch (e: any) { notifyError(t('Unstage All Failed'), e?.message ?? t('Could not unstage all files')); }
  },
  stageAll: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('stageAll')) return;
    try { await GitBackend.stageAll(cwd); await get().refresh(); }
    catch (e: any) { notifyError(t('Stage All Failed'), e?.message ?? t('Could not stage all files')); }
  },

  // ── discardFile ───────────────────────────────────────────────────────────
  discardFile: async (path) => {
    const cwd = getCwd(); if (!cwd || !assertNative('discardFile')) return;
    const settings = useSettingsStore.getState().settings;

    const performDiscard = async () => {
      try { await GitBackend.discard(cwd, path); await get().refresh(); }
      catch (e: any) { notifyError(t('Discard Failed'), e?.message ?? t('Could not discard changes')); }
    };

    if (settings['git.confirmDiscard'] ?? true) {
      const notif = useNotificationStore.getState();
      const nid = notif.addNotification({
        type: 'confirmation',
        title: t('Discard Changes'),
        source: t('Git'),
        message: t('Are you sure you want to discard changes in "{0}"?', path),
        actions: [
          { label: t('Discard'), variant: 'type1', customStyle: { backgroundColor: '#d32f2f', color: '#fff', borderColor: '#d32f2f' }, onClick: () => { notif.removeNotification(nid); performDiscard(); } },
          { label: t('Cancel'), variant: 'type2', onClick: () => notif.removeNotification(nid) },
        ],
      });
    } else {
      await performDiscard();
    }
  },

  // ── discardAll ────────────────────────────────────────────────────────────
  discardAll: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('discardAll')) return;
    const settings = useSettingsStore.getState().settings;

    const performDiscardAll = async () => {
      try {
        const { unstagedFiles } = get();
        for (const f of unstagedFiles) await GitBackend.discard(cwd, f.path);
        await get().refresh();
      } catch (e: any) {
        notifyError(t('Discard All Failed'), e?.message ?? t('Could not discard all changes'));
      }
    };

    if (settings['git.confirmDiscard'] ?? true) {
      const notif = useNotificationStore.getState();
      const nid = notif.addNotification({
        type: 'confirmation',
        title: t('Discard All Changes'),
        source: t('Git'),
        message: t('Are you sure you want to discard ALL changes? This is irreversible!'),
        actions: [
          { label: t('Discard All'), variant: 'type1', customStyle: { backgroundColor: '#d32f2f', color: '#fff', borderColor: '#d32f2f' }, onClick: () => { notif.removeNotification(nid); performDiscardAll(); } },
          { label: t('Cancel'), variant: 'type2', onClick: () => notif.removeNotification(nid) },
        ],
      });
    } else {
      await performDiscardAll();
    }
  },

  // ── Stash ─────────────────────────────────────────────────────────────────
  stash: async (opts) => {
    const cwd = getCwd(); if (!cwd || !assertNative('stash')) return;
    const settings = useSettingsStore.getState().settings;

    const includeUntracked = opts?.includeUntracked ?? (settings['git.stashIncludeUntracked'] ?? true);
    const useCommitMsg = settings['git.useCommitInputAsStashMessage'] ?? false;

    const currentCommitMsg = (get() as any).commitMessage;
    const autoStashMsg = (useCommitMsg && currentCommitMsg) ? currentCommitMsg : '';

    const performStash = async (msg: string) => {
      set({ isLoading: true });
      try {
        await GitBackend.stash(cwd, msg, includeUntracked, opts?.staged);
        if (useCommitMsg && msg === currentCommitMsg) {
          (get() as any).setCommitMessage('');
        }
        notifySuccess(t('Stashed successfully.'));
        await get().refresh();
      } catch (e: any) {
        set({ isLoading: false });
        notifyError(t('Stash Failed'), e?.message);
      }
    };

    if (autoStashMsg) {
      await performStash(autoStashMsg);
    } else {
      usePaletteStore.getState().openInputBox(t('Stash message (optional)'), async (msg) => {
        await performStash(msg);
      });
    }
  },

  applyStash: async (latest) => {
    const cwd = getCwd(); if (!cwd || !assertNative('applyStash')) return;
    if (latest) {
      set({ isLoading: true });
      try { await GitBackend.stashApply(cwd); notifySuccess(t('Applied latest stash.')); await get().refresh(); }
      catch (e: any) { set({ isLoading: false }); notifyError(t('Apply Failed'), e?.message); }
      return;
    }
    const { stashes } = get();
    usePaletteStore.getState().openQuickPick(
      t('Select a stash to apply'),
      stashes.map(s => ({ id: s.index.toString(), label: `stash@{${s.index}}`, description: s.description, leftIcon: 'repo' })),
      async (selected) => {
        set({ isLoading: true });
        try { await GitBackend.stashApply(cwd, parseInt(selected.id, 10)); notifySuccess(t('Applied stash.')); await get().refresh(); }
        catch (e: any) { set({ isLoading: false }); notifyError(t('Apply Failed'), e?.message); }
      },
    );
  },

  popStash: async (latest) => {
    const cwd = getCwd(); if (!cwd || !assertNative('popStash')) return;
    if (latest) {
      set({ isLoading: true });
      try { await GitBackend.stashPop(cwd); notifySuccess(t('Popped latest stash.')); await get().refresh(); }
      catch (e: any) { set({ isLoading: false }); notifyError(t('Pop Failed'), e?.message); }
      return;
    }
    const { stashes } = get();
    usePaletteStore.getState().openQuickPick(
      t('Select a stash to pop'),
      stashes.map(s => ({ id: s.index.toString(), label: `stash@{${s.index}}`, description: s.description, leftIcon: 'repo' })),
      async (selected) => {
        set({ isLoading: true });
        try { await GitBackend.stashPop(cwd, parseInt(selected.id, 10)); notifySuccess(t('Popped stash.')); await get().refresh(); }
        catch (e: any) { set({ isLoading: false }); notifyError(t('Pop Failed'), e?.message); }
      },
    );
  },

  dropStash: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('dropStash')) return;
    const { stashes } = get();
    usePaletteStore.getState().openQuickPick(
      t('Select a stash to drop'),
      stashes.map(s => ({ id: s.index.toString(), label: `stash@{${s.index}}`, description: s.description, leftIcon: 'trash' })),
      async (selected) => {
        const stashRef = `stash@{${selected.id}}`;
        set({ isLoading: true });
        try { await GitBackend.stashDrop(cwd, parseInt(selected.id, 10)); notifySuccess(t('Dropped {0}.', stashRef)); await get().refresh(); }
        catch (e: any) { set({ isLoading: false }); notifyError(t('Drop Failed'), e?.message); }
      },
    );
  },

  dropAllStashes: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('dropAllStashes')) return;
    const notif = useNotificationStore.getState();
    const nid = notif.addNotification({
      type: 'confirmation',
      title: t('Drop All Stashes'),
      source: t('Git'),
      message: t('Are you sure you want to drop all stashes? This action cannot be undone.'),
      actions: [
        { label: t('Yes, drop all stashes'), variant: 'type1', customStyle: { backgroundColor: '#d32f2f', color: '#fff', borderColor: '#d32f2f' }, onClick: async () => { notif.removeNotification(nid); set({ isLoading: true }); try { await GitBackend.stashClear(cwd); notifySuccess(t('All stashes cleared.')); await get().refresh(); } catch (e: any) { set({ isLoading: false }); notifyError(t('Clear Failed'), e?.message); } } },
        { label: t('Cancel'), variant: 'type2', onClick: () => notif.removeNotification(nid) },
      ],
    });
  },

  viewStash: async (index?: number) => {
    const cwd = getCwd(); if (!cwd || !assertNative('viewStash')) return;
    const { stashes } = get();

    if (!stashes || stashes.length === 0) {
      notifyError(t('View Stash'), t('No stashes available.'));
      return;
    }

    const showStashFiles = async (stashIndex: number) => {
      const stashRef = `stash@{${stashIndex}}`;
      const stashLabel = `Stash@{${stashIndex}}`;
      set({ isLoading: true });
      try {
        const files = await GitBackend.getStashFiles(cwd, stashIndex);
        set({ isLoading: false });

        if (files.length === 0) {
          notifyError(t('View Stash'), t('No files modified in this stash.'));
          return;
        }

        usePaletteStore.getState().openQuickPick(
          t('Files modified in {0}', stashRef),
          files.map(f => ({ id: f, label: f, leftIcon: 'file' })),
          async (selected) => {
            const filePath = selected.id;
            const fileName = filePath.split('/').pop() || filePath;

            set({ isLoading: true });
            try {
              const stashedContent = await GitBackend.getFileContent(cwd, stashRef, filePath);

              useTabStore.getState().addTab({
                id: `diff-stash-${stashIndex}-${filePath}`,
                type: 'diff' as any,
                title: `${fileName} (${stashLabel})`,
                icon: 'git-compare',
                filePath: `${cwd}/${filePath}`,
                diffData: {
                  originalContent: stashedContent,
                  modifiedContent: null,
                  readOnly: true,
                  filePath: `${cwd}/${filePath}`,
                },
              } as any);
            } catch {
              notifyError(t('Diff Error'), t('Could not load diff for this file.'));
            } finally {
              set({ isLoading: false });
            }
          },
        );
      } catch (e: any) {
        set({ isLoading: false });
        notifyError(t('View Stash'), e?.message);
      }
    };

    if (index === undefined) {
      usePaletteStore.getState().openQuickPick(
        t('Select a stash to view'),
        stashes.map(s => ({ id: s.index.toString(), label: `stash@{${s.index}}: ${s.description}`, leftIcon: 'archive' })),
        (selected) => {
          void showStashFiles(parseInt(selected.id, 10));
        },
      );
    } else {
      await showStashFiles(index);
    }
  },
});