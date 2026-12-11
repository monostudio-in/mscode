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

export function mapSupabaseUserToGoogleUser(sbUser: any): GoogleUser {
  const meta = sbUser?.user_metadata || {};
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
        if (session?.user && resolveSupabaseProvider(session.user) === 'google') {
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
    const provider = resolveSupabaseProvider(rawUser);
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
      if (session?.user && resolveSupabaseProvider(session.user) === 'google') {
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
