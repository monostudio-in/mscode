// src/features/git/gitBootstrap.ts

import { Capacitor } from '@capacitor/core';
import { useActivityBarStore } from '@/store/activityBarStore';
import { useMenuStore } from '@/store/menuStore';
import { useNotificationStore } from '@/store/notificationStore';
import { usePaletteStore } from '@/store/paletteStore';
import { useStatusBarStore } from '@/features/statusbar/store/statusBarStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { useGitStore } from './store/gitStore';
import { useGithubAuthStore } from '@/store/githubAuthStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { bootstrapGitPanel } from './GitSkeleton';
import { gitAccess } from './gitAccess';
import { GitBackend } from './core/GitBackend';
import { clearIgnoredDecorations, getCwd, syncIgnoredDecorations } from './store/_helpers';
import { scheduleStartupOrphanVirtualGitCheck } from './core/modules/virtualGitOrphanService';
import { useVirtualGitPromptStore } from './store/virtualGitPromptStore';
import { onDidChangeLocale, t } from '@/core/l10n';


let autoFetchInterval: any = null;
/** Debounce rapid saves so we don't spam `git status` */
let saveRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let ignoredScanTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleIgnoredScan() {
    if (ignoredScanTimer) clearTimeout(ignoredScanTimer);
    ignoredScanTimer = setTimeout(async () => {
        ignoredScanTimer = null;
        const git = useGitStore.getState();
        const settings = useSettingsStore.getState().settings;
        const decEnabled = (settings['git.enabled'] ?? true) && (settings['git.decorations.enabled'] ?? true);
        const cwd = getCwd();
        if (!decEnabled || !git.isGitRepo || !cwd || !Capacitor.isNativePlatform()) {
            clearIgnoredDecorations();
            return;
        }
        const loaded = useExplorerStore.getState().loadedDirEntries;
        const allPaths: string[] = [];
        for (const entries of Object.values(loaded)) {
            for (const entry of entries) {
                allPaths.push(entry.path);
            }
        }
        if (allPaths.length === 0) {
            clearIgnoredDecorations();
            return;
        }
        const ignored = await GitBackend.getIgnoredPaths(cwd, allPaths);
        syncIgnoredDecorations(ignored);
    }, 220);
}

function syncGitStatusBarItems() {
    const s = useGitStore.getState();
    const { registerItem, updateItem } = useStatusBarStore.getState();
    const existing = useStatusBarStore.getState().items;

    const gitEnabled = useSettingsStore.getState().settings['git.enabled'] ?? true;
    const visible = Boolean(s.isGitRepo && gitEnabled);
    const isDirty = (s.stagedFiles.length + s.unstagedFiles.length) > 0;
    const stateTag = s.hasConflicts
        ? ` (${t('CONFLICTS')})`
        : s.sequencer?.kind === 'rebase'
            ? ` (${t('REBASING')})`
            : s.sequencer?.kind === 'merge'
                ? ` (${t('MERGING')})`
                : s.sequencer?.kind === 'cherry-pick'
                    ? ` (${t('CHERRY-PICKING')})`
                    : s.sequencer?.kind === 'revert'
                        ? ` (${t('REVERTING')})`
                        : '';

    const branchLabel = `${s.currentBranch || 'main'}${isDirty ? '*' : ''}${stateTag}`;
    const branchColor = (s.hasConflicts || Boolean(s.sequencer?.kind))
        ? 'var(--ms-warning, #e2c08d)'
        : undefined;
    const branchIcon = s.sequencer?.kind ? 'git-merge' : 'git-branch';
    const branchTooltip = s.upstream
        ? t('{0} → {1} (Click to checkout branch)', s.currentBranch, s.upstream)
        : t('{0} (Click to checkout branch)', s.currentBranch);

    const branchItem = {
        id: 'git.branch',
        alignment: 'left' as const,
        priority: 10050,
        hidden: !visible,
        icon: branchIcon,
        label: branchLabel,
        color: branchColor,
        tooltip: branchTooltip,
        onClick: () => useGitStore.getState().openBranchPalette(),
    };

    if (!existing['git.branch']) registerItem(branchItem);
    else updateItem('git.branch', branchItem);

    let syncIcon = 'sync';
    let syncLabel = '';
    let syncTooltip = t('Synchronize Changes');
    let syncClick = () => useGitStore.getState().sync();

    if (!s.hasUpstream) {
        syncIcon = s.isLoading ? 'sync' : 'cloud-upload';
        syncTooltip = t('Publish Branch to Remote');
        syncClick = () => useGitStore.getState().publishBranch();
    } else {
        const parts: string[] = [];
        if (s.behind > 0) parts.push(`${s.behind}↓`);
        if (s.ahead > 0) parts.push(`${s.ahead}↑`);
        syncLabel = parts.join(' ');
        syncTooltip = parts.length > 0
            ? t('Synchronize Changes ({0} behind, {1} ahead)', s.behind, s.ahead)
            : t('Synchronize Changes');
    }

    const syncItem = {
        id: 'git.sync',
        alignment: 'left' as const,
        priority: 10040,
        hidden: !visible,
        icon: syncIcon,
        spin: s.isLoading,
        label: syncLabel,
        tooltip: syncTooltip,
        className: 'ms-statusbar-tabular',
        onClick: syncClick,
    };

    if (!existing['git.sync']) registerItem(syncItem);
    else updateItem('git.sync', syncItem);
}

