// src/features/git/utils/gitErrorHandler.ts

import { showGitAuthMenu } from './gitAuthMenu';
import { useNotificationStore } from '@/store/notificationStore';
import { promptGitUserIdentity } from '../components/gitIdentityPromptStore';
import { GitBackend } from '../core/GitBackend';
import { getCwd } from '../store/_helpers';
import { useGithubAuthStore } from '@/store/githubAuthStore';
import { isGitAbortedError } from '../core/modules/gitRunner';
import { classifyGitError } from '../core/exec/errors';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { t } from '@/core/l10n';

export const handleGitAuthErrors = (error: any, fallbackTitle: string = t('Git Error')) => {
  if (isGitAbortedError(error)) {
    return true;
  }
  const errorMsg = error?.message || error?.toString() || '';

  // ── 1. Author Identity Missing (Local Commit Error — no GitHub login needed) ──
  if (
    errorMsg.includes('user.name') ||
    errorMsg.includes('user.email') ||
    errorMsg.includes('Author identity unknown') ||
    errorMsg.includes('tell me who you are')
  ) {
    const cwd = getCwd();
    if (cwd) {
      const ghUser = useGithubAuthStore.getState().user;
      void promptGitUserIdentity({
        initialName: ghUser?.name || ghUser?.login || '',
        initialEmail: ghUser?.email || (ghUser?.login ? `${ghUser.login}@users.noreply.github.com` : ''),
        cwd,
      }).then(async (res) => {
        if (!res) return;
        await GitBackend.setConfig(cwd, 'user.name', res.name, res.scope);
        await GitBackend.setConfig(cwd, 'user.email', res.email, res.scope);
        useNotificationStore.getState().addNotification({
          type: 'info',
          title: t('Git Author Saved'),
          source: t('Git'),
          message: t('Author identity saved. Tap Commit to retry.'),
        });
      });
    } else {
      useNotificationStore.getState().addNotification({
        type: 'warning',
        title: t('Commit Failed'),
        source: t('Git'),
        message: t('Git user.name and user.email must be configured before committing.'),
      });
    }
    return true;
  }

  // ── 2. Authentication Failed (Remote Push/Pull/Fetch Error) ──
  if (
    errorMsg.includes('Authentication failed') ||
    errorMsg.includes('could not read Username') ||
    errorMsg.includes('Invalid credentials') ||
    errorMsg.includes('401') ||
    errorMsg.includes('403')
  ) {
    showGitAuthMenu(
      t('Authentication Required'),
      t('GitHub Authentication failed. Please sign in or provide a valid PAT.'),
    );
    return true;
  }

  const code = error?.code ?? classifyGitError(errorMsg);

  // ── 3. Index Lock (One-tap stale lock removal) ────────────────────────────
  if (code === 'IndexLock') {
    const notif = useNotificationStore.getState();
    let nid = '';
    nid = notif.addNotification({
      type: 'warning',
      title: t('Repository Locked'),
      source: t('Git'),
      message: t('Another Git process may have crashed leaving `.git/index.lock`. Remove it if no Git command is running.'),
      actions: [
        {
          label: t('Remove Lock'),
          variant: 'type1',
          onClick: () => {
            notif.removeNotification(nid);
            void commands.executeCommand('git.removeLock');
          },
        },
        { label: t('Cancel'), variant: 'type2', onClick: () => notif.removeNotification(nid) },
      ],
    });
    return true;
  }

  // ── 4. Dubious Ownership (One-tap Trust Repository) ───────────────────────
  if (code === 'DubiousOwnership') {
    const notif = useNotificationStore.getState();
    let nid = '';
    nid = notif.addNotification({
      type: 'warning',
      title: t('Git Ownership Warning'),
      source: t('Git'),
      message: t('Git detected dubious ownership for this repository on shared storage. Trust this folder globally?'),
      actions: [
        {
          label: t('Trust Repository'),
          variant: 'type1',
          onClick: () => {
            notif.removeNotification(nid);
            void commands.executeCommand('git.trustRepository');
          },
        },
        { label: t('Cancel'), variant: 'type2', onClick: () => notif.removeNotification(nid) },
      ],
    });
    return true;
  }

  // ── 5. Normal Errors (Fallbacks) ──────────────────────────────────────────
  useNotificationStore.getState().addNotification({
    type: 'error',
    title: fallbackTitle,
    source: t('Git'),
    message: errorMsg,
  });

  return false;
};