// src/features/git/store/slices/gitBranchSlice.ts

import type { StateCreator }    from 'zustand';
import { Capacitor }            from '@capacitor/core';
import { usePaletteStore }      from '@/store/paletteStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useSettingsStore }     from '@/features/settings/store/settingsStore';
import { GitBackend }           from '../../core/GitBackend';
import { generateRandomBranchName } from '../../core/ops/branchTools';
import { handleGitAuthErrors }  from '../../utils/gitErrorHandler';
import { getCwd, notifyError, notifySuccess, assertNative } from '../_helpers';
import type { GitState, BranchSlice } from '../../types';
import { t } from '@/core/l10n';

export const createBranchSlice: StateCreator<GitState, [], [], BranchSlice> = (set, get) => ({
  currentBranch: 'main',
  branches:      [],

  // ── checkout ──────────────────────────────────────────────────────────────
  checkout: async (branchName) => {
    if (!Capacitor.isNativePlatform()) {
      set((s) => ({
        currentBranch: branchName,
        branches: s.branches.map((b) => ({ ...b, isCurrent: b.name === branchName })),
      }));
      notifySuccess(t('Switched to branch "{0}" (mock).', branchName));
      return;
    }
    const cwd = getCwd();
    if (!cwd || !assertNative('checkout')) return;
    set({ isLoading: true });
    try {
      await GitBackend.checkout(cwd, branchName);
      await get().refresh();
    } catch (e: any) {
      set({ isLoading: false });
      handleGitAuthErrors(e, t('Checkout Failed: {0}', branchName));
    }
  },

  // ── checkoutDetached & checkoutTag (P1) ───────────────────────────────────
  checkoutDetached: async (ref) => {
    const cwd = getCwd();
    if (!cwd || !assertNative('checkoutDetached')) return;
    const perform = async (target: string) => {
      if (!target.trim()) return;
      set({ isLoading: true });
      try {
        await GitBackend.checkoutDetached(cwd, target.trim());
        notifySuccess(t('Checked out detached HEAD at {0}.', target.trim().slice(0, 12)));
        await get().refresh({ userInitiated: true });
      } catch (e: any) {
        set({ isLoading: false });
        handleGitAuthErrors(e, t('Checkout Failed'));
      }
    };
    if (ref) {
      await perform(ref);
      return;
    }
    const { recentCommits } = get();
    usePaletteStore.getState().openQuickPick(
      t('Checkout detached HEAD at commit/ref'),
      recentCommits.map(c => ({
        id: c.hash,
        label: `${c.shortHash}  ${c.message}`,
        description: `${c.author} · ${c.date}`,
        leftIcon: 'git-commit',
      })),
      (selected) => { void perform(selected.id); },
    );
  },

  checkoutTag: async () => {
    const cwd = getCwd();
    if (!cwd || !assertNative('checkoutTag')) return;
    const { tags } = get();
    if (tags.length === 0) {
      notifyError(t('Checkout Tag'), t('No tags available in this repository.'));
      return;
    }
    usePaletteStore.getState().openQuickPick(
      t('Select a tag to checkout (detached HEAD)'),
      tags.map(tag => ({ id: tag, label: tag, description: t('Tag'), leftIcon: 'tag' })),
      (selected) => { void get().checkoutDetached(selected.id); },
    );
  },

  // ── openBranchPalette ─────────────────────────────────────────────────────
  openBranchPalette: async () => {
    const { branches, tags, recentCommits, currentBranch, checkout, checkoutDetached, createBranch, createBranchFrom, publishBranch } = get();
    const settings = useSettingsStore.getState().settings;

    const actionItems: any[] = [
      { id: 'create-branch', label: t('Create new branch'), leftIcon: 'plus', onSelect: createBranch },
      { id: 'create-branch-from', label: t('Create new branch from...'), leftIcon: 'repo-forked', onSelect: createBranchFrom },
      { id: 'publish-branch', label: t('Publish Branch'), description: t('Push branch to GitHub'), leftIcon: 'cloud-upload', onSelect: publishBranch },
      { id: 'checkout-detached', label: t('Checkout detached HEAD...'), description: t('Inspect a specific commit or ref'), leftIcon: 'git-commit', onSelect: () => checkoutDetached() },
    ];

    const checkoutType = settings['git.checkoutType'] ?? 'all';
    const sortOrder = settings['git.branchSortOrder'] ?? 'committerdate';
    const sortFn = (a: any, b: any) => sortOrder === 'name' ? a.name.localeCompare(b.name) : 0;

    const localBranches = branches.filter(b => !b.isRemote).sort(sortFn);
    const remoteBranches = branches.filter(b => b.isRemote).sort(sortFn);

    const items: any[] = [...actionItems];

    if (checkoutType === 'all' || checkoutType === 'local') {
      if (localBranches.length > 0) {
        items.push({ id: 'sep-local', type: 'separator', label: t('Local Branches') });
        for (const b of localBranches) {
          items.push({
            id: `local:${b.name}`,
            label: b.name,
            description: b.isCurrent ? t('Current Branch') : t('Local Branch'),
            leftIcon: b.isCurrent ? 'check' : 'git-branch',
            focusStyle: (b.isCurrent ? 'highlight' : 'normal') as 'highlight' | 'normal',
            onSelect: async () => { if (b.name !== currentBranch) await checkout(b.name); },
          });
        }
      }
    }

    if (checkoutType === 'all' || checkoutType === 'remote') {
      if (remoteBranches.length > 0) {
        items.push({ id: 'sep-remote', type: 'separator', label: t('Remote Branches') });
        for (const b of remoteBranches) {
          items.push({
            id: `remote:${b.name}`,
            label: b.name,
            description: t('Remote Branch'),
            leftIcon: 'cloud',
            onSelect: async () => { if (b.name !== currentBranch) await checkout(b.name); },
          });
        }
      }
    }

    if ((checkoutType === 'all' || checkoutType === 'tags') && tags.length > 0) {
      items.push({ id: 'sep-tags', type: 'separator', label: t('Tags') });
      for (const tag of tags) {
        items.push({
          id: `tag:${tag}`,
          label: tag,
          description: t('Tag (detached HEAD)'),
          leftIcon: 'tag',
          onSelect: async () => { await checkoutDetached(tag); },
        });
      }
    }

    if (checkoutType === 'all' && recentCommits.length > 0) {
      items.push({ id: 'sep-recent', type: 'separator', label: t('Recent Commits') });
      for (const c of recentCommits.slice(0, 6)) {
        items.push({
          id: `commit:${c.hash}`,
          label: `${c.shortHash}  ${c.message}`,
          description: t('Detached HEAD'),
          leftIcon: 'git-commit',
          onSelect: async () => { await checkoutDetached(c.hash); },
        });
      }
    }

    usePaletteStore.getState().openQuickPick(
      t('Select a branch, tag, commit, or action'),
      items,
      async (selected: any) => {
        if (selected.onSelect) await selected.onSelect();
      },
    );
  },

  checkoutViaPalette: async () => get().openBranchPalette(),

  // ── Helper: Format & Validate Branch Name ─────────────────────────────────
  _formatBranchName: (rawName: string): string | null => {
    const settings = useSettingsStore.getState().settings;
    let name = rawName.trim();
    if (!name) return null;

    // Setting: Whitespace Replacement
    const spaceChar = settings['git.branchWhitespaceChar'] ?? '-';
    name = name.replace(/\s+/g, spaceChar);

    // Setting: Branch Prefix
    const prefix = settings['git.branchPrefix'] ?? '';
    if (prefix && !name.startsWith(prefix)) {
      name = prefix + name;
    }

    // Setting: Validation Regex
    const regexStr = settings['git.branchValidationRegex'];
    if (regexStr) {
      try {
        const regex = new RegExp(regexStr);
        if (!regex.test(name)) {
          notifyError(t('Invalid Branch Name'), t('Branch name "{0}" does not match the required format: {1}', name, regexStr));
          return null;
        }
      } catch (e) {
        console.error('Invalid regex in settings:', regexStr);
      }
    }
    return name;
  },

  // ── createBranch ──────────────────────────────────────────────────────────
  createBranch: async () => {
    const randomEnabled = Boolean(useSettingsStore.getState().settings['git.branchRandomName.enable']);
    const placeholder = randomEnabled
      ? t('New branch name (blank for e.g. {0})', generateRandomBranchName())
      : t('New branch name (creates from current HEAD)');
    usePaletteStore.getState().openInputBox(
      placeholder,
      async (rawName) => {
        const candidate = rawName.trim() || (randomEnabled ? generateRandomBranchName() : '');
        const name = (get() as any)._formatBranchName(candidate);
        if (!name) return;

        if (!Capacitor.isNativePlatform()) {
          set((s) => ({
            currentBranch: name,
            branches: [
              { name, isCurrent: true, isRemote: false, ahead: 0, behind: 0 },
              ...s.branches.map((b) => ({ ...b, isCurrent: false })),
            ],
          }));
          notifySuccess(t('Switched to new branch "{0}" (mock).', name));
          return;
        }

        const cwd = getCwd();
        if (!cwd || !assertNative('createBranch')) return;
        set({ isLoading: true });
        try {
          await GitBackend.createBranch(cwd, name);
          await get().refresh();
          notifySuccess(t('Switched to new branch "{0}".', name));
        } catch (e: any) {
          set({ isLoading: false });
          handleGitAuthErrors(e, t('Create Branch Failed'));
        }
      }
    );
  },

  // ── createBranchFrom ──────────────────────────────────────────────────────
  createBranchFrom: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('createBranchFrom')) return;
    const { branches } = get();

    usePaletteStore.getState().openQuickPick(
      t('Select a branch to create from'),
      branches.map(b => ({ id: b.name, label: b.name, leftIcon: 'git-branch' })),
      (selectedBase) => {
        usePaletteStore.getState().openInputBox(t('New branch name (base: {0})', selectedBase.id), async (rawName) => {
          const name = (get() as any)._formatBranchName(rawName);
          if (!name) return;

          set({ isLoading: true });
          try { 
            await GitBackend.createBranch(cwd, name, selectedBase.id); 
            await get().refresh(); 
            notifySuccess(t('Created and switched to branch "{0}"', name));
          } 
          catch (e: any) { 
            set({ isLoading: false }); 
            handleGitAuthErrors(e, t('Create Branch Failed'));
          }
        });
      }
    );
  },

  // ── mergeBranch & rebaseBranch ────────────────────────────────
  mergeBranch: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('merge')) return;
    const { branches, currentBranch } = get();
    const otherBranches = branches.filter(b => !b.isCurrent);

    usePaletteStore.getState().openQuickPick(
      t('Select a branch to merge into {0}', currentBranch),
      otherBranches.map(b => ({ id: b.name, label: b.name, leftIcon: 'git-merge' })),
      async (selected) => {
        set({ isLoading: true });
        try { 
          await GitBackend.merge(cwd, selected.id); 
          notifySuccess(t('Merged {0} into {1}', selected.id, currentBranch)); 
          await get().refresh(); 
        } 
        catch (e: any) { 
          set({ isLoading: false }); 
          handleGitAuthErrors(e, t('Merge Failed'));
        }
      }
    );
  },

  rebaseBranch: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('rebase')) return;
    const { branches, currentBranch } = get();
    const otherBranches = branches.filter(b => !b.isCurrent);

    usePaletteStore.getState().openQuickPick(
      t('Select a branch to rebase {0} onto', currentBranch),
      otherBranches.map(b => ({ id: b.name, label: b.name, leftIcon: 'repo-forked' })),
      async (selected) => {
        set({ isLoading: true });
        try { 
          await GitBackend.rebase(cwd, selected.id); 
          notifySuccess(t('Rebased {0} onto {1}', currentBranch, selected.id)); 
          await get().refresh(); 
        } 
        catch (e: any) { 
          set({ isLoading: false }); 
          handleGitAuthErrors(e, t('Rebase Failed'));
        }
      }
    );
  },

  renameBranch: async () => {
    const { currentBranch } = get();
    usePaletteStore.getState().openInputBox(
      t('Rename "{0}" to:', currentBranch),
      async (rawName) => {
        const newName = (get() as any)._formatBranchName(rawName);
        if (!newName || newName === currentBranch) return;

        const cwd = getCwd();
        if (!cwd || !assertNative('renameBranch')) return;
        set({ isLoading: true });
        try {
          await GitBackend.renameBranch(cwd, currentBranch, newName);
          await get().refresh();
        } catch (e: any) {
          set({ isLoading: false });
          handleGitAuthErrors(e, t('Rename Branch Failed')); 
        }
      }
    );
  },

  // ── deleteBranch ──────────────────────────────────────────────────────────
  deleteBranch: async () => {
    const { branches } = get();
    const deletable = branches.filter(b => !b.isCurrent && !b.isRemote);

    if (deletable.length === 0) {
      useNotificationStore.getState().addNotification({ type: 'info', title: t('Git'), source: t('Git'), message: t('No local branches available to delete.') });
      return;
    }

    usePaletteStore.getState().openQuickPick(
      t('Select branch to delete'),
      deletable.map(b => ({ id: b.name, label: b.name, description: t('Local Branch'), leftIcon: 'git-branch' })),
      async (selected) => {
        const cwd = getCwd(); if (!cwd || !assertNative('deleteBranch')) return;

        const performDelete = async () => {
          try {
            await GitBackend.deleteBranch(cwd, selected.id);
            await get().refresh();
            notifySuccess(t('Deleted branch {0}', selected.id));
          } catch (e: any) {
            handleGitAuthErrors(e, t('Delete Branch Failed'));
          }
        };

        // Setting: Confirm Branch Delete
        const settings = useSettingsStore.getState().settings;
        if (settings['git.confirmBranchDelete'] ?? true) {
          const notif = useNotificationStore.getState();
          const nid = notif.addNotification({
            type: 'confirmation', title: t('Delete Branch'), source: t('Git'),
            message: t('Delete local branch "{0}"? This cannot be undone.', selected.id),
            actions: [
              { label: t('Delete'), variant: 'type1', customStyle: { backgroundColor: '#d32f2f', color: '#fff', borderColor: '#d32f2f' }, onClick: () => { notif.removeNotification(nid); performDelete(); } },
              { label: t('Cancel'), variant: 'type2', onClick: () => notif.removeNotification(nid) },
            ],
          });
        } else {
          await performDelete();
        }
      }
    );
  },

  // ── deleteRemoteBranch ────────────────────────────────────────────────────
  deleteRemoteBranch: async () => {
    const cwd = getCwd(); if (!cwd || !assertNative('deleteRemoteBranch')) return;
    const remoteBranches = get().branches.filter(b => b.isRemote);

    if (!remoteBranches.length) { notifyError(t('Delete Remote Branch'), t('No remote branches found.')); return; }

    usePaletteStore.getState().openQuickPick(
      t('Select a remote branch to delete'),
      remoteBranches.map(b => ({ id: b.name, label: b.name, leftIcon: 'cloud' })),
      async (selected) => {
        const parts = selected.id.split('/'); 
        if (parts.length < 2) return;
        const remote = parts[0];
        const branchName = parts.slice(1).join('/');

        const performDelete = async () => {
          set({ isLoading: true });
          try { 
            await GitBackend.deleteRemoteBranch(cwd, remote, branchName); 
            notifySuccess(t('Deleted remote branch {0}', selected.id)); 
            await get().refresh(); 
          } catch (e: any) { 
            set({ isLoading: false }); 
            handleGitAuthErrors(e, t('Delete Remote Branch Failed'));
          }
        };

        // Setting: Confirm Branch Delete
        const settings = useSettingsStore.getState().settings;
        if (settings['git.confirmBranchDelete'] ?? true) {
          const notif = useNotificationStore.getState();
          const nid = notif.addNotification({
            type: 'confirmation', title: t('Delete Remote Branch'), source: t('Git'),
            message: t('Delete remote branch "{0}" from GitHub? This cannot be undone.', selected.id),
            actions: [
              { label: t('Delete'), variant: 'type1', customStyle: { backgroundColor: '#d32f2f', color: '#fff', borderColor: '#d32f2f' }, onClick: () => { notif.removeNotification(nid); performDelete(); } },
              { label: t('Cancel'), variant: 'type2', onClick: () => notif.removeNotification(nid) }
            ]
          });
        } else {
          await performDelete();
        }
      }
    );
  },
});