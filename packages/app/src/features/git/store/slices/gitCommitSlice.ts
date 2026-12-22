// src/features/git/store/slices/gitCommitSlice.ts

import type { StateCreator }    from 'zustand';
import { Capacitor }            from '@capacitor/core';
import { useNotificationStore } from '@/store/notificationStore';
import { usePaletteStore }      from '@/store/paletteStore';
import { useSettingsStore }     from '@/features/settings/store/settingsStore';
import { useGithubAuthStore }   from '@/store/githubAuthStore';
import { GitBackend }           from '../../core/GitBackend';
import { isProtectedBranch }    from '../../core/ops/branchTools';
import { handleGitAuthErrors }  from '../../utils/gitErrorHandler';
import { promptGitUserIdentity } from '../../components/gitIdentityPromptStore';
import { useGitP0PromptStore }  from '../gitP0PromptStore';
import { pushCommitMessageHistory } from '../../ui/scm/commitMessageHistory';
import { useCommitMessageProviderStore } from '../../api/commitMessageProviders';
import { MOCK_COMMIT_FILES }    from '../../dev/gitMockData';
import { getCwd, notifyError, notifySuccess, assertNative } from '../_helpers';
import type { GitState, CommitSlice, GitResetMode, GitCommitFlags, GitAuthorIdentity } from '../../types';
import { projectAnalyticsService } from '@/core/services/projectAnalyticsService';
import { t } from '@/core/l10n';

const EMPTY_IDENTITY: GitAuthorIdentity = {
  name: '',
  email: '',
  scope: 'none',
  hasLocalOverride: false,
  localName: '',
  localEmail: '',
  globalName: '',
  globalEmail: '',
};

