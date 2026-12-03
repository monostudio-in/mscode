// src/features/git/utils/gitErrorHandler.ts

import { showGitAuthMenu } from './gitAuthMenu';
import { useNotificationStore } from '@/store/notificationStore';
import { promptGitUserIdentity } from '../components/GitIdentityModal';
import { GitBackend } from '../core/GitBackend';
import { getCwd } from '../store/_helpers';
import { useGithubAuthStore } from '@/store/githubAuthStore';
import { isGitAbortedError } from '../core/modules/gitRunner';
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

  // ── 3. Normal Errors (Fallbacks) ──
  useNotificationStore.getState().addNotification({
    type: 'error',
    title: fallbackTitle,
    source: t('Git'),
    message: errorMsg,
  });

  return false;
};