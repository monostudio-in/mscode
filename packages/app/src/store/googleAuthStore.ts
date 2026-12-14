// src/store/googleAuthStore.ts
// Isolated Google authentication store (kept behind a feature flag for future sync / marketplace review login).
// NEVER writes into githubAuthStore or Git credential stores.

import { create } from 'zustand';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Browser } from '@capacitor/browser';
import { isSupabaseConfigured, supabase } from '@/core/server/supabaseClient';
import { useNotificationStore } from '@/store/notificationStore';
import { t } from '@/core/l10n';

/**
 * Feature flag controlling visibility of Google sign-in inside the Activity Bar Account menu.
 * Kept false so Activity Bar strictly manages GitHub / Git credentials; Google auth provider code
 * stays ready for future cloud sync or marketplace review sign-in flows.
 */
export const ENABLE_GOOGLE_ACCOUNT_MENU = false;

export interface GoogleUser {
  id: string;
  name: string;
  email: string;
  avatar_url: string;
  provider: 'google';
}

const PENDING_OAUTH_STORAGE_KEY = 'mscode.pendingOAuthProvider';
const PENDING_OAUTH_TTL_MS = 10 * 60_000;
let memoryPendingOAuth: { provider: 'github' | 'google'; ts: number } | null = null;

export function setPendingOAuthProvider(provider: 'github' | 'google' | null): void {
  if (!provider) {
    memoryPendingOAuth = null;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(PENDING_OAUTH_STORAGE_KEY);
      }
    } catch {
      // Ignore storage failures
    }
    return;
  }
  const entry = { provider, ts: Date.now() };
  memoryPendingOAuth = entry;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PENDING_OAUTH_STORAGE_KEY, JSON.stringify(entry));
    }
  } catch {
    // Ignore storage failures
  }
}