export function bootstrapGit() {
    bootstrapGitPanel();
    syncGitStatusBarItems();

    useGitStore.subscribe(syncGitStatusBarItems);
    onDidChangeLocale(syncGitStatusBarItems);
    useSettingsStore.subscribe((state, prev) => {
        if (state.settings['git.enabled'] !== prev.settings['git.enabled']) {
            syncGitStatusBarItems();
        }
    });

    commands.registerCommand('git.refresh', () => useGitStore.getState().refresh({ userInitiated: true }), { title: 'Refresh', category: 'Git', icon: 'refresh' });
    commands.registerCommand('git.stageAll', () => useGitStore.getState().stageAll(), { title: 'Stage All Changes', category: 'Git', icon: 'add' });

    commands.registerCommand('git.commit', async () => {
        const { commitMessage, commit } = useGitStore.getState();
        const notif = useNotificationStore.getState();

        if (!commitMessage.trim()) {
            notif.addNotification({ type: 'error', title: t('Git'), source: t('Git'), message: t('Commit message is empty.') });
            return;
        }

        // Local commit runs offline with no GitHub token requirement;
        // _validateUserConfig inside commit() enforces Smart Commit & local/global identity checks.
        await commit();
    }, { title: 'Commit', category: 'Git', icon: 'check' });

    commands.registerCommand('git.checkout', () => useGitStore.getState().openBranchPalette(), { title: 'Checkout to...', category: 'Git', icon: 'git-branch' });
    commands.registerCommand('git.sync', () => useGitStore.getState().sync(), { title: 'Sync Changes', category: 'Git', icon: 'sync' });
    commands.registerCommand('git.publishBranch', () => useGitStore.getState().publishBranch(), { title: 'Publish Branch', category: 'Git', icon: 'cloud-upload' });
    commands.registerCommand('git.pull', () => useGitStore.getState().pull(), { title: 'Pull', category: 'Git', icon: 'arrow-down' });
    commands.registerCommand('git.push', () => useGitStore.getState().push(), { title: 'Push', category: 'Git', icon: 'arrow-up' });
    commands.registerCommand('git.pushForce', () => useGitStore.getState().pushForce(), { title: 'Force Push (with lease)', category: 'Git', icon: 'arrow-up' });
    commands.registerCommand('git.fetch', () => useGitStore.getState().fetch(), { title: 'Fetch', category: 'Git', icon: 'sync' });
    commands.registerCommand('git.clone', () => useGitStore.getState().cloneRepo(), { title: 'Clone Repository...', category: 'Git', icon: 'repo-clone' });
    commands.registerCommand('git.init', () => useGitStore.getState().initRepo(), { title: 'Initialize Repository', category: 'Git', icon: 'repo' });

    // Sequencer & recovery commands (P0)
    commands.registerCommand('git.mergeAbort', () => useGitStore.getState().sequencerAbort(), { title: 'Merge: Abort', category: 'Git', icon: 'close' });
    commands.registerCommand('git.mergeContinue', () => useGitStore.getState().sequencerContinue(), { title: 'Merge: Continue', category: 'Git', icon: 'check' });
    commands.registerCommand('git.rebaseContinue', () => useGitStore.getState().sequencerContinue(), { title: 'Rebase: Continue', category: 'Git', icon: 'check' });
    commands.registerCommand('git.rebaseSkip', () => useGitStore.getState().sequencerSkip(), { title: 'Rebase: Skip', category: 'Git', icon: 'debug-step-over' });
    commands.registerCommand('git.rebaseAbort', () => useGitStore.getState().sequencerAbort(), { title: 'Rebase: Abort', category: 'Git', icon: 'close' });
    commands.registerCommand('git.cherryPickContinue', () => useGitStore.getState().sequencerContinue(), { title: 'Cherry-pick: Continue', category: 'Git', icon: 'check' });
    commands.registerCommand('git.cherryPickAbort', () => useGitStore.getState().sequencerAbort(), { title: 'Cherry-pick: Abort', category: 'Git', icon: 'close' });
    commands.registerCommand('git.revertContinue', () => useGitStore.getState().sequencerContinue(), { title: 'Revert: Continue', category: 'Git', icon: 'check' });
    commands.registerCommand('git.revertAbort', () => useGitStore.getState().sequencerAbort(), { title: 'Revert: Abort', category: 'Git', icon: 'close' });
    commands.registerCommand('git.reset', () => useGitStore.getState().resetViaPalette(), { title: 'Reset Current Branch To...', category: 'Git', icon: 'history' });
    commands.registerCommand('git.resetHard', () => useGitStore.getState().resetToCommit('HEAD', 'hard'), { title: 'Reset (Hard) to HEAD...', category: 'Git', icon: 'discard' });
    commands.registerCommand('git.removeLock', () => useGitStore.getState().removeIndexLock(), { title: 'Remove Stale index.lock', category: 'Git', icon: 'unlock' });

    // P1 commands: Changes view, Commit parity, Checkout & Trust
    commands.registerCommand('git.checkoutDetached', () => {
        usePaletteStore.getState().openInputBox(t('Enter commit hash or ref to checkout (detached HEAD)'), async (ref) => {
            if (ref.trim()) await useGitStore.getState().checkoutDetached(ref.trim());
        });
    }, { title: 'Checkout to (Detached)...', category: 'Git', icon: 'git-commit' });
    commands.registerCommand('git.checkoutTag', () => useGitStore.getState().checkoutTag(), { title: 'Checkout Tag...', category: 'Git', icon: 'tag' });
    commands.registerCommand('git.viewAsList', () => useGitStore.getState().setViewMode('list'), { title: 'View as List', category: 'Git', icon: 'list-flat' });
    commands.registerCommand('git.viewAsTree', () => useGitStore.getState().setViewMode('tree'), { title: 'View as Tree', category: 'Git', icon: 'list-tree' });
    commands.registerCommand('git.stageAllTracked', () => useGitStore.getState().stageAllTracked(), { title: 'Stage All Tracked Changes', category: 'Git', icon: 'add' });
    commands.registerCommand('git.stageAllUntracked', () => useGitStore.getState().stageAllUntracked(), { title: 'Stage All Untracked Files', category: 'Git', icon: 'add' });
    commands.registerCommand('git.trustRepository', () => useGitStore.getState().trustCurrentRepo(), { title: 'Trust Repository (safe.directory)', category: 'Git', icon: 'shield' });
    commands.registerCommand('git.expandCommitInput', () => useGitStore.getState().setCommitEditorOpen(true), { title: 'Open Commit Editor', category: 'Git', icon: 'screen-full' });
    commands.registerCommand('git.openCommitOptions', () => useGitStore.getState().setCommitOptionsOpen(true), { title: 'Commit Options...', category: 'Git', icon: 'settings-gear' });
    commands.registerCommand('git.commitNoVerify', () => useGitStore.getState().commit({ noVerify: true }), { title: 'Commit (No Verify)', category: 'Git', icon: 'check' });
    commands.registerCommand('git.commitEmpty', () => useGitStore.getState().commit({ allowEmpty: true }), { title: 'Commit (Allow Empty)', category: 'Git', icon: 'check' });

    // Author identity change flow
    commands.registerCommand('git.changeIdentity', () => useGitStore.getState().changeIdentity(), { title: 'Change Git Author Identity…', category: 'Git', icon: 'account' });

    // P2–P4 commands: multi-file diff review, blame toggles, branch tools, remotes, worktrees, reflog, SSH, merge editor
    commands.registerCommand('git.openAllChanges', () => {
        const s = useGitStore.getState();
        const cwd = getCwd() || '/workspace';
        const files = [...s.stagedFiles, ...s.unstagedFiles].map((f) => ({
            path: f.path,
            name: f.name,
            status: (f.status === 'added' || f.status === 'untracked'
                ? 'added'
                : f.status === 'deleted'
                    ? 'deleted'
                    : f.status === 'renamed'
                        ? 'renamed'
                        : 'modified') as 'added' | 'modified' | 'deleted' | 'renamed',
        }));
        s.setCompareDiffState({
            title: t('All Changes'),
            files,
            cwd,
            baseRef: 'HEAD',
            targetRef: undefined,
        });
    }, { title: 'Open All Changes', category: 'Git', icon: 'diff' });

    commands.registerCommand('git.toggleBlameEditorDecoration', () => {
        const st = useSettingsStore.getState();
        const cur = Boolean(st.settings['git.blame.editorDecoration.enabled']);
        st.updateSetting('git.blame.editorDecoration.enabled', !cur, 'user');
    }, { title: 'Toggle Git Blame Editor Decoration', category: 'Git', icon: 'git-commit' });

    commands.registerCommand('git.toggleBlameStatusBar', () => {
        const st = useSettingsStore.getState();
        const cur = Boolean(st.settings['git.blame.statusBarItem.enabled']);
        st.updateSetting('git.blame.statusBarItem.enabled', !cur, 'user');
    }, { title: 'Toggle Git Blame Status Bar', category: 'Git', icon: 'git-commit' });

    commands.registerCommand('git.pruneMergedBranches', async () => {
        const cwd = getCwd();
        if (!Capacitor.isNativePlatform()) {
            useNotificationStore.getState().addNotification({
                type: 'info',
                title: t('Prune Merged Branches'),
                source: t('Git'),
                message: t('No merged branches to prune (mock).'),
            });
            return;
        }
        if (!cwd) return;
        const merged = await GitBackend.listMergedBranches(cwd);
        if (merged.length === 0) {
            useNotificationStore.getState().addNotification({
                type: 'info',
                title: t('Prune Merged Branches'),
                source: t('Git'),
                message: t('No merged local branches found.'),
            });
            return;
        }
        const notif = useNotificationStore.getState();
        const nid = notif.addNotification({
            type: 'confirmation',
            title: t('Prune Merged Branches'),
            source: t('Git'),
            message: t('Delete {0} merged branch(es): {1}?', merged.length, merged.join(', ')),
            actions: [
                {
                    label: t('Prune'),
                    variant: 'type1',
                    onClick: async () => {
                        notif.removeNotification(nid);
                        await GitBackend.pruneMergedBranches(cwd, merged);
                        await useGitStore.getState().refresh({ userInitiated: true });
                        notif.addNotification({
                            type: 'success',
                            title: t('Pruned Branches'),
                            source: t('Git'),
                            message: t('Deleted {0} branch(es).', merged.length),
                        });
                    },
                },
                { label: t('Cancel'), variant: 'type2', onClick: () => notif.removeNotification(nid) },
            ],
        });
    }, { title: 'Prune Merged Branches…', category: 'Git', icon: 'trash' });

    commands.registerCommand('git.compareBranches', () => {
        const s = useGitStore.getState();
        const cwd = getCwd() || '/workspace';
        usePaletteStore.getState().openQuickPick(
            t('Select branch to compare with {0}', s.currentBranch),
            s.branches.filter((b) => !b.isCurrent).map((b) => ({ id: b.name, label: b.name, leftIcon: 'git-branch' })),
            async (selected) => {
                if (!Capacitor.isNativePlatform()) {
                    const { MOCK_COMMIT_FILES } = await import('./dev/gitMockData');
                    s.setCompareDiffState({
                        title: `${selected.id} ↔ ${s.currentBranch}`,
                        files: MOCK_COMMIT_FILES,
                        cwd,
                        baseRef: selected.id,
                        targetRef: s.currentBranch,
                    });
                    return;
                }
                const files = await GitBackend.compareRefs(cwd, selected.id, 'HEAD');
                s.setCompareDiffState({
                    title: `${selected.id} ↔ ${s.currentBranch}`,
                    files,
                    cwd,
                    baseRef: selected.id,
                    targetRef: 'HEAD',
                });
            },
        );
    }, { title: 'Compare Branches…', category: 'Git', icon: 'git-compare' });

    commands.registerCommand('git.manageRemotes', () => useGitStore.getState().setRemotesSheetOpen(true), { title: 'Manage Remotes…', category: 'Git', icon: 'globe' });
    commands.registerCommand('git.manageWorktrees', () => useGitStore.getState().setWorktreesSheetOpen(true), { title: 'Worktrees & Submodules…', category: 'Git', icon: 'folder-library' });
    commands.registerCommand('git.openReflog', () => useGitStore.getState().setReflogSheetOpen(true), { title: 'Reflog (Undo History)…', category: 'Git', icon: 'history' });
    commands.registerCommand('git.manageSshKeys', () => useGitStore.getState().setSshSheetOpen(true), { title: 'Manage SSH Keys…', category: 'Git', icon: 'key' });
    commands.registerCommand('git.openMergeEditor', (filePath?: string) => {
        const target = typeof filePath === 'string' && filePath
            ? filePath
            : useGitStore.getState().mergeChanges[0]?.path;
        if (target) useGitStore.getState().openMergeEditor(target);
    }, { title: 'Open Merge Editor', category: 'Git', icon: 'git-merge' });

    commands.registerCommand('git.cleanupVirtualRepos', () => {
        useVirtualGitPromptStore.getState().openCleanupModal();
    }, { title: 'Virtual Git: Storage Cleanup', category: 'Git', icon: 'trash' });
    commands.registerCommand('git.migrateToVirtualGit', async () => {
        const ws = useExplorerStore.getState().workspacePath || getCwd();
        if (!ws) {
            useNotificationStore.getState().addNotification({
                type: 'info',
                title: t('Virtual Git'),
                source: t('Git'),
                message: t('Open a workspace folder on shared storage first.'),
            });
            return;
        }
        try {
            await GitBackend.migrateWorkspaceGitToVirtual(ws);
            useExplorerStore.getState().triggerRefresh();
            await useGitStore.getState().refresh({ userInitiated: true });
        } catch (err: any) {
            const msg = String(err?.message || err);
            if (!msg.toLowerCase().includes('cancelled')) {
                useNotificationStore.getState().addNotification({
                    type: 'error',
                    title: t('Virtual Git Migration'),
                    source: t('Git'),
                    message: msg,
                });
            }
        }
    }, { title: 'Virtual Git: Migrate .git to Virtual Storage', category: 'Git', icon: 'repo' });
    commands.registerCommand('git.showOutput', () => { commands.executeCommand('workbench.action.output.toggleOutput'); }, { title: 'Show Git Output', category: 'Git', icon: 'output' });
    commands.registerCommand('git.openGraph', () => {
        import('@/store/tabStore').then(({ useTabStore }) => {
            useTabStore.getState().addTab({
                id: 'git-graph',
                type: 'gitGraph',
                title: t('Commit Graph'),
                icon: 'repo-forked',
                showBreadcrumb: false,
                showStatusBar: true,
            });
        });
    }, { title: 'Open Commit Graph', category: 'Git', icon: 'repo-forked' });
    commands.registerCommand('workbench.action.showFileHistory', (filePath?: string) => {
        import('@/store/sidebarStore').then(({ useSidebarStore }) => {
            useSidebarStore.setState({ activePanel: 'explorer', state: 'expanded', lastActiveState: 'expanded' });
        });
        import('@/core/extensionAPI/registry/sidebarRegistry').then(({ sidebarRegistry }) => {
            sidebarRegistry.updateSection('explorer', 'timeline', { defaultExpanded: true });
        });
        requestAnimationFrame(() => {
            window.dispatchEvent(new CustomEvent('ms-sidebar-expand-section', {
                detail: { activityBarId: 'explorer', sectionId: 'timeline', expanded: true },
            }));
            if (typeof filePath === 'string' && filePath) {
                window.dispatchEvent(new CustomEvent('ms-timeline-show-file', {
                    detail: { filePath },
                }));
            }
        });
    }, { title: 'View File History', category: 'Git', icon: 'history' });

    commands.registerCommand('github.signIn', () => _signInFlow(), { title: 'Sign In to GitHub', category: 'GitHub', icon: 'github' });
    commands.registerCommand('github.signOut', () => _signOutFlow(), { title: 'Sign Out of GitHub', category: 'GitHub', icon: 'sign-out' });

    useMenuStore.getState().registerMenuItem('sidebar/explorer/title/context', {
        id: 'git.openPanel', label: 'Source Control', icon: 'git-branch',
        onClick: () => useActivityBarStore.getState().topItems.find(i => i.id === 'git')?.onClick?.(),
    });

    useGithubAuthStore.getState().initAuth();
    scheduleStartupOrphanVirtualGitCheck();

    useExplorerStore.subscribe((state, prev) => {
        if (state.workspacePath !== prev.workspacePath) {
            clearIgnoredDecorations();
            setTimeout(() => useGitStore.getState().refresh(), 300);
        }
        if (state.loadedDirEntries !== prev.loadedDirEntries) {
            scheduleIgnoredScan();
        }
    });

    msEvents.on('onDidChangeGitState', () => {
        scheduleIgnoredScan();
    });

    useSettingsStore.subscribe((s, prev) => {
        if (
            s.settings['git.enabled'] !== prev.settings['git.enabled'] ||
            s.settings['git.decorations.enabled'] !== prev.settings['git.decorations.enabled']
        ) {
            scheduleIgnoredScan();
        }
    });

    msEvents.on('onDidSaveTextDocument', () => {
        const state = useGitStore.getState();
        if (!state.isGitRepo) return;
        if (saveRefreshTimer) clearTimeout(saveRefreshTimer);
        saveRefreshTimer = setTimeout(() => {
            saveRefreshTimer = null;
            const s = useGitStore.getState();
            if (s.isGitRepo && !s.isLoading) s.refresh();
        }, 400);
    });

    setTimeout(() => useGitStore.getState().refresh(), 800);

    const setupAutoFetch = () => {
        const settings = useSettingsStore.getState().settings;
        const autofetch = settings['git.autofetch'] ?? false;
        const period = settings['git.autofetchPeriod'] ?? 180;

        if (autoFetchInterval) clearInterval(autoFetchInterval);

        if (autofetch) {
            autoFetchInterval = setInterval(() => {
                const state = useGitStore.getState();
                if (state.isGitRepo && !state.isLoading && settings['git.enabled']) {
                    state.fetch();
                }
            }, period * 1000);
        }
    };

    setupAutoFetch();
    useSettingsStore.subscribe((state, prevState) => {
        if (state.settings['git.autofetch'] !== prevState.settings['git.autofetch'] || state.settings['git.autofetchPeriod'] !== prevState.settings['git.autofetchPeriod']) {
            setupAutoFetch();
        }
    });
}


