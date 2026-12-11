// core/server/gitLinker.ts
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { supabase } from '@/core/server/supabaseClient';
import { mapSupabaseUserToGitHubUser, useGithubAuthStore } from '@/store/githubAuthStore';
import { useNotificationStore } from '@/store/notificationStore';
import { t } from '@/core/l10n';

let listenerRegistered = false;
const handledCallbackUrls = new Set<string>();

async function safeCloseBrowser(): Promise<void> {
  try {
    // On Android, Chrome Custom Tabs do not support Browser.close() and throw
    // "Not implemented on Android." Swallowing this prevents aborting OAuth code exchange!
    await Browser.close();
  } catch {
    // Expected on Android & web; Custom Tab automatically returns to MainActivity via deep link.
  }
}

export async function handleAuthCallbackUrl(rawUrl: string): Promise<void> {
  if (!rawUrl || !rawUrl.includes('mscode://auth/callback')) return;
  if (handledCallbackUrls.has(rawUrl)) return;
  handledCallbackUrls.add(rawUrl);

  await safeCloseBrowser();

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    useGithubAuthStore.setState({ isAuthenticating: false });
    return;
  }

  const hashFragment = parsedUrl.hash.startsWith('#') ? parsedUrl.hash.slice(1) : '';
  const hashParams = new URLSearchParams(hashFragment);

  const errorDesc =
    parsedUrl.searchParams.get('error_description') ||
    hashParams.get('error_description') ||
    parsedUrl.searchParams.get('error') ||
    hashParams.get('error');

  if (errorDesc) {
    useNotificationStore.getState().addNotification({
      type: 'error',
      title: t('Sign In Error'),
      source: t('Auth'),
      message: decodeURIComponent(errorDesc).replace(/\+/g, ' '),
    });
    useGithubAuthStore.setState({ isAuthenticating: false });
    return;
  }

  try {
    // [Flow A] PKCE Flow (Supabase v2 default): ?code=...
    const code = parsedUrl.searchParams.get('code');
    if (code) {
      const { data, error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) {
        throw error;
      }
      if (data?.session?.user) {
        const mappedUser = mapSupabaseUserToGitHubUser(data.session.user);
        const providerToken = data.session.provider_token || null;
        await useGithubAuthStore.getState().setSession(mappedUser, providerToken);
        useNotificationStore.getState().addNotification({
          type: 'success',
          title: t('Login Successful'),
          source: t('Auth'),
          message: providerToken
            ? t('Signed in as {0} with repository access.', mappedUser.login)
            : t('Signed in as {0}.', mappedUser.name || mappedUser.login),
        });
        return;
      }
      useGithubAuthStore.setState({ isAuthenticating: false });
      return;
    }

    // [Flow B] Implicit Flow: #access_token=...&refresh_token=...
    const accessToken = hashParams.get('access_token');
    const refreshToken = hashParams.get('refresh_token');
    if (accessToken && refreshToken) {
      const { data, error } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
      if (error) {
        throw error;
      }
      const sessionUser = data?.session?.user || (await supabase.auth.getUser()).data?.user;
      const providerToken = hashParams.get('provider_token') || data?.session?.provider_token || null;
      if (sessionUser) {
        const mappedUser = mapSupabaseUserToGitHubUser(sessionUser);
        await useGithubAuthStore.getState().setSession(mappedUser, providerToken);
        useNotificationStore.getState().addNotification({
          type: 'success',
          title: t('Login Successful'),
          source: t('Auth'),
          message: providerToken
            ? t('Signed in as {0} with repository access.', mappedUser.login)
            : t('Signed in as {0}.', mappedUser.name || mappedUser.login),
        });
        return;
      }
    }

    useGithubAuthStore.setState({ isAuthenticating: false });
  } catch (error: any) {
    console.error('[AuthDeepLink] Supabase session setup failed:', error);
    useNotificationStore.getState().addNotification({
      type: 'error',
      title: t('Session Error'),
      source: t('Auth'),
      message: error?.message || t('Failed to complete sign-in.'),
    });
    useGithubAuthStore.setState({ isAuthenticating: false });
  }
}

/**
 * Initializes the single deep-link listener for OAuth callbacks (`mscode://auth/callback`).
 * Safe to invoke multiple times — registers once per app lifecycle to avoid duplicate PKCE exchanges.
 */
export const setupAuthDeepLinkListener = () => {
  if (listenerRegistered) return;
  listenerRegistered = true;

  if (!Capacitor.isNativePlatform()) {
    return;
  }

  App.addListener('appUrlOpen', async (event) => {
    if (event?.url && event.url.includes('mscode://auth/callback')) {
      await handleAuthCallbackUrl(event.url);
    }
  });

  // Handle cold-start deep links if the app was killed while OAuth was in Chrome Custom Tab
  App.getLaunchUrl()
    .then((launch) => {
      if (launch?.url && launch.url.includes('mscode://auth/callback')) {
        void handleAuthCallbackUrl(launch.url);
      }
    })
    .catch(() => {});

  // If user cancels the Custom Tab manually without completing login, clear the spinner
  Browser.addListener('browserFinished', () => {
    setTimeout(() => {
      const state = useGithubAuthStore.getState();
      if (state.isAuthenticating && !state.isAuthenticated) {
        useGithubAuthStore.setState({ isAuthenticating: false });
      }
    }, 1500);
  }).catch(() => {});
};
