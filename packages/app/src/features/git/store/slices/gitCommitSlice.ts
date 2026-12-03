// src/features/git/store/slices/gitCommitSlice.ts

import type { StateCreator }    from 'zustand';
import { useNotificationStore } from '@/store/notificationStore';
import { useSettingsStore }     from '@/features/settings/store/settingsStore';
import { gitAccess }            from '../../gitAccess'; 

import { GitBackend }           from '../../core/GitBackend';
import { handleGitAuthErrors }  from '../../utils/gitErrorHandler';
import { getCwd, notifyError, assertNative } from '../_helpers';
import type { GitState, CommitSlice } from '../../types';
import { projectAnalyticsService } from '@/core/services/projectAnalyticsService';
import { t } from '@/core/l10n';

export const createCommitSlice: StateCreator<GitState, [], [], CommitSlice> = (set, get) => ({
  recentCommits: [],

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

  // ── Helper to Validate Git Identity ────────────────────────────────────────
  _validateUserConfig: async (cwd: string): Promise<boolean> => {
    const settings = useSettingsStore.getState().settings;
    if (settings['git.requireGitUserConfig']) {
        
      // global git auth check
      const isAuth = gitAccess.isGloballyAuthenticated();
      
      if (!isAuth) {
        try {
          // Attempt to check if local config exists (assuming backend supports it)
          const name = await (GitBackend as any).getConfig?.(cwd, 'user.name');
          const email = await (GitBackend as any).getConfig?.(cwd, 'user.email');
          if (!name || !email) throw new Error();
        } catch (e) {
          // Trigger the smart menu instead of generic error
          handleGitAuthErrors(new Error('user.name missing'), t('Commit Failed'));
          return false;
        }
      }
    }
    return true;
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

    // Handle "Commit All" logic
    if (opts?.all) {
      if (stagedFiles.length === 0 && unstagedFiles.length === 0) {
        notifyError(t('Commit Failed'), t('No changes to commit.'));
        return;
      }
      set({ isLoading: true });
      try { await GitBackend.stageAll(cwd); } catch(e) {}
    } else if (stagedFiles.length === 0) {
      notifyError(t('Commit Failed'), t('No staged changes to commit.'));
      return;
    }

    set({ isLoading: true });
    try {
      const committedFilesCount = opts?.all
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
      await get()._executePostCommit(); // Auto Post-Commit Execution
    } catch (e: any) {
      set({ isLoading: false });
      handleGitAuthErrors(e, t('Commit Failed'));
    }
  },

  // ── commitAmend ───────────────────────────────────────────────────────────
  commitAmend: async (opts) => {
    const cwd = getCwd();
    const { commitMessage, stagedFiles, unstagedFiles, recentCommits } = get();
    if (!cwd || !assertNative('commitAmend')) return;
    if(unstagedFiles) {}; // dummy usage to prevent warning

    if (recentCommits.length === 0) {
      notifyError(t('Amend Failed'), t('No commits to amend.'));
      return;
    }

    if (!(await get()._validateUserConfig(cwd))) return;

    if (opts?.all) {
      set({ isLoading: true });
      try { await GitBackend.stageAll(cwd); } catch(e) {}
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