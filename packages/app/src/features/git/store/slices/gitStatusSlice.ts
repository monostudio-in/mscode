// src/features/git/store/slices/gitStatusSlice.ts

import type { StateCreator }    from 'zustand';
import { useDecorationStore }   from '@/features/explorer/store/decorationStore';
import { useTabStore }          from '@/store/tabStore';
import { usePaletteStore }      from '@/store/paletteStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useSettingsStore }     from '@/features/settings/store/settingsStore';
import { GitBackend }           from '../../core/GitBackend';
import {
  getCwd,
  getWorkspaceCwd,
  setActiveRepoCwd,
  normalizeGitPath,
  notifyError,
  notifySuccess,
  syncDecorations,
  assertNative,
} from '../_helpers';
import type { GitState, StatusSlice, GitRepository } from '../../types';
import { t } from '@/core/l10n';
import {
  getDisplayBaseName,
  isGitSupportedPath,
} from '@/features/workspace/workspacePathResolver';

const PARENT_CONFIRM_STORAGE_KEY = 'git.parentRepositoryConfirmation';
type ParentConfirmationChoice = 'always' | 'never';

/** Tracks workspaces where we already showed the one-time parent repo prompt this session. */
const promptedParentByWorkspace = new Set<string>();

/** Tracks session-only "Open Parent" approvals (does not mutate persistent settings). */
const sessionApprovedParentByWorkspace = new Map<string, string>();

/** Tracks which repository the user explicitly selected inside a multi-repo workspace. */
const selectedRepoByWorkspace = new Map<string, string>();

