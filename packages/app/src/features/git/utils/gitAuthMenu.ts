// src/features/git/utils/gitAuthMenu.ts

import { useNotificationStore } from '@/store/notificationStore';
import { usePaletteStore }      from '@/store/paletteStore';
import { commands }             from '@/core/extensionAPI/registry/commandRegistry'; 
import { useGithubAuthStore }   from '@/store/githubAuthStore';
import { gitAccess }            from '../gitAccess';
import { t }                    from '@/core/l10n';

/**
 * Displays the interactive GitHub authentication palette interface.
 * Evaluates active global session and permission structures to dynamically prompt 
 * the user with appropriate action workflows (PAT, OAuth, or Troubleshooting).
 * * @param {string} title Fallback warning notification header title.
 * @param {string} message Fallback warning notification description body.
 */
export const showGitAuthMenu = async (title: string, message: string) => {
  const isGloballyAuth = gitAccess.isGloballyAuthenticated();
  const hasGitAccess = gitAccess.isGranted();
  
  // Direct store validation checking for a valid runtime access token instance
  const hasRealToken = !!useGithubAuthStore.getState().token; 
  
  const notif = useNotificationStore.getState();

  // CASE 1: Globally authenticated but explicit application access permission is missing
  if (isGloballyAuth && !hasGitAccess) {
    const token = await gitAccess.requestToken();
    if (token) {
      notif.addNotification({ type: 'success', title: t('Access Granted'), source: t('Git Auth'), message: t('Access granted! You can now retry your previous action.') });
    } else if (!useGithubAuthStore.getState().token) {
      // Permission flow resolved successfully but browser configuration context failed to pass a token
      notif.addNotification({ type: 'error', title: t('Token Missing'), source: t('Git Auth'), message: t('Access granted, but GitHub did not provide a token. Please use PAT.') });
    }
    return;
  }

  // CASE 2: Globally authenticated and verified access permission, yet actual token remains empty
  if (isGloballyAuth && hasGitAccess && !hasRealToken) {
    notif.addNotification({
      type: 'error',
      title: t('GitHub Token Missing'),
      source: t('Git Auth'),
      message: t('Your browser login did not provide a valid access token. Please select "Connect GitHub using PAT".')
    });
  } else if (isGloballyAuth && hasGitAccess && hasRealToken) {
    notif.addNotification({
      type: 'warning',
      title: t('GitHub Access Rejected'),
      source: t('Git Auth'),
      message: t('Your saved GitHub token was rejected or lacks access to this repository. Re-authenticate or use a PAT with "repo" scope.')
    });
  } else if (!isGloballyAuth) {
    notif.addNotification({ type: 'warning', title: title, source: t('Git Auth'), message: message });
  }

  const options: any[] = [
    {
      id: 'auth-github-pat',
      label: t('Connect GitHub using PAT (Recommended)'),
      description: t('Use a Personal Access Token (Fixes missing token issues)'),
      leftIcon: 'key',
      onSelect: () => {
        commands.executeCommand('github.signIn');
      }
    },
    {
      id: 'auth-github-oauth',
      label: isGloballyAuth ? t('Re-authenticate with Browser') : t('Sign In with GitHub (Browser)'),
      description: t('May not provide tokens on some Android devices'),
      leftIcon: 'github',
      onSelect: () => {
        useGithubAuthStore.getState().signInWithGitHub();
      }
    },
    {
      id: 'auth-github-help',
      label: t('How to create a PAT?'),
      description: t('Open GitHub settings in browser'),
      leftIcon: 'question',
      onSelect: () => {
        window.open('https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens', '_blank');
      }
    }
  ];

  setTimeout(() => {
    usePaletteStore.getState().openQuickPick(
      isGloballyAuth && !hasRealToken ? t('Token Missing! Please use PAT...') : t('Authentication required for GitHub...'),
      options,
      (selected) => {
        if (selected.onSelect) selected.onSelect();
      }
    );
  }, 50);
};
