// src/features/git/store/slices/gitRepoSlice.ts

import type { StateCreator }    from 'zustand';
import { useNotificationStore } from '@/store/notificationStore';
import { usePaletteStore }      from '@/store/paletteStore';
import type { QuickPickItem }   from '@/store/paletteStore';
import { useFilePickerStore }   from '@/store/filePickerStore';
import { useExplorerStore }     from '@/features/explorer/store/exploreStore';
import { useSettingsStore }     from '@/features/settings/store/settingsStore';
import { GitBackend }           from '../../core/GitBackend';
import { gitAccess }            from '../../gitAccess'; 
import { showGitAuthMenu }      from '../../utils/gitAuthMenu';
import { handleGitAuthErrors }  from '../../utils/gitErrorHandler';
import { getCwd, getWorkspaceCwd, setActiveRepoCwd, normalizeGitPath, notifyError, assertNative } from '../_helpers';
import { clearSessionParentOverride } from './gitStatusSlice';
import type { GitState, RepoSlice } from '../../types';
import { t } from '@/core/l10n';

const nestedInitConfirmedWorkspaces = new Set<string>();

export const createRepoSlice: StateCreator<GitState, [], [], RepoSlice> = (set, get) => ({

  /**
   * Initializes a new Git repository in the currently opened workspace folder
   * (never silently inside a parent repository). Prompts once if the opened
   * folder is already nested inside a parent repository.
   */
  initRepo: async () => {
    const workspaceCwd = getWorkspaceCwd();
    if (!workspaceCwd) {
      notifyError(t('Initialize Repository'), t('Open a folder before initializing a Git repository.'));
      return;
    }
    if (!assertNative('initRepo')) return;

    const normWs = normalizeGitPath(workspaceCwd);
    const { detectedParentRepoPath, isParentRepo, hasLocalRepo, activeRepoRoot } = get();
    const parentPath = detectedParentRepoPath || (isParentRepo && !hasLocalRepo ? activeRepoRoot : null);

    const executeInit = async () => {
      const settings = useSettingsStore.getState().settings;
      const defaultBranch = settings['git.defaultBranchName'] ?? 'main';

      set({ isLoading: true });
      get().setBusyAction('init', true);
      try {
        await (GitBackend as any).init(workspaceCwd, defaultBranch);
        clearSessionParentOverride(workspaceCwd);
        setActiveRepoCwd(workspaceCwd);
        useNotificationStore.getState().addNotification({
          type: 'success',
          title: t('Git'),
          source: t('Git'),
          message: t('Repository initialized with branch "{0}".', defaultBranch),
        });
        await get().refresh({ userInitiated: true });
      } catch (e: any) {
        set({ isLoading: false });
        handleGitAuthErrors(e, t('Init Failed'));
      } finally {
        get().setBusyAction('init', false);
      }
    };

    if (parentPath && !nestedInitConfirmedWorkspaces.has(normWs)) {
      const parentName = parentPath.split('/').pop() || parentPath;
      const notif = useNotificationStore.getState();
      const nid = notif.addNotification({
        type: 'confirmation',
        title: t('Initialize Nested Repository'),
        source: t('Git'),
        message: t('This folder is inside a parent Git repository ({0}). Initializing a new repository here will create a nested repository. Continue?', parentName),
        actions: [
          {
            label: t('Initialize Here'),
            variant: 'type1',
            onClick: () => {
              notif.removeNotification(nid);
              nestedInitConfirmedWorkspaces.add(normWs);
              void executeInit();
            },
          },
          {
            label: t('Cancel'),
            variant: 'type2',
            onClick: () => notif.removeNotification(nid),
          },
        ],
      });
      return;
    }

    await executeInit();
  },

  /**
   * Clones a remote repository to the local filesystem.
   * Utilizes the dynamic Command Palette to show GitHub repositories directly,
   * or accepts a manually typed URL.
   */
  cloneRepo: async () => {
    if (!assertNative('cloneRepo')) return;

    // Helper to execute the actual clone command
    const performClone = async (url: string) => {
      if (!url.trim()) return;
      const parentDir = await useFilePickerStore.getState().showPicker({ mode: 'folder', title: 'Select Destination Folder', buttonText: 'Clone Here' });
      if (!parentDir) return; 

      set({ isLoading: true });
      get().setBusyAction('clone', true);
      const notif = useNotificationStore.getState();
      const loadingId = notif.addNotification({ type: 'loading', title: t('Git'), source: t('Git'), message: t('Cloning {0}…', url.trim()) });

      try {
        await GitBackend.clone(url.trim(), parentDir);
        notif.removeNotification(loadingId);
        set({ isLoading: false });

        let targetName = url.split('/').pop() || 'repo';
        if (targetName.endsWith('.git')) targetName = targetName.slice(0, -4);
        const finalPath = `${parentDir}/${targetName}`.replace(/\/+/g, '/');

        notif.addNotification({ type: 'success', title: t('Git'), source: t('Git'), message: t('Repository cloned into {0}.', targetName) });
        useExplorerStore.getState().setWorkspace(targetName, finalPath);
      } catch (e: any) {
        notif.removeNotification(loadingId); set({ isLoading: false }); handleGitAuthErrors(e, t('Clone Failed'));
      } finally {
        get().setBusyAction('clone', false);
      }
    };

    // 1. Authenticate and fetch repos
    let token: string | null = null;
    if (gitAccess.isGloballyAuthenticated()) token = await gitAccess.requestToken();

    set({ isLoading: true });
    let repos: any[] = [];
    if (token) {
      try {
        const res = await fetch('https://api.github.com/user/repos?sort=updated&per_page=100', { headers: { Authorization: `Bearer ${token}` } });
        if (res.ok) repos = await res.json();
      } catch (e) {}
    }
    set({ isLoading: false });

    // 2. Build initial static options
    const initialOptions: QuickPickItem[] = [];
    if (!token) {
      const isGloballyAuth = gitAccess.isGloballyAuthenticated();
      initialOptions.push({ 
        id: 'auth', label: isGloballyAuth ? t('Grant Source Control Access') : t('Sign in to GitHub'), 
        description: t('Connect GitHub to see and clone your repositories directly'), leftIcon: isGloballyAuth ? 'shield' : 'github' 
      });
    } else {
      repos.forEach(r => {
        initialOptions.push({
          id: r.clone_url, label: r.full_name, description: r.private ? t('Private Repository') : t('Public Repository'),
          leftIcon: r.private ? 'lock' : 'repo', data: { url: r.clone_url }
        });
      });
    }

    initialOptions.push({ id: 'custom-url-static', label: t('Clone from custom URL...'), description: t('Type a URL to clone a repository'), leftIcon: 'link' });

    // 3. Open dynamic QuickPick
    const palette = usePaletteStore.getState();
    palette.openQuickPick(
      t('Enter Remote URL to clone...'),
      
      // Dynamic Generator Function
      (query: string) => {
        const q = query.trim();
        if (q.length > 0) {
          const isStrictUrl = q.startsWith('http') || q.startsWith('git@') || q.includes('://') || q.startsWith('github.com');
          const dynamicItem: QuickPickItem = {
            id: 'custom-url-dynamic', label: t('Clone from URL'), description: q, leftIcon: 'link', data: { url: q }
          };
          if (isStrictUrl) return [dynamicItem];
          return [dynamicItem, ...initialOptions];
        }
        return initialOptions;
      },
      
      // On Select Handler
      (selected) => {
        if (selected.id === 'auth') {
          showGitAuthMenu(t('Clone Repository'), t('Please sign in or grant access to view your repositories.'));
        } else if (selected.id === 'custom-url-static') {
          palette.openInputBox(t('Enter Remote URL to clone...'), performClone);
        } else {
          performClone(selected.data?.url || selected.id);
        }
      }
    );
  },

  /**
   * Publishes the current local branch to a remote.
   * If no remote is configured, it prompts the user to create a new GitHub repository 
   * or link to an existing empty one.
   */
  publishBranch: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('publishBranch')) return;
    if (get().isLoading) return;
    const { currentBranch } = get();
    const notif = useNotificationStore.getState();

    // Ensure there is at least one commit on HEAD before creating/adding a remote or pushing
    const hasCommit = await GitBackend.hasHeadCommit(cwd);
    if (!hasCommit) {
      notifyError(
        t('Publish Failed'),
        t('No commits on the current branch yet. Stage and commit your changes before publishing.'),
      );
      return;
    }

    const liveBranch = (await GitBackend.getCurrentBranch(cwd)) || currentBranch;
    if (!liveBranch || liveBranch === 'HEAD (detached)') {
      notifyError(
        t('Publish Failed'),
        t('Cannot publish in detached HEAD state. Please checkout or create a branch first.'),
      );
      return;
    }

    // Check if remote already exists
    let hasRemote = false;
    try { hasRemote = (await GitBackend.run('remote', cwd)).trim().length > 0; } catch {}

    if (hasRemote) {
      set({ isLoading: true });
      get().setBusyAction('publish', true);
      try {
        await GitBackend.pushSetUpstream(cwd, liveBranch);
        notif.addNotification({ type: 'success', title: t('Git'), source: t('Git'), message: t('Branch "{0}" published.', liveBranch) });
        await get().refresh();
      } catch (e: any) { set({ isLoading: false }); handleGitAuthErrors(e, t('Publish Failed')); }
      finally { get().setBusyAction('publish', false); }
      return;
    }

    // Authenticate and fetch existing user repos
    let token: string | null = null;
    if (gitAccess.isGloballyAuthenticated()) token = await gitAccess.requestToken();

    set({ isLoading: true });
    let existingRepos: any[] = [];
    if (token) {
      try {
        const res = await fetch('https://api.github.com/user/repos?sort=pushed&per_page=50', { headers: { Authorization: `Bearer ${token}` } });
        if (res.ok) existingRepos = await res.json();
      } catch (e) {}
    }
    set({ isLoading: false });

    const repoName = cwd.split('/').pop() || 'my-project';
    const initialOptions: QuickPickItem[] = [];

    // Build initial static options
    if (!token) {
      const isGloballyAuth = gitAccess.isGloballyAuthenticated();
      initialOptions.push({ 
        id: 'auth', label: isGloballyAuth ? t('Grant Source Control Access') : t('Sign in to GitHub'), 
        description: t('Publish directly to your GitHub account'), leftIcon: isGloballyAuth ? 'shield' : 'github' 
      });
    } else {
      initialOptions.push({ id: 'create-private', label: t('Publish to GitHub privately'), description: t('Create a new private repository'), leftIcon: 'lock', data: { isNew: true, isPrivate: true } });
      initialOptions.push({ id: 'create-public', label: t('Publish to GitHub publicly'), description: t('Create a new public repository'), leftIcon: 'globe', data: { isNew: true, isPrivate: false } });
      existingRepos.forEach(r => {
        initialOptions.push({ id: r.clone_url, label: t('Push to existing: {0}', r.full_name), description: r.private ? t('Private') : t('Public'), leftIcon: 'repo', data: { isNew: false, url: r.clone_url } });
      });
    }

    initialOptions.push({ id: 'custom-url-static', label: t('Enter remote URL manually...'), description: t('Click to type a URL (e.g. https://github.com/...)'), leftIcon: 'link' });

    // Open dynamic QuickPick
    const palette = usePaletteStore.getState();
    palette.openQuickPick(
      t('Enter Remote URL to publish to...'),
      
      // Dynamic Generator Function
      (query: string) => {
        const q = query.trim();
        if (q.length > 0) {
          const isStrictUrl = q.startsWith('http') || q.startsWith('git@') || q.includes('://') || q.startsWith('github.com');
          const dynamicItem: QuickPickItem = {
            id: 'custom-url-dynamic', label: t('Publish to URL'), description: q, leftIcon: 'link', data: { url: q }
          };
          if (isStrictUrl) return [dynamicItem];
          return [dynamicItem, ...initialOptions];
        }
        return initialOptions;
      },

      // On Select Handler
      async (selected) => {
        if (selected.id === 'auth') {
          showGitAuthMenu(t('Publish Branch'), t('Please sign in or grant access to publish to GitHub.'));
          return;
        }

        if (selected.id === 'custom-url-static') {
          palette.openInputBox(t('Enter Remote URL to publish to...'), async (url) => {
            if (!url.trim()) return;
            set({ isLoading: true });
            try {
              await GitBackend.addRemote(cwd, url.trim());
              await GitBackend.pushSetUpstream(cwd, liveBranch);
              notif.addNotification({ type: 'success', title: t('Git'), source: t('Git'), message: t('Branch "{0}" published.', liveBranch) });
              await get().refresh();
            } catch (e: any) { set({ isLoading: false }); handleGitAuthErrors(e, t('Publish Failed')); }
          });
          return;
        }
        
        // Handle Dynamic URL or GitHub API Creation
        if (get().isLoading) return;
        set({ isLoading: true });
        const isDynamicUrl = selected.id === 'custom-url-dynamic';
        const loadingId = notif.addNotification({ type: 'loading', title: t('Git'), source: t('Git'), message: selected.data?.isNew ? t('Creating repository "{0}"…', repoName) : t('Adding remote and pushing…') });

        try {
          if (isDynamicUrl) {
            await GitBackend.addRemote(cwd, selected.data.url);
          } else if (selected.data?.isNew) {
            const cloneUrl = await GitBackend.createGithubRepo(repoName, selected.data.isPrivate, token!);
            await GitBackend.addRemote(cwd, cloneUrl);
          } else {
            await GitBackend.addRemote(cwd, selected.data.url);
          }
          await GitBackend.pushSetUpstream(cwd, liveBranch);
          notif.removeNotification(loadingId);
          notif.addNotification({ type: 'success', title: t('Git'), source: t('Git'), message: t('Successfully published branch "{0}".', liveBranch) });
          await get().refresh();
        } catch (e: any) {
          notif.removeNotification(loadingId); set({ isLoading: false }); handleGitAuthErrors(e, t('Publish Failed'));
        }
      }
    );
  },
  
  /**
   * Creates a new Git tag locally. Prompts the user for a tag name and an optional message.
   */
  createTag: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('createTag')) return;
    usePaletteStore.getState().openInputBox(t('Tag name (e.g. v1.0.0)'), (name) => {
      if (!name.trim()) return;
      usePaletteStore.getState().openInputBox(t('Message (optional). Leave empty for a lightweight tag.'), async (msg) => {
        set({ isLoading: true });
        try { 
          await GitBackend.createTag(cwd, name.trim(), msg); 
          useNotificationStore.getState().addNotification({ type: 'success', title: t('Git'), source: t('Git'), message: t('Tag "{0}" created.', name.trim()) });
          await get().refresh(); 
        } catch (e: any) { set({ isLoading: false }); handleGitAuthErrors(e, t('Create Tag Failed')); }
      });
    });
  },

  /**
   * Deletes a local Git tag by name via a QuickPick selection.
   */
  deleteTag: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('deleteTag')) return;
    const { tags } = get() as any; 
    if (!tags || !tags.length) { notifyError(t('Delete Tag'), t('No local tags found.')); return; }

    usePaletteStore.getState().openQuickPick(
      t('Select a tag to delete'), tags.map((tag: string) => ({ id: tag, label: tag, leftIcon: 'tag' })),
      async (selected) => {
        set({ isLoading: true });
        try { 
          await GitBackend.deleteTag(cwd, selected.id); 
          useNotificationStore.getState().addNotification({ type: 'success', title: t('Git'), source: t('Git'), message: t('Tag "{0}" deleted.', selected.id) });
          await get().refresh(); 
        } catch (e: any) { set({ isLoading: false }); handleGitAuthErrors(e, t('Delete Tag Failed')); }
      }
    );
  },

  /**
   * Pushes all local tags to the configured remote repository.
   */
  pushTags: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('pushTags')) return;
    set({ isLoading: true });
    try { 
      await GitBackend.pushTags(cwd); 
      useNotificationStore.getState().addNotification({ type: 'success', title: t('Git'), source: t('Git'), message: t('Tags pushed to remote successfully.') });
      await get().refresh(); 
    } catch (e: any) { set({ isLoading: false }); handleGitAuthErrors(e, t('Push Tags Failed')); }
  },
});