function _signInFlow() {
    if (!Capacitor.isNativePlatform()) {
        useNotificationStore.getState().addNotification({ type: 'info', title: t('GitHub Sign In'), source: t('GitHub Auth'), message: t('Auth is available on Android only.') });
        return;
    }
    
    const isGloballyAuth = gitAccess.isGloballyAuthenticated();
    const isGranted = gitAccess.isGranted();

    // If logged in globally but Git is denied, just ask for Permission!
    if (isGloballyAuth && !isGranted) {
        gitAccess.requestToken().then(token => {
            if (token) {
                useNotificationStore.getState().addNotification({ type: 'success', title: t('GitHub Auth'), source: t('Git'), message: t('Source control access granted.') });
            }
        });
        return; // Stop here, no need to show palette
    } 

    // If already logged in and granted, tell the user, but let them switch accounts if they want.
    if (isGloballyAuth && isGranted) {
        useNotificationStore.getState().addNotification({ type: 'info', title: t('GitHub Auth'), source: t('Git'), message: t('You are already signed in to GitHub.') });
    }

    usePaletteStore.getState().openQuickPick(
        isGloballyAuth ? t('Select an action:') : t('Select how you want to sign in to GitHub'),
        [
            {
                id: 'oauth',
                label: isGloballyAuth ? t('Sign In with a different account') : t('Sign In with GitHub (Browser)'),
                description: t('Recommended for seamless experience'),
                leftIcon: 'github'
            },
            {
                id: 'pat',
                label: t('Sign In using Personal Access Token (PAT)'),
                description: t('Manually enter a token and email'),
                leftIcon: 'key'
            }
        ],
        (selected) => {
            if (selected.id === 'oauth') {
                useGithubAuthStore.getState().signInWithGitHub();
            } else if (selected.id === 'pat') {
                _signInWithPATFlow();
            }
        }
    );
}