export function getPendingOAuthProvider(): 'github' | 'google' | null {
  const now = Date.now();
  if (memoryPendingOAuth && now - memoryPendingOAuth.ts <= PENDING_OAUTH_TTL_MS) {
    return memoryPendingOAuth.provider;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(PENDING_OAUTH_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          (parsed?.provider === 'github' || parsed?.provider === 'google') &&
          typeof parsed?.ts === 'number' &&
          now - parsed.ts <= PENDING_OAUTH_TTL_MS
        ) {
          return parsed.provider;
        }
        localStorage.removeItem(PENDING_OAUTH_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage failures
  }
  return null;
}

function isLikelyGitHubToken(token: string | null | undefined): boolean {
  if (!token || typeof token !== 'string') return false;
  return /^(gh[opusr]_|github_pat_)/i.test(token.trim());
}

export function resolveSupabaseProvider(rawUser: any): string {
  if (!rawUser) return '';
  if (typeof rawUser.provider === 'string' && rawUser.provider.trim()) {
    return rawUser.provider.trim().toLowerCase();
  }
  const appProvider = rawUser.app_metadata?.provider;
  if (typeof appProvider === 'string' && appProvider.trim()) {
    return appProvider.trim().toLowerCase();
  }
  const metaProvider = rawUser.user_metadata?.provider;
  if (typeof metaProvider === 'string' && metaProvider.trim()) {
    return metaProvider.trim().toLowerCase();
  }
  if (Array.isArray(rawUser.identities) && rawUser.identities.length > 0) {
    const first = rawUser.identities[0]?.provider;
    if (typeof first === 'string' && first.trim()) {
      return first.trim().toLowerCase();
    }
  }
  return '';
}

export function userHasLinkedProvider(rawUser: any, target: 'github' | 'google'): boolean {
  if (!rawUser) return false;
  if (typeof rawUser.provider === 'string' && rawUser.provider.trim().toLowerCase() === target) {
    return true;
  }
  if (typeof rawUser.app_metadata?.provider === 'string' && rawUser.app_metadata.provider.trim().toLowerCase() === target) {
    return true;
  }
  if (Array.isArray(rawUser.app_metadata?.providers)) {
    if (rawUser.app_metadata.providers.some((p: any) => String(p || '').trim().toLowerCase() === target)) {
      return true;
    }
  }
  if (typeof rawUser.user_metadata?.provider === 'string' && rawUser.user_metadata.provider.trim().toLowerCase() === target) {
    return true;
  }
  if (Array.isArray(rawUser.identities)) {
    if (rawUser.identities.some((id: any) => String(id?.provider || '').trim().toLowerCase() === target)) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves the provider used for the active OAuth session.
 * Handles Supabase automatic identity linking where `app_metadata.provider` keeps the original
 * signup provider (e.g. `google`) even when the user later signs in with a linked `github` account.
 */
export function resolveActiveOAuthProvider(
  rawUser: any,
  opts?: { requestedProvider?: 'github' | 'google' | null; providerToken?: string | null },
): string {
  if (!rawUser) return '';

  // Already normalized local user object (e.g. GitHubUser / GoogleUser)
  if (typeof rawUser.provider === 'string' && rawUser.provider.trim()) {
    return rawUser.provider.trim().toLowerCase();
  }

  const hasGithub = userHasLinkedProvider(rawUser, 'github');
  const hasGoogle = userHasLinkedProvider(rawUser, 'google');
  const requested = opts?.requestedProvider ?? getPendingOAuthProvider();

  if (requested === 'github' && (hasGithub || isLikelyGitHubToken(opts?.providerToken) || !hasGoogle)) {
    return 'github';
  }
  if (requested === 'google' && (hasGoogle || !hasGithub)) {
    return 'google';
  }

  // If multiple identities exist (e.g. linked Google + GitHub), pick the most recently signed-in identity
  if (Array.isArray(rawUser.identities) && rawUser.identities.length > 1) {
    let bestProvider = '';
    let bestTime = -1;
    let tie = false;
    for (const id of rawUser.identities) {
      const p = typeof id?.provider === 'string' ? id.provider.trim().toLowerCase() : '';
      if (!p) continue;
      const rawTs = id.last_sign_in_at || id.updated_at || id.created_at || '';
      const ts = rawTs ? Date.parse(rawTs) : NaN;
      if (Number.isFinite(ts)) {
        if (ts > bestTime) {
          bestTime = ts;
          bestProvider = p;
          tie = false;
        } else if (ts === bestTime) {
          tie = true;
        }
      }
    }
    if (bestProvider && !tie) {
      return bestProvider;
    }
  }

  if (isLikelyGitHubToken(opts?.providerToken)) {
    return 'github';
  }

  const iss = typeof rawUser.user_metadata?.iss === 'string' ? rawUser.user_metadata.iss.toLowerCase() : '';
  if (iss.includes('github')) return 'github';
  if (iss.includes('accounts.google.com')) return 'google';

  return resolveSupabaseProvider(rawUser);
}

export function mapSupabaseUserToGoogleUser(sbUser: any): GoogleUser {
  const googleIdentity = Array.isArray(sbUser?.identities)
    ? sbUser.identities.find((id: any) => String(id?.provider || '').trim().toLowerCase() === 'google')
    : undefined;
  const meta = { ...(sbUser?.user_metadata || {}), ...(googleIdentity?.identity_data || {}) };
  const email = sbUser?.email || meta.email || '';
  const name =
    meta.full_name ||
    meta.name ||
    (email ? email.split('@')[0] : '') ||
    'Google User';
  const avatar_url = meta.avatar_url || meta.picture || sbUser?.avatar_url || '';
  return {
    id: String(sbUser?.id || email || name),
    name,
    email,
    avatar_url,
    provider: 'google',
  };
}

interface GoogleAuthState {
  user: GoogleUser | null;
  isAuthenticated: boolean;
  isAuthenticating: boolean;

  initAuth: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  setSession: (user: any) => Promise<void>;
  logout: () => Promise<void>;
}

const GOOGLE_AUTH_FILE = 'storage/user/google_auth.json';

export const useGoogleAuthStore = create<GoogleAuthState>((set) => ({
  user: null,
  isAuthenticated: false,
  isAuthenticating: false,

  initAuth: async () => {
    try {
      let activeUser: GoogleUser | null = null;
      if (isSupabaseConfigured) {
        const { data: { session } } = await supabase.auth.getSession();
        if (
          session?.user &&
          resolveActiveOAuthProvider(session.user, { providerToken: session.provider_token }) === 'google'
        ) {
          activeUser = mapSupabaseUserToGoogleUser(session.user);
        }
      }

      if (!activeUser) {
        try {
          const contents = await Filesystem.readFile({
            path: GOOGLE_AUTH_FILE,
            directory: Directory.Data,
            encoding: Encoding.UTF8,
          });
          const parsed = JSON.parse(contents.data as string);
          if (parsed?.user && parsed.user.provider === 'google') {
            activeUser = mapSupabaseUserToGoogleUser(parsed.user);
          }
        } catch {
          // No cached Google session yet
        }
      }

      if (activeUser) {
        set({ user: activeUser, isAuthenticated: true, isAuthenticating: false });
      }
    } catch (error) {
      console.error('[GoogleAuthStore] initAuth failed:', error);
    }
  },

  signInWithGoogle: async () => {
    if (!isSupabaseConfigured) {
      useNotificationStore.getState().addNotification({
        type: 'error',
        title: t('{0} Sign In Unavailable', 'Google'),
        source: t('Auth'),
        message: t('Supabase credentials (VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY) are not configured in this build.'),
      });
      return;
    }

    setPendingOAuthProvider('google');
    set({ isAuthenticating: true });

    const isNative = Capacitor.isNativePlatform();
    const redirectTo = isNative
      ? 'mscode://auth/callback'
      : `${window.location.origin}${window.location.pathname}`;

    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo,
        skipBrowserRedirect: true,
      },
    });

    if (error) {
      setPendingOAuthProvider(null);
      set({ isAuthenticating: false });
      useNotificationStore.getState().addNotification({
        type: 'error',
        title: t('{0} Sign In Failed', 'Google'),
        source: t('Auth'),
        message: error.message,
      });
      return;
    }

    if (!data?.url) {
      setPendingOAuthProvider(null);
      set({ isAuthenticating: false });
      return;
    }

    try {
      if (isNative) {
        await Browser.open({ url: data.url });
      } else {
        window.location.assign(data.url);
      }
    } catch (openErr: any) {
      setPendingOAuthProvider(null);
      set({ isAuthenticating: false });
      useNotificationStore.getState().addNotification({
        type: 'error',
        title: t('{0} Sign In Failed', 'Google'),
        source: t('Auth'),
        message: openErr?.message || t('Unable to open authentication browser.'),
      });
    }
  },

  setSession: async (rawUser) => {
    if (!rawUser) return;
    const provider = resolveActiveOAuthProvider(rawUser);
    if (provider && provider !== 'google') return;

    const normalized = mapSupabaseUserToGoogleUser(rawUser);
    set({
      user: normalized,
      isAuthenticated: true,
      isAuthenticating: false,
    });

    try {
      await Filesystem.writeFile({
        path: GOOGLE_AUTH_FILE,
        data: JSON.stringify({ user: normalized }),
        directory: Directory.Data,
        encoding: Encoding.UTF8,
        recursive: true,
      });
    } catch {
      // Ignore on web filesystem stub
    }
  },

  logout: async () => {
    set({ user: null, isAuthenticated: false, isAuthenticating: false });
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user && resolveActiveOAuthProvider(session.user) === 'google') {
        await supabase.auth.signOut();
      }
    } catch {
      // Ignore sign-out errors
    }
    try {
      await Filesystem.deleteFile({ path: GOOGLE_AUTH_FILE, directory: Directory.Data });
    } catch {
      // Ignore missing cache file
    }
  },
}));
