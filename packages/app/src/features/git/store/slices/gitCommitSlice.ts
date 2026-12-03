// src/features/git/store/slices/gitCommitSlice.ts

import type { StateCreator }    from 'zustand';
import { useNotificationStore } from '@/store/notificationStore';
import { useSettingsStore }     from '@/features/settings/store/settingsStore';
import { useGithubAuthStore }   from '@/store/githubAuthStore';
import { GitBackend }           from '../../core/GitBackend';
import { handleGitAuthErrors }  from '../../utils/gitErrorHandler';
import { promptGitUserIdentity } from '../../components/GitIdentityModal';
import { getCwd, notifyError, assertNative } from '../_helpers';
import type { GitState, CommitSlice } from '../../types';
import { projectAnalyticsService } from '@/core/services/projectAnalyticsService';
import { t } from '@/core/l10n';

export const createCommitSlice: StateCreator<GitState, [], [], CommitSlice> = (set, get) => ({
  recentCommits: [],
  commitFilesCache: {},

  // ── Helper to execute Post-Commit Commands ─────────────────────────────────
  _executePostCommit: async () => {
    const settings = useSettingsStore.getState().settings;
    const postCommand = settings['git.postCommitCommand'] ?? 'none';
    if (postCommand === 'push') {
      await get().push();
    } else if (postCommand === 'sync') {
      await get().sync();
    }
  },

  // ── Helper to Validate Git Identity (Local-first, offline-capable) ─────────
  _validateUserConfig: async (cwd: string): Promise<boolean> => {
    const settings = useSettingsStore.getState().settings;
    // Switch: when disabled, allow git itself to surface native errors
    if (!(settings['git.requireGitUserConfig'] ?? true)) {
      return true;
    }

    const { name, email } = await GitBackend.getUserIdentity(cwd);
    if (name && email) {
      return true;
    }

    // Optional convenience pre-fill ONLY from signed-in GitHub profile (never required for commit)
    const ghUser = useGithubAuthStore.getState().user;
    const prefillName = name || ghUser?.name || ghUser?.login || '';
    const prefillEmail =
      email ||
      ghUser?.email ||
      (ghUser?.login ? `${ghUser.login}@users.noreply.github.com` : '');

    const result = await promptGitUserIdentity({
      initialName: prefillName,
      initialEmail: prefillEmail,
      cwd,
    });
    if (!result) return false;

    try {
      await GitBackend.setConfig(cwd, 'user.name', result.name, result.scope);
      await GitBackend.setConfig(cwd, 'user.email', result.email, result.scope);
      return true;
    } catch (e: any) {
      notifyError(t('Git Config Failed'), e?.message ?? t('Could not save author identity.'));
      return false;
    }
  },

  fetchCommitFiles: async (hash: string) => {
    const cwd = getCwd();
    if (!cwd || !assertNative('fetchCommitFiles')) return [];
    const cacheKey = `${cwd}:${hash}`;
    const existing = get().commitFilesCache[cacheKey];
    if (existing) return existing;

    const files = await GitBackend.getCommitFiles(cwd, hash);
    set((s) => ({
      commitFilesCache: {
        ...s.commitFilesCache,
        [cacheKey]: files,
      },
    }));
    return files;
  },

  // ── commit ────────────────────────────────────────────────────────────────
  commit: async (opts) => {
    const cwd = getCwd();
    const { commitMessage, stagedFiles, unstagedFiles } = get();
    if (!cwd || !assertNative('commit')) return;

    if (!commitMessage.trim()) {
      notifyError(t('Commit Failed'), t('Commit message cannot be empty.'));
      return;
    }

    if (!(await get()._validateUserConfig(cwd))) return;

    // Handle "Commit All" logic or Smart Commit when no files explicitly staged
    const settings = useSettingsStore.getState().settings;
    const smartCommit = Boolean(settings['git.enableSmartCommit']);
    const shouldCommitAll = Boolean(opts?.all || (stagedFiles.length === 0 && smartCommit));

    if (shouldCommitAll) {
      if (stagedFiles.length === 0 && unstagedFiles.length === 0) {
        notifyError(t('Commit Failed'), t('No changes to commit.'));
        return;
      }
      set({ isLoading: true });
      try { await GitBackend.stageAll(cwd); } catch { /* handled on commit */ }
    } else if (stagedFiles.length === 0) {
      notifyError(t('Commit Failed'), t('No staged changes to commit.'));
      return;
    }

    set({ isLoading: true });
    try {
      const committedFilesCount = shouldCommitAll
        ? stagedFiles.length + unstagedFiles.length
        : stagedFiles.length;
      const committedMessage = commitMessage;
      await GitBackend.commit(cwd, commitMessage, { signoff: opts?.signoff });
      set({ commitMessage: '' });
      useNotificationStore.getState().addNotification({
        type: 'success', title: t('Git'), source: t('Git'),
        message: t('Committed successfully.'),
      });
      await get().refresh();
      const latestCommit = get().recentCommits[0];
      void projectAnalyticsService.recordGitCommit({
        workspacePath: cwd,
        hash: latestCommit?.hash,
        branch: (get() as any).currentBranch,
        filesChanged: committedFilesCount,
        message: committedMessage,
        authorEmail: (latestCommit as any)?.email,
      });
      await get()._executePostCommit();
    } catch (e: any) {
      set({ isLoading: false });
      handleGitAuthErrors(e, t('Commit Failed'));
    }
  },

  // ── commitAmend ───────────────────────────────────────────────────────────
  commitAmend: async (opts) => {
    const cwd = getCwd();
    const { commitMessage, stagedFiles, recentCommits } = get();
    if (!cwd || !assertNative('commitAmend')) return;

    if (recentCommits.length === 0) {
      notifyError(t('Amend Failed'), t('No commits to amend.'));
      return;
    }

    if (!(await get()._validateUserConfig(cwd))) return;

    if (opts?.all) {
      set({ isLoading: true });
      try { await GitBackend.stageAll(cwd); } catch { /* ignore */ }
    } else if (stagedFiles.length === 0 && !commitMessage.trim()) {
      notifyError(t('Amend Failed'), t('No staged changes or new message to amend.'));
      return;
    }

    set({ isLoading: true });
    try {
      const amendedMessage = commitMessage;
      await GitBackend.commitAmend(cwd, commitMessage, { signoff: opts?.signoff });
      set({ commitMessage: '' });
      useNotificationStore.getState().addNotification({
        type: 'success', title: t('Git'), source: t('Git'),
        message: t('Commit amended successfully.'),
      });
      await get().refresh();
      const latestCommit = get().recentCommits[0];
      void projectAnalyticsService.recordGitCommit({
        workspacePath: cwd,
        hash: latestCommit?.hash,
        branch: (get() as any).currentBranch,
        filesChanged: Math.max(1, stagedFiles.length),
        isAmend: true,
        message: amendedMessage,
        authorEmail: (latestCommit as any)?.email,
      });
      await get()._executePostCommit();
    } catch (e: any) {
      set({ isLoading: false });
      handleGitAuthErrors(e, t('Amend Failed'));
    }
  },

  // ── commitAndPush ─────────────────────────────────────────────────────────
  commitAndPush: async () => {
    const { commit, push, stagedFiles, commitMessage } = get();
    if (!commitMessage.trim()) { notifyError(t('Commit Failed'), t('Commit message cannot be empty.')); return; }
    if (!stagedFiles.length)   { notifyError(t('Commit Failed'), t('No staged changes to commit.')); return; }
    await commit();
    if (!get().commitMessage) await push();
  },

  // ── commitAndSync ─────────────────────────────────────────────────────────
  commitAndSync: async () => {
    const { commit, sync, stagedFiles, commitMessage } = get();
    if (!commitMessage.trim()) { notifyError(t('Commit Failed'), t('Commit message cannot be empty.')); return; }
    if (!stagedFiles.length)   { notifyError(t('Commit Failed'), t('No staged changes to commit.')); return; }
    await commit();
    if (!get().commitMessage) {
      await sync();
    }
  },

  // ── undoLastCommit ────────────────────────────────────────────────────────
  undoLastCommit: async () => {
    const cwd = getCwd();
    if (!cwd || !assertNative('undoLastCommit')) return;

    const { recentCommits } = get();
    if (recentCommits.length === 0) {
      notifyError(t('Undo Failed'), t('No commits to undo.'));
      return;
    }

    const notif = useNotificationStore.getState();
    let nid = '';
    nid = notif.addNotification({
      type: 'confirmation', title: t('Undo Last Commit'), source: t('Git'),
      message: t('Move "{0}" back to staged changes? (soft reset — changes are kept)', recentCommits[0]?.message ?? ''),
      actions: [
        {
          label: t('Undo Commit'), variant: 'type1',
          onClick: async () => {
            notif.removeNotification(nid);
            set({ isLoading: true });
            try {
              await GitBackend.undoLastCommit(cwd);
              await get().refresh();
            } catch (e: any) {
              set({ isLoading: false });
              notifyError(t('Undo Failed'), e?.message ?? t('Could not undo last commit'));
            }
          },
        },
        { label: t('Cancel'), variant: 'type2', onClick: () => notif.removeNotification(nid) },
      ],
    });
  },

  // ── cherryPickCommit ──────────────────────────────────────────────────────
  cherryPickCommit: async (hash: string) => {
    const cwd = getCwd();
    if (!cwd || !assertNative('cherryPickCommit')) return;
    if (!(await get()._validateUserConfig(cwd))) return;

    const notif = useNotificationStore.getState();
    let nid = '';
    nid = notif.addNotification({
      type: 'confirmation',
      title: t('Cherry-pick Commit'),
      source: t('Git'),
      message: t('Apply changes from commit {0} onto current branch?', hash.slice(0, 7)),
      actions: [
        {
          label: t('Cherry-pick'),
          variant: 'type1',
          onClick: async () => {
            notif.removeNotification(nid);
            set({ isLoading: true });
            try {
              await GitBackend.cherryPick(cwd, hash);
              notif.addNotification({
                type: 'success',
                title: t('Git'),
                source: t('Git'),
                message: t('Cherry-picked {0} successfully.', hash.slice(0, 7)),
              });
              await get().refresh();
            } catch (e: any) {
              set({ isLoading: false });
              await get().refresh();
              notifyError(t('Cherry-pick Failed'), e?.message ?? t('Could not cherry-pick commit.'));
            }
          },
        },
        { label: t('Cancel'), variant: 'type2', onClick: () => notif.removeNotification(nid) },
      ],
    });
  },

  // ── revertCommit ──────────────────────────────────────────────────────────
  revertCommit: async (hash: string) => {
    const cwd = getCwd();
    if (!cwd || !assertNative('revertCommit')) return;
    if (!(await get()._validateUserConfig(cwd))) return;

    const notif = useNotificationStore.getState();
    let nid = '';
    nid = notif.addNotification({
      type: 'confirmation',
      title: t('Revert Commit'),
      source: t('Git'),
      message: t('Create a new commit reverting changes from {0}?', hash.slice(0, 7)),
      actions: [
        {
          label: t('Revert Commit'),
          variant: 'type1',
          onClick: async () => {
            notif.removeNotification(nid);
            set({ isLoading: true });
            try {
              await GitBackend.revertCommit(cwd, hash);
              notif.addNotification({
                type: 'success',
                title: t('Git'),
                source: t('Git'),
                message: t('Reverted {0} successfully.', hash.slice(0, 7)),
              });
              await get().refresh();
            } catch (e: any) {
              set({ isLoading: false });
              await get().refresh();
              notifyError(t('Revert Failed'), e?.message ?? t('Could not revert commit.'));
            }
          },
        },
        { label: t('Cancel'), variant: 'type2', onClick: () => notif.removeNotification(nid) },
      ],
    });
  },

  // ── abortRebase ───────────────────────────────────────────────────────────
  abortRebase: async () => {
    const cwd = getCwd();
    if (!cwd || !assertNative('abortRebase')) return;
    set({ isLoading: true });
    try {
      await GitBackend.abortRebase(cwd);
      useNotificationStore.getState().addNotification({
        type: 'success', title: t('Git'), source: t('Git'),
        message: t('Rebase aborted successfully.'),
      });
      await get().refresh();
    } catch (e: any) {
      set({ isLoading: false });
      notifyError(t('Abort Failed'), e?.message ?? t('Could not abort rebase'));
    }
  },
});