export const createCommitSlice: StateCreator<GitState, [], [], CommitSlice> = (set, get) => ({
  recentCommits: [],
  commitFilesCache: {},
  authorIdentity: EMPTY_IDENTITY,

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

  refreshAuthorIdentity: async () => {
    if (!Capacitor.isNativePlatform()) return;
    const cwd = getCwd();
    if (!cwd) return;
    set({ isIdentityLoading: true });
    try {
      const info = await GitBackend.getDetailedUserIdentity(cwd);
      set({
        authorIdentity: {
          name: info.name,
          email: info.email,
          scope: info.scope,
          hasLocalOverride: info.hasLocalOverride,
          localName: info.localName,
          localEmail: info.localEmail,
          globalName: info.globalName,
          globalEmail: info.globalEmail,
        },
      });
    } catch {
      // keep existing state on error
    } finally {
      set({ isIdentityLoading: false });
    }
  },

  changeIdentity: async () => {
    const cwd = getCwd() || '/workspace';
    const current = get().authorIdentity;
    if (Capacitor.isNativePlatform()) {
      await get().refreshAuthorIdentity();
    }
    const latest = get().authorIdentity.name ? get().authorIdentity : current;
    const ghUser = useGithubAuthStore.getState().user;
    const result = await promptGitUserIdentity({
      mode: 'change',
      cwd,
      initialName: latest.name || ghUser?.name || ghUser?.login || '',
      initialEmail: latest.email || ghUser?.email || '',
      initialScope: latest.scope === 'local' ? 'local' : 'global',
      hasLocalOverride: latest.hasLocalOverride,
      globalName: latest.globalName,
      globalEmail: latest.globalEmail,
    });
    if (!result) return;

    if (!Capacitor.isNativePlatform()) {
      if (result.clearLocalOverride) {
        set({
          authorIdentity: {
            ...latest,
            name: latest.globalName || result.name,
            email: latest.globalEmail || result.email,
            scope: 'global',
            hasLocalOverride: false,
            localName: '',
            localEmail: '',
          },
        });
        notifySuccess(t('Reset to global Git identity.'));
      } else if (result.scope === 'local') {
        set({
          authorIdentity: {
            ...latest,
            name: result.name,
            email: result.email,
            scope: 'local',
            hasLocalOverride: true,
            localName: result.name,
            localEmail: result.email,
          },
        });
        notifySuccess(t('Updated local Git identity for this repo.'));
      } else {
        set({
          authorIdentity: {
            ...latest,
            name: result.name,
            email: result.email,
            scope: latest.hasLocalOverride ? 'local' : 'global',
            globalName: result.name,
            globalEmail: result.email,
          },
        });
        notifySuccess(t('Updated global Git identity.'));
      }
      return;
    }

    set({ isIdentityLoading: true });
    try {
      if (result.clearLocalOverride) {
        await GitBackend.unsetConfig(cwd, 'user.name', 'local');
        await GitBackend.unsetConfig(cwd, 'user.email', 'local');
        notifySuccess(t('Removed local identity override. Using global identity.'));
      } else {
        await GitBackend.setConfig(cwd, 'user.name', result.name, result.scope);
        await GitBackend.setConfig(cwd, 'user.email', result.email, result.scope);
        notifySuccess(
          result.scope === 'local'
            ? t('Updated local Git identity for this repo.')
            : t('Updated global Git identity.'),
        );
      }
      await get().refreshAuthorIdentity();
    } catch (e: any) {
      notifyError(t('Git Config Failed'), e?.message ?? t('Could not update author identity.'));
    } finally {
      set({ isIdentityLoading: false });
    }
  },

  fetchCommitFiles: async (hash: string) => {
    const cwd = getCwd() || '/workspace';
    const cacheKey = `${cwd}:${hash}`;
    const existing = get().commitFilesCache[cacheKey];
    if (existing) return existing;

    if (!Capacitor.isNativePlatform()) {
      set((s) => ({
        commitFilesCache: {
          ...s.commitFilesCache,
          [cacheKey]: MOCK_COMMIT_FILES,
        },
      }));
      return MOCK_COMMIT_FILES;
    }

    if (!assertNative('fetchCommitFiles')) return [];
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
  commit: async (opts?: GitCommitFlags) => {
    const cwd = getCwd();
    const { commitMessage, stagedFiles, unstagedFiles, commitFlags, currentBranch } = get();
    const settings = useSettingsStore.getState().settings;
    const merged: GitCommitFlags = {
      ...commitFlags,
      ...opts,
      verbose: opts?.verbose ?? commitFlags.verbose ?? Boolean(settings['git.verboseCommit']),
    };

    if (!commitMessage.trim() && !merged.allowEmpty && !merged.amend) {
      if (settings['git.useEditorAsCommitInput']) {
        get().setCommitEditorOpen(true);
        return;
      }
      notifyError(t('Commit Failed'), t('Commit message cannot be empty.'));
      return;
    }

    // Branch protection check (P2)
    const patterns = (settings['git.branchProtection'] as string[] | undefined) ?? [];
    const promptMode = (settings['git.branchProtectionPrompt'] as 'alwaysCommit' | 'alwaysPrompt' | 'alwaysCommitToNewBranch' | undefined) ?? 'alwaysPrompt';
    if (currentBranch && isProtectedBranch(currentBranch, patterns) && promptMode === 'alwaysPrompt') {
      const notif = useNotificationStore.getState();
      const confirmed = await new Promise<boolean>((resolve) => {
        const nid = notif.addNotification({
          type: 'warning',
          title: t('Protected Branch'),
          source: t('Git'),
          message: t('"{0}" is a protected branch. Commit directly anyway?', currentBranch),
          actions: [
            { label: t('Commit Anyway'), variant: 'type1', onClick: () => { notif.removeNotification(nid); resolve(true); } },
            { label: t('Cancel'), variant: 'type2', onClick: () => { notif.removeNotification(nid); resolve(false); } },
          ],
        });
      });
      if (!confirmed) return;
    }

    // Interactive web preview mock commit
    if (!Capacitor.isNativePlatform()) {
      const newHash = `${Date.now().toString(16)}abcdef1234567890`.slice(0, 40);
      const newCommit = {
        hash: newHash,
        shortHash: newHash.slice(0, 7),
        message: commitMessage.trim() || '(amended commit)',
        author: get().authorIdentity.name || 'Demo User',
        date: 'just now',
      };
      set((s) => ({
        commitMessage: '',
        commitFlags: {},
        stagedFiles: [],
        unstagedFiles: merged.all ? [] : s.unstagedFiles,
        recentCommits: [newCommit, ...s.recentCommits],
        ahead: s.ahead + 1,
      }));
      notifySuccess(merged.amend ? t('Commit amended (mock).') : t('Committed successfully (mock).'));
      return;
    }

    if (!cwd || !assertNative('commit')) return;

    if (!(await get()._validateUserConfig(cwd))) return;

    const smartCommit = Boolean(settings['git.enableSmartCommit']);
    const shouldCommitAll = Boolean(merged.all || (!merged.allowEmpty && !merged.amend && stagedFiles.length === 0 && smartCommit));

    if (shouldCommitAll) {
      if (stagedFiles.length === 0 && unstagedFiles.length === 0) {
        notifyError(t('Commit Failed'), t('No changes to commit.'));
        return;
      }
      set({ isLoading: true });
      try { await GitBackend.stageAll(cwd); } catch { /* handled on commit */ }
    } else if (stagedFiles.length === 0 && !merged.allowEmpty && !merged.amend) {
      notifyError(t('Commit Failed'), t('No staged changes to commit.'));
      return;
    }

    set({ isLoading: true });
    get().setBusyAction('commit', true);
    try {
      const committedFilesCount = shouldCommitAll
        ? stagedFiles.length + unstagedFiles.length
        : stagedFiles.length;
      const committedMessage = commitMessage;
      const useExtended = Boolean(
        merged.noVerify || merged.allowEmpty || merged.verbose || merged.amend || (merged.coAuthors && merged.coAuthors.length > 0),
      );
      if (useExtended) {
        await GitBackend.commitWithOptions(cwd, commitMessage, merged);
      } else {
        await GitBackend.commit(cwd, commitMessage, { signoff: merged.signoff });
      }
      const historySize = Number(settings['git.commitMessageHistory.size'] ?? 20);
      if (committedMessage.trim()) {
        pushCommitMessageHistory(cwd, committedMessage, historySize);
      }
      set({ commitMessage: '', commitFlags: {} });
      useNotificationStore.getState().addNotification({
        type: 'success', title: t('Git'), source: t('Git'),
        message: merged.amend ? t('Commit amended successfully.') : t('Committed successfully.'),
      });
      await get().refresh();
      const latestCommit = get().recentCommits[0];
      void projectAnalyticsService.recordGitCommit({
        workspacePath: cwd,
        hash: latestCommit?.hash,
        branch: (get() as any).currentBranch,
        filesChanged: committedFilesCount,
        isAmend: Boolean(merged.amend),
        message: committedMessage,
        authorEmail: (latestCommit as any)?.email,
      });
      await get()._executePostCommit();
    } catch (e: any) {
      set({ isLoading: false });
      handleGitAuthErrors(e, t('Commit Failed'));
    } finally {
      get().setBusyAction('commit', false);
    }
  },

  generateCommitMessage: async () => {
    const cwd = getCwd(); if (!cwd) return;
    const providers = useCommitMessageProviderStore.getState().providers;
    if (providers.length === 0) return;
    const provider = providers[providers.length - 1]!;
    set({ isLoading: true });
    try {
      const generated = await provider.generate({
        cwd,
        stagedPaths: get().stagedFiles.map(f => f.path),
        unstagedPaths: get().unstagedFiles.map(f => f.path),
        currentMessage: get().commitMessage,
      });
      if (generated && generated.trim()) {
        set({ commitMessage: generated.trim() });
      }
    } catch (e: any) {
      notifyError(t('Commit Message Provider'), e?.message ?? t('Failed to generate commit message.'));
    } finally {
      set({ isLoading: false });
    }
  },

  loadCommitTemplate: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('loadCommitTemplate')) return '';
    const override = String(useSettingsStore.getState().settings['git.commitTemplate'] ?? '');
    return GitBackend.readCommitTemplate(cwd, override);
  },

  // ── commitAmend ───────────────────────────────────────────────────────────
  commitAmend: async (opts) => {
    const cwd = getCwd();
    const { commitMessage, stagedFiles, recentCommits } = get();
    if (!Capacitor.isNativePlatform()) {
      await get().commit({ ...opts, amend: true });
      return;
    }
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
    get().setBusyAction('commit', true);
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
    } finally {
      get().setBusyAction('commit', false);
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
    if (!Capacitor.isNativePlatform()) {
      notifySuccess(t('Cherry-picked {0} (mock).', hash.slice(0, 7)));
      return;
    }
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
    if (!Capacitor.isNativePlatform()) {
      notifySuccess(t('Reverted {0} (mock).', hash.slice(0, 7)));
      return;
    }
    const cwd = getCwd();
    if (!cwd || !assertNative('revertCommit')) return;
    if (!(await get()._validateUserConfig(cwd))) return;

    const parents = await GitBackend.getCommitParents(cwd, hash).catch(() => [] as string[]);
    const isMerge = parents.length > 1;

    const notif = useNotificationStore.getState();
    let nid = '';
    nid = notif.addNotification({
      type: 'confirmation',
      title: isMerge ? t('Revert Merge Commit') : t('Revert Commit'),
      source: t('Git'),
      message: isMerge
        ? t('This is a merge commit ({0} parents). Revert using mainline parent #1?', parents.length)
        : t('Create a new commit reverting changes from {0}?', hash.slice(0, 7)),
      actions: [
        {
          label: isMerge ? t('Revert (-m 1)') : t('Revert Commit'),
          variant: 'type1',
          onClick: async () => {
            notif.removeNotification(nid);
            set({ isLoading: true });
            try {
              if (isMerge) await GitBackend.revertMergeCommit(cwd, hash, 1);
              else await GitBackend.revertCommit(cwd, hash);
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
        ...(isMerge ? [{
          label: t('Revert (-m 2)'),
          variant: 'type2' as const,
          onClick: async () => {
            notif.removeNotification(nid);
            set({ isLoading: true });
            try {
              await GitBackend.revertMergeCommit(cwd, hash, 2);
              notifySuccess(t('Reverted merge commit {0} (-m 2).', hash.slice(0, 7)));
              await get().refresh();
            } catch (e: any) {
              set({ isLoading: false });
              await get().refresh();
              notifyError(t('Revert Failed'), e?.message ?? t('Could not revert merge commit.'));
            }
          },
        }] : []),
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
      await GitBackend.rebaseAbort(cwd);
      useNotificationStore.getState().addNotification({
        type: 'success', title: t('Git'), source: t('Git'),
        message: t('Rebase aborted successfully.'),
      });
      await get().refresh({ userInitiated: true });
    } catch (e: any) {
      set({ isLoading: false });
      notifyError(t('Abort Failed'), e?.message ?? t('Could not abort rebase'));
    }
  },

  // ── Sequencer: Continue / Skip / Abort (P0) ───────────────────────────────
  sequencerContinue: async () => {
    const { sequencer, mergeChanges } = get();
    if (!sequencer.kind) return;
    if (mergeChanges.length > 0) {
      notifyError(t('Unresolved Conflicts'), t('Resolve all {0} conflict(s) before continuing.', mergeChanges.length));
      return;
    }
    if (!Capacitor.isNativePlatform()) {
      set({ sequencer: { kind: null, conflicts: 0 }, isMerging: false, isRebasing: false, hasConflicts: false });
      notifySuccess(t('Continued {0} (mock).', sequencer.kind));
      return;
    }
    const cwd = getCwd();
    if (!cwd || !assertNative('sequencerContinue')) return;
    set({ isLoading: true });
    get().setBusyAction('continue', true);
    try {
      if (sequencer.kind === 'merge') await GitBackend.mergeContinue(cwd);
      else if (sequencer.kind === 'rebase') await GitBackend.rebaseContinue(cwd);
      else if (sequencer.kind === 'cherry-pick') await GitBackend.cherryPickContinue(cwd);
      else if (sequencer.kind === 'revert') await GitBackend.revertContinue(cwd);
      notifySuccess(t('Continued {0}.', sequencer.kind));
      await get().refresh({ userInitiated: true });
    } catch (e: any) {
      set({ isLoading: false });
      await get().refresh({ userInitiated: true });
      handleGitAuthErrors(e, t('Continue Failed'));
    } finally {
      get().setBusyAction('continue', false);
    }
  },

  sequencerSkip: async () => {
    if (get().sequencer.kind !== 'rebase') return;
    if (!Capacitor.isNativePlatform()) {
      set((s) => {
        const nextStep = (s.sequencer.step ?? 1) + 1;
        const total = s.sequencer.total ?? 5;
        if (nextStep > total) {
          return { sequencer: { kind: null, conflicts: 0 }, isRebasing: false, mergeChanges: [], hasConflicts: false };
        }
        return { sequencer: { ...s.sequencer, step: nextStep, conflicts: 0 }, mergeChanges: [], hasConflicts: false };
      });
      notifySuccess(t('Skipped commit during rebase (mock).'));
      return;
    }
    const cwd = getCwd();
    if (!cwd || !assertNative('sequencerSkip')) return;
    set({ isLoading: true });
    try {
      await GitBackend.rebaseSkip(cwd);
      notifySuccess(t('Skipped commit during rebase.'));
      await get().refresh({ userInitiated: true });
    } catch (e: any) {
      set({ isLoading: false });
      await get().refresh({ userInitiated: true });
      handleGitAuthErrors(e, t('Skip Failed'));
    }
  },

  sequencerAbort: async () => {
    const kind = get().sequencer.kind;
    if (!kind) return;
    if (!Capacitor.isNativePlatform()) {
      set({ sequencer: { kind: null, conflicts: 0 }, isMerging: false, isRebasing: false, mergeChanges: [], hasConflicts: false });
      notifySuccess(t('Aborted {0} (mock).', kind));
      return;
    }
    const cwd = getCwd();
    if (!cwd || !assertNative('sequencerAbort')) return;
    set({ isLoading: true });
    try {
      if (kind === 'merge') await GitBackend.mergeAbort(cwd);
      else if (kind === 'rebase') await GitBackend.rebaseAbort(cwd);
      else if (kind === 'cherry-pick') await GitBackend.cherryPickAbort(cwd);
      else if (kind === 'revert') await GitBackend.revertAbort(cwd);
      notifySuccess(t('Aborted {0}.', kind));
      await get().refresh({ userInitiated: true });
    } catch (e: any) {
      set({ isLoading: false });
      handleGitAuthErrors(e, t('Abort Failed'));
    }
  },

  // ── Reset (soft / mixed / hard) with backup ref & Undo (P0) ───────────────
  resetToCommit: async (ref: string, mode?: GitResetMode) => {
    const { stagedFiles, unstagedFiles, mergeChanges } = get();
    const uncommittedCount = stagedFiles.length + unstagedFiles.length + mergeChanges.length;
    if (!Capacitor.isNativePlatform()) {
      const chosenMode = await useGitP0PromptStore.getState().openResetPrompt({
        targetRef: ref,
        targetLabel: ref.length > 10 ? ref.slice(0, 7) : ref,
        initialMode: mode ?? 'mixed',
        commitsDropped: 2,
        uncommittedCount,
      });
      if (!chosenMode) return;
      notifySuccess(t('Reset ({0}) to {1} (mock).', chosenMode, ref.slice(0, 7)));
      return;
    }
    const cwd = getCwd();
    if (!cwd || !assertNative('resetToCommit')) return;
    const commitsDropped = await GitBackend.countCommitsDroppedByReset(cwd, ref);

    const chosenMode = await useGitP0PromptStore.getState().openResetPrompt({
      targetRef: ref,
      targetLabel: ref.length > 10 ? ref.slice(0, 7) : ref,
      initialMode: mode ?? 'mixed',
      commitsDropped,
      uncommittedCount,
    });
    if (!chosenMode) return;

    set({ isLoading: true });
    try {
      const { backupRef } = await GitBackend.resetToRef(cwd, ref, chosenMode);
      if (backupRef) {
        set({ lastResetBackupRef: backupRef });
      }
      await get().refresh({ userInitiated: true });

      const notif = useNotificationStore.getState();
      if (backupRef) {
        let nid = '';
        nid = notif.addNotification({
          type: 'success',
          title: t('Reset Complete'),
          source: t('Git'),
          message: t('Reset ({0}) to {1}. Backup ref saved.', chosenMode, ref.slice(0, 7)),
          actions: [
            {
              label: t('Undo Reset'),
              variant: 'type1',
              onClick: () => {
                notif.removeNotification(nid);
                void get().undoLastReset();
              },
            },
          ],
        });
      } else {
        notifySuccess(t('Reset ({0}) to {1}.', chosenMode, ref.slice(0, 7)));
      }
    } catch (e: any) {
      set({ isLoading: false });
      handleGitAuthErrors(e, t('Reset Failed'));
    }
  },

  resetViaPalette: async () => {
    const cwd = getCwd();
    if (!cwd || !assertNative('resetViaPalette')) return;
    const { recentCommits } = get();
    const items = [
      { id: 'HEAD', label: 'HEAD', description: t('Discard uncommitted changes or unstage'), leftIcon: 'git-commit' },
      ...recentCommits.map((c) => ({
        id: c.hash,
        label: `${c.shortHash}  ${c.message}`,
        description: `${c.author} · ${c.date}`,
        leftIcon: 'git-commit',
      })),
    ];
    usePaletteStore.getState().openQuickPick(
      t('Select commit to reset current branch to'),
      items,
      (selected) => {
        void get().resetToCommit(selected.id);
      },
    );
  },

  undoLastReset: async () => {
    const cwd = getCwd();
    const backupRef = get().lastResetBackupRef;
    if (!cwd || !backupRef || !assertNative('undoLastReset')) return;
    set({ isLoading: true });
    try {
      await GitBackend.resetToRef(cwd, backupRef, 'hard', { skipBackup: true });
      set({ lastResetBackupRef: null });
      notifySuccess(t('Restored repository to before reset.'));
      await get().refresh({ userInitiated: true });
    } catch (e: any) {
      set({ isLoading: false });
      handleGitAuthErrors(e, t('Undo Reset Failed'));
    }
  },
});