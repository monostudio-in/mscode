// src/features/git/core/virtual/recovery.ts
// Broken-link recovery, shared-storage permission offer, and divergent-branch pull prompt.

import { useNotificationStore } from '@/store/notificationStore';
import { getSafeCwd } from '../exec/env';
import { askVirtualGitConsent } from './consent';
import { enableVirtualGit } from './enable';
import { readValidVirtualGitDir } from './pointer';
import { getMscodePointerPath, isSharedStorage } from './state';

export type GitRunFn = (
  command: string,
  cwd: string,
  hideLog?: boolean,
  allowVirtualRetry?: boolean,
) => Promise<string>;

export async function handleBrokenRepoRecovery(
  cwd: string,
  failedCommand: string,
  hideLog: boolean,
  runFn: GitRunFn,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const notif = useNotificationStore.getState();

    const warningId = notif.addNotification({
      type: 'confirmation',
      title: 'Repository Error',
      source: 'Git',
      message: 'The repository link is broken or corrupted.',
      actions: [
        {
          label: 'Force Re-Initialize',
          variant: 'type1',
          onClick: async () => {
            notif.removeNotification(warningId);
            const loadingId = notif.addNotification({
              type: 'loading',
              title: 'Repairing...',
              source: 'Git',
              message: 'Re-initializing repository link...',
            });
            try {
              await enableVirtualGit(cwd);
              const result = await runFn(failedCommand, cwd, hideLog);
              notif.removeNotification(loadingId);
              notif.addNotification({
                type: 'success',
                title: 'Repaired',
                source: 'Git',
                message: 'Repository linked successfully!',
              });
              resolve(result);
            } catch (e: any) {
              notif.removeNotification(loadingId);
              notif.addNotification({
                type: 'error',
                title: 'Repair Failed',
                source: 'Git',
                message: e.message,
              });
              reject(e);
            }
          },
        },
        {
          label: 'Cancel',
          variant: 'type2',
          onClick: () => {
            notif.removeNotification(warningId);
            reject(new Error('fatal: not a git repository'));
          },
        },
      ],
    });
  });
}

export async function handlePermissionWithVirtualOffer(
  cwd: string,
  failedCommand: string,
  hideLog: boolean,
  errMessage: string,
  runFn: GitRunFn,
): Promise<string> {
  if (!isSharedStorage(cwd)) {
    throw new Error(errMessage);
  }

  const isCloneCmd = /^\s*(?:-c\s+(?:"[^"]*"|'[^']*'|\S+)\s+)*clone\b/.test(failedCommand);
  if (isCloneCmd) {
    // Never turn the clone destination's parent directory into a virtual git repo.
    throw new Error(errMessage);
  }

  const isInitCmd = /^\s*(?:-c\s+(?:"[^"]*"|'[^']*'|\S+)\s+)*init\b/.test(failedCommand);

  const safeCwd = getSafeCwd(cwd);
  const existingVirtual = await readValidVirtualGitDir(getMscodePointerPath(safeCwd));
  if (existingVirtual && existingVirtual.targetPath && existingVirtual.targetExists) {
    throw new Error(errMessage);
  }

  const ok = await askVirtualGitConsent(
    cwd,
    'Permission denied writing Git data on shared storage. Use a virtual git directory in app storage?',
  );
  if (!ok) {
    throw new Error(errMessage + '\n(Virtual Git declined by user)');
  }

  if (isInitCmd) {
    const branchMatch =
      failedCommand.match(/(?:^|\s)(?:-b|--initial-branch(?:=|\s+))(?:'([^']*)'|"([^"]*)"|(\S+))/);
    const initBranch = branchMatch?.[1] || branchMatch?.[2] || branchMatch?.[3] || 'main';
    await enableVirtualGit(cwd, { initBranch });
    return '';
  }

  await enableVirtualGit(cwd);
  return runFn(failedCommand, cwd, hideLog, false);
}

export async function handleDivergentBranches(
  cwd: string,
  failedCommand: string,
  hideLog: boolean,
  runFn: GitRunFn,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const notif = useNotificationStore.getState();

    const warningId = notif.addNotification({
      type: 'confirmation',
      title: 'Divergent Branches',
      source: 'Git',
      message: 'Your local and remote branches have diverged. How would you like to reconcile them?',
      actions: [
        {
          label: 'Merge (Default)',
          variant: 'type1',
          onClick: async () => {
            notif.removeNotification(warningId);
            const loadingId = notif.addNotification({
              type: 'loading',
              title: 'Merging...',
              source: 'Git',
              message: 'Configuring and pulling changes...',
            });
            try {
              await runFn('config pull.rebase false', cwd, true);
              let cmd = failedCommand;
              if (!cmd.includes('--no-edit')) cmd += ' --no-edit';
              const result = await runFn(cmd, cwd, hideLog);
              notif.removeNotification(loadingId);
              notif.addNotification({
                type: 'success',
                title: 'Pull Successful',
                source: 'Git',
                message: 'Branches merged successfully!',
              });
              resolve(result);
            } catch (e: any) {
              notif.removeNotification(loadingId);
              reject(e);
            }
          },
        },
        {
          label: 'Rebase',
          variant: 'type2',
          onClick: async () => {
            notif.removeNotification(warningId);
            const loadingId = notif.addNotification({
              type: 'loading',
              title: 'Rebasing...',
              source: 'Git',
              message: 'Configuring and rebasing changes...',
            });
            try {
              await runFn('config pull.rebase true', cwd, true);
              const result = await runFn(failedCommand, cwd, hideLog);
              notif.removeNotification(loadingId);
              notif.addNotification({
                type: 'success',
                title: 'Pull Successful',
                source: 'Git',
                message: 'Branches rebased successfully!',
              });
              resolve(result);
            } catch (e: any) {
              notif.removeNotification(loadingId);
              reject(e);
            }
          },
        },
        {
          label: 'Cancel',
          variant: 'type2',
          onClick: () => {
            notif.removeNotification(warningId);
            reject(new Error('Pull cancelled. Divergent branches need reconciliation.'));
          },
        },
      ],
    });
  });
}
