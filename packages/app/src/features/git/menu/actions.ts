// features/git/menu/actions.ts
import type { MenuItem } from '@/store/menuStore';
import { useGitStore } from '@/features/git/store/gitStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useOutputStore } from '@/features/termis/components/output/store/outputStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { t } from '@/core/l10n';

/**
 * Dynamically builds Source Control "Changes" toolbar and overflow menu items
 * using live `useGitStore.getState()` so `disabled` flags and action handlers are never stale.
 */
export function getChangesActions(): MenuItem[] {
  const s = useGitStore.getState();
  const allowForcePush = Boolean(useSettingsStore.getState().settings['git.allowForcePush']);
  const seqKind = s.sequencer?.kind ?? null;
  const hasConflicts = s.mergeChanges.length > 0;

  return [
    {
      id: 'git-stage-all',
      icon: 'check',
      label: 'Stage All Changes',
      disabled: s.unstagedFiles.length === 0,
      onClick: () => useGitStore.getState().stageAll(),
    },
    {
      id: 'git-changes-refresh',
      icon: 'refresh',
      label: 'Refresh',
      onClick: () => useGitStore.getState().refresh(),
    },

    // ── Quick top-level ──────────────────────────────────────────────────────
    { id: 'pull', label: 'Pull', icon: 'arrow-down', disabled: !s.hasUpstream, onClick: () => useGitStore.getState().pull() },
    { id: 'push', label: 'Push', icon: 'arrow-up', disabled: !s.hasUpstream, onClick: () => useGitStore.getState().push() },
    { id: 'clone', label: 'Clone…', icon: 'repo-clone', onClick: () => useGitStore.getState().cloneRepo() },
    { id: 'checkout', label: 'Checkout to…', icon: 'git-branch', onClick: () => useGitStore.getState().openBranchPalette() },
    { id: 'fetch', label: 'Fetch', icon: 'sync', onClick: () => useGitStore.getState().fetch() },

    { id: 'sep0', type: 'separator' },

    // ── Commit ───────────────────────────────────────────────────────────────
    {
      id: 'commit-submenu',
      label: 'Commit',
      children: [
        { id: 'c-staged', label: 'Commit Staged', disabled: s.stagedFiles.length === 0, onClick: () => useGitStore.getState().commit() },
        { id: 'c-all', label: 'Commit All', disabled: s.stagedFiles.length + s.unstagedFiles.length === 0, onClick: () => useGitStore.getState().commit({ all: true }) },
        { id: 'c-undo', label: 'Undo Last Commit', disabled: s.recentCommits.length === 0, onClick: () => useGitStore.getState().undoLastCommit() },
        { id: 'c-reset', label: 'Reset Current Branch To…', disabled: s.recentCommits.length === 0, onClick: () => useGitStore.getState().resetViaPalette() },
        { id: 'c-seq-continue', label: seqKind ? t('Continue {0}', seqKind) : 'Continue Operation', disabled: !seqKind || hasConflicts, onClick: () => useGitStore.getState().sequencerContinue() },
        ...(seqKind === 'rebase'
          ? [{ id: 'c-seq-skip', label: 'Skip Rebase Commit', onClick: () => useGitStore.getState().sequencerSkip() }]
          : []),
        { id: 'c-abort', label: seqKind ? t('Abort {0}', seqKind) : 'Abort Rebase', disabled: !seqKind && !s.isRebasing, onClick: () => seqKind ? useGitStore.getState().sequencerAbort() : useGitStore.getState().abortRebase() },
        { type: 'separator', id: 'c-sep1' },
        { id: 'c-amend-staged', label: 'Commit Staged (Amend)', disabled: s.recentCommits.length === 0, onClick: () => useGitStore.getState().commitAmend() },
        { id: 'c-amend-all', label: 'Commit All (Amend)', disabled: s.recentCommits.length === 0, onClick: () => useGitStore.getState().commitAmend({ all: true }) },
        { type: 'separator', id: 'c-sep2' },
        { id: 'c-sign-staged', label: 'Commit Staged (Signed Off)', disabled: s.stagedFiles.length === 0, onClick: () => useGitStore.getState().commit({ signoff: true }) },
        { id: 'c-sign-all', label: 'Commit All (Signed Off)', disabled: s.stagedFiles.length + s.unstagedFiles.length === 0, onClick: () => useGitStore.getState().commit({ all: true, signoff: true }) },
        { type: 'separator', id: 'c-sep3' },
        { id: 'c-options', label: 'Commit Options…', onClick: () => useGitStore.getState().setCommitOptionsOpen(true) },
        { id: 'c-editor', label: 'Expand Commit Input…', onClick: () => useGitStore.getState().setCommitEditorOpen(true) },
      ],
    },

    // ── Changes ───────────────────────────────────────────────────────────────
    {
      id: 'changes-group',
      label: 'Changes',
      icon: 'diff',
      children: [
        {
          id: 'toggle-view-mode',
          label: s.viewMode === 'list' ? 'View as Tree' : 'View as List',
          icon: s.viewMode === 'list' ? 'list-tree' : 'list-flat',
          onClick: () => useGitStore.getState().setViewMode(s.viewMode === 'list' ? 'tree' : 'list'),
        },
        { type: 'separator', id: 'ch-sep-view' },
        { id: 'stage-all', label: 'Stage All Changes', onClick: () => useGitStore.getState().stageAll(), disabled: s.unstagedFiles.length === 0 },
        { id: 'stage-all-tracked', label: 'Stage All Tracked', onClick: () => void useGitStore.getState().stageAllTracked(), disabled: s.unstagedFiles.length === 0 },
        { id: 'stage-all-untracked', label: 'Stage All Untracked', onClick: () => void useGitStore.getState().stageAllUntracked(), disabled: s.unstagedFiles.every(f => f.status !== 'untracked') },
        { id: 'unstage-all', label: 'Unstage All Changes', onClick: () => useGitStore.getState().unstageAll(), disabled: s.stagedFiles.length === 0 },
        {
          id: 'discard-all',
          label: 'Discard All Changes',
          disabled: s.unstagedFiles.length === 0,
          onClick: () => {
            const notif = useNotificationStore.getState();
            let nid = '';
            nid = notif.addNotification({
              type: 'confirmation',
              title: t('Discard All Changes'),
              source: t('Git'),
              message: t('Discard ALL unstaged changes? This cannot be undone.'),
              actions: [
                {
                  label: t('Discard'),
                  variant: 'type1',
                  customStyle: { backgroundColor: '#d32f2f', color: '#fff', borderColor: '#d32f2f' },
                  onClick: () => {
                    notif.removeNotification(nid);
                    void useGitStore.getState().discardAll();
                  },
                },
                { label: t('Cancel'), onClick: () => notif.removeNotification(nid) },
              ],
            });
          },
        },
      ],
    },

    // ── Pull, Push ────────────────────────────────────────────────────────────
    {
      id: 'pull-push-submenu',
      label: 'Pull, Push',
      children: [
        { id: 'pp-sync', label: 'Sync', onClick: () => useGitStore.getState().sync(), disabled: !s.hasUpstream },
        { id: 'pp-publish', label: 'Publish Branch…', onClick: () => useGitStore.getState().publishBranch(), disabled: s.hasUpstream },
        { type: 'separator', id: 'pp-s1' },
        { id: 'pp-pull', label: 'Pull', onClick: () => useGitStore.getState().pull(), disabled: !s.hasUpstream },
        { id: 'pp-pull-rebase', label: 'Pull (Rebase)', onClick: () => useGitStore.getState().pullRebase(), disabled: !s.hasUpstream },
        { id: 'pp-pull-from', label: 'Pull from…', onClick: () => useGitStore.getState().pullFrom() },
        { type: 'separator', id: 'pp-s2' },
        { id: 'pp-push', label: 'Push', onClick: () => useGitStore.getState().push(), disabled: !s.hasUpstream },
        ...(allowForcePush
          ? [{ id: 'pp-push-force', label: 'Force Push (with lease)…', onClick: () => useGitStore.getState().pushForce(), disabled: !s.hasUpstream }]
          : []),
        { id: 'pp-push-to', label: 'Push to…', onClick: () => useGitStore.getState().pushTo() },
        { type: 'separator', id: 'pp-s3' },
        { id: 'pp-fetch', label: 'Fetch', onClick: () => useGitStore.getState().fetch(), disabled: !s.hasUpstream },
        { id: 'pp-fetch-prune', label: 'Fetch (Prune)', onClick: () => useGitStore.getState().fetchPrune(), disabled: !s.hasUpstream },
        { id: 'pp-fetch-all', label: 'Fetch From All Remotes', onClick: () => useGitStore.getState().fetchAll() },
      ],
    },

    // ── Branch ────────────────────────────────────────────────────────────────
    {
      id: 'branch-submenu',
      label: 'Branch',
      children: [
        { id: 'b-merge', label: 'Merge Branch…', onClick: () => useGitStore.getState().mergeBranch() },
        { id: 'b-rebase', label: 'Rebase Branch…', onClick: () => useGitStore.getState().rebaseBranch() },
        { type: 'separator', id: 'b-sep1' },
        { id: 'b-create', label: 'Create Branch…', onClick: () => useGitStore.getState().createBranch() },
        { id: 'b-create-from', label: 'Create Branch From…', onClick: () => useGitStore.getState().createBranchFrom() },
        { type: 'separator', id: 'b-sep2' },
        { id: 'b-rename', label: 'Rename Branch…', onClick: () => useGitStore.getState().renameBranch() },
        { id: 'b-delete', label: 'Delete Branch…', onClick: () => useGitStore.getState().deleteBranch() },
        { id: 'b-delete-rem', label: 'Delete Remote Branch…', onClick: () => useGitStore.getState().deleteRemoteBranch() },
        { type: 'separator', id: 'b-sep3' },
        { id: 'b-publish', label: 'Publish Branch…', onClick: () => useGitStore.getState().publishBranch(), disabled: s.hasUpstream },
        { type: 'separator', id: 'b-sep4' },
        { id: 'b-checkout-tag', label: 'Checkout Tag…', onClick: () => void commands.executeCommand('git.checkoutTag'), disabled: s.tags.length === 0 },
        { id: 'b-checkout-detached', label: 'Checkout Detached HEAD…', onClick: () => void commands.executeCommand('git.checkoutDetached') },
        { type: 'separator', id: 'b-sep5' },
        { id: 'b-compare', label: 'Compare Branches…', onClick: () => void commands.executeCommand('git.compareBranches') },
        { id: 'b-prune-merged', label: 'Prune Merged Branches…', onClick: () => void commands.executeCommand('git.pruneMergedBranches') },
      ],
    },

    // ── Remote ────────────────────────────────────────────────────────────────
    {
      id: 'remote-submenu',
      label: 'Remote',
      children: [
        { id: 'r-manage', label: 'Manage Remotes…', onClick: () => void commands.executeCommand('git.manageRemotes') },
        { id: 'r-add', label: 'Add Remote…', onClick: () => useGitStore.getState().addRemote() },
        { id: 'r-remove', label: 'Remove Remote…', onClick: () => useGitStore.getState().removeRemote() },
        { type: 'separator', id: 'r-sep-ssh' },
        { id: 'r-ssh', label: 'Manage SSH Keys…', onClick: () => void commands.executeCommand('git.manageSshKeys') },
      ],
    },

    // ── Stash ─────────────────────────────────────────────────────────────────
    {
      id: 'stash-submenu',
      label: 'Stash',
      children: [
        { id: 'st-stash', label: 'Stash', onClick: () => useGitStore.getState().stash(), disabled: !(s.stagedFiles.length > 0 || s.unstagedFiles.length > 0) },
        { id: 'st-stash-untrack', label: 'Stash (Include Untracked)', onClick: () => useGitStore.getState().stash({ includeUntracked: true }), disabled: !(s.stagedFiles.length > 0 || s.unstagedFiles.length > 0) },
        { id: 'st-stash-staged', label: 'Stash Staged', onClick: () => useGitStore.getState().stash({ staged: true }), disabled: s.stagedFiles.length === 0 },
        { type: 'separator', id: 'st-sep1' },
        { id: 'st-apply-latest', label: 'Apply Latest Stash', onClick: () => useGitStore.getState().applyStash(true), disabled: s.stashes.length === 0 },
        { id: 'st-apply', label: 'Apply Stash…', onClick: () => useGitStore.getState().applyStash(), disabled: s.stashes.length === 0 },
        { id: 'st-pop-latest', label: 'Pop Latest Stash', onClick: () => useGitStore.getState().popStash(true), disabled: s.stashes.length === 0 },
        { id: 'st-pop', label: 'Pop Stash…', onClick: () => useGitStore.getState().popStash(), disabled: s.stashes.length === 0 },
        { type: 'separator', id: 'st-sep2' },
        { id: 'st-drop', label: 'Drop Stash…', onClick: () => useGitStore.getState().dropStash(), disabled: s.stashes.length === 0 },
        { id: 'st-drop-all', label: 'Drop All Stashes…', onClick: () => useGitStore.getState().dropAllStashes(), disabled: s.stashes.length === 0 },
        { type: 'separator', id: 'st-sep3' },
        { id: 'st-view', label: 'View Stash…', onClick: () => useGitStore.getState().viewStash(), disabled: s.stashes.length === 0 },
      ],
    },

    // ── Tags ──────────────────────────────────────────────────────────────────
    {
      id: 'tags-submenu',
      label: 'Tags',
      children: [
        { id: 't-create', label: 'Create Tag…', onClick: () => useGitStore.getState().createTag(), disabled: s.recentCommits.length === 0 },
        { id: 't-delete', label: 'Delete Tag…', onClick: () => useGitStore.getState().deleteTag(), disabled: s.tags.length === 0 },
        { type: 'separator', id: 't-sep1' },
        { id: 't-push', label: 'Push Tags', onClick: () => useGitStore.getState().pushTags(), disabled: !s.hasUpstream },
      ],
    },

    { id: 'sep-last', type: 'separator' },

    {
      id: 'git-open-all-changes',
      label: 'Open All Changes',
      icon: 'diff',
      onClick: () => void commands.executeCommand('git.openAllChanges'),
    },
    {
      id: 'git-change-identity',
      label: 'Change Git Identity…',
      icon: 'account',
      onClick: () => void commands.executeCommand('git.changeIdentity'),
    },
    {
      id: 'git-worktrees',
      label: 'Worktrees & Submodules…',
      icon: 'folder-library',
      onClick: () => void commands.executeCommand('git.manageWorktrees'),
    },
    {
      id: 'git-reflog',
      label: 'Reflog (Undo History)…',
      icon: 'history',
      onClick: () => void commands.executeCommand('git.openReflog'),
    },

    {
      id: 'git-trust-repo',
      label: 'Trust Repository',
      icon: 'shield',
      onClick: () => void useGitStore.getState().trustCurrentRepo(),
    },

    // ── Output ────────────────────────────────────────────────────────────────
    {
      id: 'git-output',
      label: 'Show Git Output',
      icon: 'output',
      onClick: () => {
        commands.executeCommand('termis.open.output');
        useOutputStore.getState().setActiveChannel('Git');
        useSidebarStore.getState().setState('collapsed');
      },
    },
  ];
}