function readParentConfirmations(): Record<string, ParentConfirmationChoice> {
  try {
    const raw = localStorage.getItem(PARENT_CONFIRM_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, ParentConfirmationChoice>;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

function writeParentConfirmation(parentPath: string, choice: ParentConfirmationChoice): void {
  try {
    const map = readParentConfirmations();
    map[normalizeGitPath(parentPath)] = choice;
    localStorage.setItem(PARENT_CONFIRM_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function clearSessionParentOverride(workspacePath: string): void {
  const norm = normalizeGitPath(workspacePath);
  sessionApprovedParentByWorkspace.delete(norm);
  selectedRepoByWorkspace.delete(norm);
  promptedParentByWorkspace.delete(norm);
}

async function discoverChildRepos(workspacePath: string, maxDepth: number): Promise<string[]> {
  if (maxDepth <= 0) return [];
  const normWs = normalizeGitPath(workspacePath);
  try {
    const q = GitBackend.shellQuote(normWs);
    const res = await GitBackend.runShellOutput(
      `find ${q} -mindepth 2 -maxdepth ${maxDepth + 1} -name .git -not -path '*/node_modules/*' -not -path '*/.git/*/*' 2>/dev/null`,
      normWs,
    );
    const out = res.output ?? '';
    if (!out.trim()) return [];
    const seen = new Set<string>();
    const results: string[] = [];
    for (const rawLine of out.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const repoDir = normalizeGitPath(
        line.replace(/\/(?:\.mscode\/)?\.git\/?$/, ''),
      );
      if (!repoDir || repoDir === normWs || seen.has(repoDir)) continue;
      seen.add(repoDir);
      results.push(repoDir);
    }
    return results.sort();
  } catch {
    return [];
  }
}

async function inspectRepoBrief(
  repoPath: string,
  isParent: boolean,
  isActive: boolean,
): Promise<GitRepository> {
  let branch = 'main';
  let ahead = 0;
  let behind = 0;
  try {
    const res = await GitBackend.runPassive('rev-parse --abbrev-ref HEAD', repoPath);
    const b = res.exitCode === 0 ? res.output.trim() : '';
    if (b) branch = b === 'HEAD' ? 'HEAD (detached)' : b;
  } catch {
    // ignore
  }
  try {
    const res = await GitBackend.runPassive('rev-list --left-right --count HEAD...@{u}', repoPath);
    const counts = res.exitCode === 0 ? res.output.trim() : '';
    const parts = counts.split(/\s+/);
    if (parts.length === 2) {
      ahead = parseInt(parts[0], 10) || 0;
      behind = parseInt(parts[1], 10) || 0;
    }
  } catch {
    // no upstream configured
  }
  const name = getDisplayBaseName(repoPath, repoPath);
  return {
    id: repoPath,
    name,
    path: repoPath,
    branch,
    ahead,
    behind,
    isParent,
    isActive,
  };
}

export const createStatusSlice: StateCreator<GitState, [], [], StatusSlice> = (set, get) => ({
  isGitRepo:              false,
  isLoading:              false,
  error:                  null,
  stagedFiles:            [],
  unstagedFiles:          [],
  hasUpstream:            false,
  repositories:           [],
  isRebasing:             false,
  isMerging:              false,
  hasConflicts:           false,
  ahead:                  0,
  behind:                 0,
  upstream:               undefined,
  stashes:                [],
  tags:                   [],
  showPartiallyStaged:    true,
  activeRepoRoot:         null,
  isParentRepo:           false,
  detectedParentRepoPath: null,
  hasLocalRepo:           false,

  // ── openParentRepoForSession ──────────────────────────────────────────────
  openParentRepoForSession: async (parentPath?: string) => {
    const workspacePath = getWorkspaceCwd();
    if (!workspacePath) return;
    const normWs = normalizeGitPath(workspacePath);
    const target = parentPath || get().detectedParentRepoPath;
    if (!target) return;
    const normTarget = normalizeGitPath(target);
    sessionApprovedParentByWorkspace.set(normWs, normTarget);
    selectedRepoByWorkspace.set(normWs, normTarget);
    await get().refresh({ userInitiated: true });
  },

  // ── selectRepository ──────────────────────────────────────────────────────
  selectRepository: async (repoPath: string) => {
    const workspacePath = getWorkspaceCwd();
    if (!workspacePath || !repoPath) return;
    const normWs = normalizeGitPath(workspacePath);
    selectedRepoByWorkspace.set(normWs, normalizeGitPath(repoPath));
    await get().refresh({ userInitiated: true });
  },

  // ── refresh ────────────────────────────────────────────────────────────────
  refresh: async (opts) => {
    const workspacePath = getWorkspaceCwd();
    const userInitiated = Boolean(opts?.userInitiated);

    const clearGitState = (
      errMsg: string | null = null,
      extra?: { detectedParentRepoPath?: string | null; hasLocalRepo?: boolean },
    ) => {
      setActiveRepoCwd(null);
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
        activeRepoRoot: null,
        isParentRepo: false,
        detectedParentRepoPath: extra?.detectedParentRepoPath ?? null,
        hasLocalRepo: extra?.hasLocalRepo ?? false,
        error: errMsg,
      });
      useDecorationStore.getState().clearDecorations();
    };

    if (!workspacePath || !assertNative('refresh')) {
      clearGitState();
      return;
    }

    // SAF content:// (e.g. Termux) and foreign app-private paths cannot run native git CLI.
    // Bailing out here prevents falling back to $TMPDIR and showing bogus repo changes.
    if (!isGitSupportedPath(workspacePath)) {
      clearGitState();
      return;
    }

    const settings = useSettingsStore.getState().settings;
    if (settings['git.enabled'] === false) {
      clearGitState();
      return;
    }

    // Never silently switch terminal mode or auto-install git on passive folder-open checks.
    if (!userInitiated) {
      const ready = await GitBackend.isGitReadyPassive();
      if (!ready) {
        clearGitState();
        return;
      }
    }

    const normWs = normalizeGitPath(workspacePath);
    set({ isLoading: true, error: null });

    try {
      // 1. Detect top-level repo & relative prefix for the opened workspace folder.
      // Using `--show-toplevel --show-prefix` works accurately even across Android symlinks.
      let topLevel: string | null = null;
      let relativePrefix = '';
      try {
        let revOut = '';
        if (userInitiated) {
          revOut = await GitBackend.run('rev-parse --show-toplevel --show-prefix', normWs, true);
        } else {
          const res = await GitBackend.runPassive('rev-parse --show-toplevel --show-prefix', normWs);
          if (res.exitCode === 0) revOut = res.output;
        }
        const lines = revOut.split(/\r?\n/);
        if (lines[0]?.trim()) {
          topLevel = normalizeGitPath(lines[0].trim());
          relativePrefix = (lines[1] ?? '').trim();
        }
      } catch {
        topLevel = null;
      }

      const hasLocalRepo = Boolean(topLevel && relativePrefix === '');
      const isParentCandidate = Boolean(topLevel && relativePrefix.length > 0);
      const rawScanDepth = Number(settings['git.repositoryScanMaxDepth'] ?? 1);
      const scanDepth = Number.isFinite(rawScanDepth) ? Math.max(0, Math.min(5, Math.floor(rawScanDepth))) : 1;
      const childRepoPaths = await discoverChildRepos(normWs, scanDepth);

      // 2. Resolve which repository (if any) should be opened.
      let activeRepoRoot: string | null = null;
      let isParentRepo = false;
      let detectedParentRepoPath: string | null = isParentCandidate ? topLevel : null;
      const candidateRepos: Array<{ path: string; isParent: boolean }> = [];

      if (hasLocalRepo && topLevel) {
        detectedParentRepoPath = null;
        candidateRepos.push({ path: normWs, isParent: false });
        for (const child of childRepoPaths) {
          candidateRepos.push({ path: child, isParent: false });
        }
        const preferred = selectedRepoByWorkspace.get(normWs);
        activeRepoRoot = candidateRepos.some(r => r.path === preferred) ? preferred! : normWs;
        isParentRepo = false;
      } else if (isParentCandidate && topLevel) {
        const sessionApproved = sessionApprovedParentByWorkspace.get(normWs) === topLevel;
        const rememberedChoice = readParentConfirmations()[topLevel];
        const settingMode = (settings['git.openRepositoryInParentFolders'] as 'prompt' | 'always' | 'never' | undefined) ?? 'prompt';

        let allowParent = false;
        if (sessionApproved) {
          allowParent = true;
        } else if (settingMode === 'always' || rememberedChoice === 'always') {
          allowParent = true;
        } else if (settingMode === 'never' || rememberedChoice === 'never') {
          allowParent = false;
        } else {
          // 'prompt' mode: notify at most once per workspace/session
          allowParent = false;
          if (!promptedParentByWorkspace.has(normWs)) {
            promptedParentByWorkspace.add(normWs);
            const parentName = topLevel.split('/').pop() || topLevel;
            const notif = useNotificationStore.getState();
            const nid = notif.addNotification({
              type: 'confirmation',
              title: t('Parent Git Repository Detected'),
              source: t('Git'),
              message: t('The folder currently open doesn\'t have a Git repository, but a parent repository was found at …/{0}. Do you want to open it?', parentName),
              actions: [
                {
                  label: t('Open Parent'),
                  variant: 'type1',
                  onClick: () => {
                    notif.removeNotification(nid);
                    void get().openParentRepoForSession(topLevel!);
                  },
                },
                {
                  label: t('Always'),
                  variant: 'type2',
                  onClick: () => {
                    notif.removeNotification(nid);
                    writeParentConfirmation(topLevel!, 'always');
                    useSettingsStore.getState().updateSetting('git.openRepositoryInParentFolders', 'always', 'user');
                    void get().refresh({ userInitiated: true });
                  },
                },
                {
                  label: t('Never'),
                  variant: 'type2',
                  onClick: () => {
                    notif.removeNotification(nid);
                    writeParentConfirmation(topLevel!, 'never');
                    useSettingsStore.getState().updateSetting('git.openRepositoryInParentFolders', 'never', 'user');
                  },
                },
                {
                  label: t('Cancel'),
                  variant: 'type2',
                  onClick: () => notif.removeNotification(nid),
                },
              ],
            });
          }
        }

        if (allowParent) {
          candidateRepos.push({ path: topLevel, isParent: true });
          for (const child of childRepoPaths) {
            candidateRepos.push({ path: child, isParent: false });
          }
          const preferred = selectedRepoByWorkspace.get(normWs);
          activeRepoRoot = candidateRepos.some(r => r.path === preferred) ? preferred! : topLevel;
          isParentRepo = activeRepoRoot === topLevel;
        } else if (childRepoPaths.length > 0) {
          for (const child of childRepoPaths) {
            candidateRepos.push({ path: child, isParent: false });
          }
          const preferred = selectedRepoByWorkspace.get(normWs);
          activeRepoRoot = candidateRepos.some(r => r.path === preferred) ? preferred! : childRepoPaths[0];
          isParentRepo = false;
        } else {
          clearGitState(null, { detectedParentRepoPath: topLevel, hasLocalRepo: false });
          return;
        }
      } else if (childRepoPaths.length > 0) {
        for (const child of childRepoPaths) {
          candidateRepos.push({ path: child, isParent: false });
        }
        const preferred = selectedRepoByWorkspace.get(normWs);
        activeRepoRoot = candidateRepos.some(r => r.path === preferred) ? preferred! : childRepoPaths[0];
        isParentRepo = false;
      } else {
        clearGitState(null, { detectedParentRepoPath: null, hasLocalRepo: false });
        return;
      }

      // 3. Load full status for the active repository root.
      setActiveRepoCwd(activeRepoRoot);

      const [summary, commits, branches, stashes, tags] = await Promise.all([
        GitBackend.getStatusSummary(activeRepoRoot),
        GitBackend.getRecentCommits(activeRepoRoot),
        GitBackend.listBranches(activeRepoRoot),
        GitBackend.getStashes(activeRepoRoot),
        GitBackend.getTags(activeRepoRoot),
      ]);

      const { staged, unstaged, branch, upstream, ahead, behind, isRebasing, isMerging, hasConflicts } = summary;
      const currentBranchObj = branches.find(b => b.isCurrent);
      let resolvedBranch = branch || currentBranchObj?.name || '';
      if (!resolvedBranch) {
        resolvedBranch = (await GitBackend.getCurrentBranch(activeRepoRoot)) || 'main';
      }
      const resolvedUpstream = upstream ?? currentBranchObj?.upstream;
      const hasUpstream = Boolean(resolvedUpstream);
      const resolvedAhead = ahead || currentBranchObj?.ahead || 0;
      const resolvedBehind = behind || currentBranchObj?.behind || 0;

      const repoName = getDisplayBaseName(activeRepoRoot, activeRepoRoot);
      const repositories: GitRepository[] = await Promise.all(
        candidateRepos.map(async (entry) => {
          if (entry.path === activeRepoRoot) {
            return {
              id: activeRepoRoot,
              name: repoName,
              path: activeRepoRoot,
              branch: resolvedBranch,
              ahead: resolvedAhead,
              behind: resolvedBehind,
              isParent: entry.isParent,
              isActive: true,
            };
          }
          return inspectRepoBrief(entry.path, entry.isParent, false);
        }),
      );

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
        activeRepoRoot,
        isParentRepo,
        detectedParentRepoPath,
        hasLocalRepo,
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
    try { await GitBackend.stage(cwd, path); await get().refresh({ userInitiated: true }); }
    catch (e: any) { notifyError(t('Stage Failed'), e?.message ?? t('Could not stage file')); }
  },
  unstageFile: async (path) => {
    const cwd = getCwd(); if (!cwd || !assertNative('unstageFile')) return;
    try { await GitBackend.unstage(cwd, path); await get().refresh({ userInitiated: true }); }
    catch (e: any) { notifyError(t('Unstage Failed'), e?.message ?? t('Could not unstage file')); }
  },
  unstageAll: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('unstageAll')) return;
    try { await GitBackend.unstageAll(cwd); await get().refresh({ userInitiated: true }); }
    catch (e: any) { notifyError(t('Unstage All Failed'), e?.message ?? t('Could not unstage all files')); }
  },
  stageAll: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('stageAll')) return;
    try { await GitBackend.stageAll(cwd); await get().refresh({ userInitiated: true }); }
    catch (e: any) { notifyError(t('Stage All Failed'), e?.message ?? t('Could not stage all files')); }
  },

  // ── discardFile ───────────────────────────────────────────────────────────
  discardFile: async (path) => {
    const cwd = getCwd(); if (!cwd || !assertNative('discardFile')) return;
    const settings = useSettingsStore.getState().settings;

    const performDiscard = async () => {
      try { await GitBackend.discard(cwd, path); await get().refresh({ userInitiated: true }); }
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
        await get().refresh({ userInitiated: true });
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
        await get().refresh({ userInitiated: true });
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
      try { await GitBackend.stashApply(cwd); notifySuccess(t('Applied latest stash.')); await get().refresh({ userInitiated: true }); }
      catch (e: any) { set({ isLoading: false }); notifyError(t('Apply Failed'), e?.message); }
      return;
    }
    const { stashes } = get();
    usePaletteStore.getState().openQuickPick(
      t('Select a stash to apply'),
      stashes.map(s => ({ id: s.index.toString(), label: `stash@{${s.index}}`, description: s.description, leftIcon: 'repo' })),
      async (selected) => {
        set({ isLoading: true });
        try { await GitBackend.stashApply(cwd, parseInt(selected.id, 10)); notifySuccess(t('Applied stash.')); await get().refresh({ userInitiated: true }); }
        catch (e: any) { set({ isLoading: false }); notifyError(t('Apply Failed'), e?.message); }
      },
    );
  },

  popStash: async (latest) => {
    const cwd = getCwd(); if (!cwd || !assertNative('popStash')) return;
    if (latest) {
      set({ isLoading: true });
      try { await GitBackend.stashPop(cwd); notifySuccess(t('Popped latest stash.')); await get().refresh({ userInitiated: true }); }
      catch (e: any) { set({ isLoading: false }); notifyError(t('Pop Failed'), e?.message); }
      return;
    }
    const { stashes } = get();
    usePaletteStore.getState().openQuickPick(
      t('Select a stash to pop'),
      stashes.map(s => ({ id: s.index.toString(), label: `stash@{${s.index}}`, description: s.description, leftIcon: 'repo' })),
      async (selected) => {
        set({ isLoading: true });
        try { await GitBackend.stashPop(cwd, parseInt(selected.id, 10)); notifySuccess(t('Popped stash.')); await get().refresh({ userInitiated: true }); }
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
        try { await GitBackend.stashDrop(cwd, parseInt(selected.id, 10)); notifySuccess(t('Dropped {0}.', stashRef)); await get().refresh({ userInitiated: true }); }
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
        { label: t('Yes, drop all stashes'), variant: 'type1', customStyle: { backgroundColor: '#d32f2f', color: '#fff', borderColor: '#d32f2f' }, onClick: async () => { notif.removeNotification(nid); set({ isLoading: true }); try { await GitBackend.stashClear(cwd); notifySuccess(t('All stashes cleared.')); await get().refresh({ userInitiated: true }); } catch (e: any) { set({ isLoading: false }); notifyError(t('Clear Failed'), e?.message); } } },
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