function _signInWithPATFlow() {
    const openInput = usePaletteStore.getState().openInputBox;

    openInput(t('GitHub Username (e.g. octocat)'), (username) => {
        if (!username.trim()) return;
        openInput(t('Email for "{0}" — used for git commits', username.trim()), (email) => {
            if (!email.trim()) return;
            if (!email.includes('@')) {
                useNotificationStore.getState().addNotification({ type: 'error', title: t('GitHub Auth'), source: t('GitHub Auth'), message: t('Invalid email address.') });
                return;
            }
            openInput(t('GitHub Personal Access Token (needs "repo" scope)'), async (token) => {
                if (!token.trim()) return;
                const notif = useNotificationStore.getState();
                const loadingId = notif.addNotification({ type: 'loading', title: t('GitHub Auth'), source: t('GitHub Auth'), message: t('Validating token for "{0}"…', username.trim()) });

                try {
                    const success = await useGithubAuthStore.getState().loginWithPAT(token.trim(), email.trim());
                    notif.removeNotification(loadingId);
                    if (success) {
                        useGitStore.getState().refresh();
                        notif.addNotification({ type: 'success', title: t('GitHub Auth'), source: t('GitHub Auth'), message: t('Successfully signed in using PAT.') });
                    }
                } catch (e: any) {
                    notif.removeNotification(loadingId);
                    notif.addNotification({ type: 'error', title: t('GitHub Auth'), source: t('GitHub Auth'), message: e?.message ?? t('Unexpected error.') });
                }
            });
        });
    });
}


// ─── Safe Sign-Out Flow ───────────────────────────────────────────────────

function _signOutFlow() {
    const { user, logout } = useGithubAuthStore.getState();
    const notif = useNotificationStore.getState();

    if (!user) {
        notif.addNotification({ type: 'info', title: t('GitHub Auth'), source: t('GitHub Auth'), message: t('No active GitHub session.') });
        return;
    }

    // Type username to confirm
    usePaletteStore.getState().openInputBox(
        t('Type "{0}" to confirm sign out', user.login),
        async (inputVal) => {
            if (inputVal.trim() === user.login) {
                await logout();
                notif.addNotification({ type: 'success', title: t('Signed Out'), source: t('GitHub Auth'), message: t('Successfully signed out of GitHub.') });
                useGitStore.getState().refresh();
            } else {
                notif.addNotification({ type: 'error', title: t('Sign Out Failed'), source: t('GitHub Auth'), message: t('Username did not match. Action cancelled.') });
            }
        }
    );
}