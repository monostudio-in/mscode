// core/server/gitLinker.ts
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { supabase } from '@/core/server/supabaseClient';
import { mapSupabaseUserToGitHubUser, useGithubAuthStore } from '@/store/githubAuthStore';
import {
  mapSupabaseUserToGoogleUser,
  resolveActiveOAuthProvider,
  setPendingOAuthProvider,
  useGoogleAuthStore,
} from '@/store/googleAuthStore';
import { useNotificationStore } from '@/store/notificationStore';
import { t } from '@/core/l10n';
import { uriHandlerRegistry } from '@/core/extensionAPI/registry/uriHandlerRegistry';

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

function clearAuthenticatingSpinners(): void {
  setPendingOAuthProvider(null);
  useGithubAuthStore.setState({ isAuthenticating: false });
  useGoogleAuthStore.setState({ isAuthenticating: false });
}

async function applyResolvedOAuthSession(rawUser: any, providerToken: string | null): Promise<void> {
  const provider = resolveActiveOAuthProvider(rawUser, { providerToken });
  setPendingOAuthProvider(null);

  if (provider === 'google') {
    await useGoogleAuthStore.getState().setSession(rawUser);
    useGithubAuthStore.setState({ isAuthenticating: false });
    const googleUser = mapSupabaseUserToGoogleUser(rawUser);
    useNotificationStore.getState().addNotification({
      type: 'success',
      title: t('Login Successful'),
      source: t('Auth'),
      message: t('Signed in with Google as {0}.', googleUser.name || googleUser.email),
    });
    return;
  }

  if (provider === 'github') {
    const mappedUser = mapSupabaseUserToGitHubUser(rawUser);
    await useGithubAuthStore.getState().setSession(mappedUser, providerToken);
    useGoogleAuthStore.setState({ isAuthenticating: false });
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

  clearAuthenticatingSpinners();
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
    clearAuthenticatingSpinners();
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
    clearAuthenticatingSpinners();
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
        const providerToken = data.session.provider_token || null;
        await applyResolvedOAuthSession(data.session.user, providerToken);
        return;
      }
      clearAuthenticatingSpinners();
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
        await applyResolvedOAuthSession(sessionUser, providerToken);
        return;
      }
    }

    clearAuthenticatingSpinners();
  } catch (error: any) {
    console.error('[AuthDeepLink] Supabase session setup failed:', error);
    useNotificationStore.getState().addNotification({
      type: 'error',
      title: t('Session Error'),
      source: t('Auth'),
      message: error?.message || t('Failed to complete sign-in.'),
    });
    clearAuthenticatingSpinners();
  }
}

export function parseStoreExtensionDeepLink(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (scheme !== 'mscode') return null;

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split('/').filter(Boolean);
  let candidate = '';

  if (host === 'extension') {
    candidate = parsed.searchParams.get('id') || segments[0] || '';
  } else if (host === 'auth' && segments[0] === 'extension') {
    candidate = parsed.searchParams.get('id') || segments[1] || '';
  } else if (host === 'store' && segments[0] === 'item') {
    candidate = parsed.searchParams.get('id') || '';
  }

  const clean = decodeURIComponent(candidate).trim();
  if (!clean || !/^[a-zA-Z0-9._-]+$/.test(clean)) return null;
  return clean;
}

async function openStoreExtensionFromDeepLink(extId: string): Promise<void> {
  const [{ useExtensionStore }, { useTabStore }] = await Promise.all([
    import('@/features/extensions/store/extensionStore'),
    import('@/store/tabStore'),
  ]);
  const ext = await useExtensionStore.getState().ensureExtensionLoaded(extId);
  const resolvedId = ext?.id || extId;
  useTabStore.getState().addTab({
    id: 'ms-ext-detail',
    type: 'extension' as any,
    title: ext?.name || resolvedId,
    filePath: resolvedId,
    icon: 'extensions',
  });
}

/**
 * Central deep-link router for `mscode://` URIs.
 * - `mscode://auth/callback` → existing Supabase GitHub/Google PKCE/Implicit flow (unchanged)
 * - `mscode://extension/<id>` / `mscode://auth/extension?id=<id>` → open extension detail tab
 * - `mscode://auth/ext/<extensionId>/...` or `mscode://ext/<extensionId>/...` → extension URI handler registry
 */
export async function routeDeepLinkUrl(
  rawUrl: string,
  wakeUp?: (activationEvent: string) => Promise<void> | void,
): Promise<'supabase' | 'extension' | 'store-item' | 'ignored'> {
  if (!rawUrl || typeof rawUrl !== 'string') return 'ignored';

  if (rawUrl.includes('mscode://auth/callback')) {
    await handleAuthCallbackUrl(rawUrl);
    return 'supabase';
  }

  const storeExtId = parseStoreExtensionDeepLink(rawUrl);
  if (storeExtId) {
    await openStoreExtensionFromDeepLink(storeExtId);
    return 'store-item';
  }

  const extResult = uriHandlerRegistry.dispatch(rawUrl, wakeUp);
  if (extResult.handled) {
    return 'extension';
  }

  return 'ignored';
}

function wakeUpExtensionForUri(activationEvent: string): void {
  import('@/features/extensions/store/extensionStore')
    .then(({ useExtensionStore }) => useExtensionStore.getState().wakeUpByEvent(activationEvent))
    .catch(() => {});
}

/**
 * Initializes the single deep-link listener for OAuth callbacks and extension URI handlers.
 * Safe to invoke multiple times — registers once per app lifecycle to avoid duplicate PKCE exchanges.
 */
export const setupAuthDeepLinkListener = () => {
  if (listenerRegistered) return;
  listenerRegistered = true;

  if (!Capacitor.isNativePlatform()) {
    return;
  }

  App.addListener('appUrlOpen', async (event) => {
    if (event?.url) {
      await routeDeepLinkUrl(event.url, wakeUpExtensionForUri);
    }
  });

  // Handle cold-start deep links if the app was killed while OAuth was in Chrome Custom Tab
  App.getLaunchUrl()
    .then((launch) => {
      if (launch?.url) {
        void routeDeepLinkUrl(launch.url, wakeUpExtensionForUri);
      }
    })
    .catch(() => {});

  // If user cancels the Custom Tab manually without completing login, clear spinners
  // and notify any extensions waiting on external auth.
  Browser.addListener('browserFinished', () => {
    uriHandlerRegistry.emitBrowserFinished();
    setTimeout(() => {
      const ghState = useGithubAuthStore.getState();
      if (ghState.isAuthenticating && !ghState.isAuthenticated) {
        useGithubAuthStore.setState({ isAuthenticating: false });
        setPendingOAuthProvider(null);
      }
      const gState = useGoogleAuthStore.getState();
      if (gState.isAuthenticating && !gState.isAuthenticated) {
        useGoogleAuthStore.setState({ isAuthenticating: false });
        setPendingOAuthProvider(null);
      }
    }, 1500);
  }).catch(() => {});
};
