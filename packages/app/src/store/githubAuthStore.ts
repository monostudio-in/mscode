// src/store/githubAuthStore.ts
import { create } from 'zustand';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Browser } from '@capacitor/browser';
import { useNotificationStore } from '@/store/notificationStore';
import { taskManager } from '@/core/extensionAPI/tasks/taskManager';
import { isSupabaseConfigured, supabase } from '@/core/server/supabaseClient';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import {
  resolveActiveOAuthProvider,
  resolveSupabaseProvider,
  setPendingOAuthProvider,
  useGoogleAuthStore,
  userHasLinkedProvider,
} from '@/store/googleAuthStore';
import { t } from '@/core/l10n';

export interface GitHubUser {
  login:      string;
  name:       string;
  email:      string;
  avatar_url: string;
  provider?:  string;
}

// Extension Security Schema
export interface ExtensionAccess {
  id: string;
  name: string;
  granted: boolean;
}

export function mapSupabaseUserToGitHubUser(sbUser: any): GitHubUser {
  if (!sbUser) {
    return { login: 'user', name: 'Mono Studio User', email: '', avatar_url: '' };
  }
  // Already normalized GitHubUser shape
  if (typeof sbUser.login === 'string' && sbUser.login.trim() && !sbUser.user_metadata && !sbUser.identities) {
    return {
      login: sbUser.login,
      name: sbUser.name || sbUser.login,
      email: sbUser.email || '',
      avatar_url: sbUser.avatar_url || '',
      provider: 'github',
    };
  }
  const githubIdentity = Array.isArray(sbUser.identities)
    ? sbUser.identities.find((id: any) => String(id?.provider || '').trim().toLowerCase() === 'github')
    : undefined;
  const meta = { ...(sbUser.user_metadata || {}), ...(githubIdentity?.identity_data || {}) };
  const email = meta.email || sbUser.email || '';
  const login =
    meta.user_name ||
    meta.preferred_username ||
    (email ? email.split('@')[0] : '') ||
    'monostudio-user';
  const name = meta.full_name || meta.name || meta.user_name || login;
  const avatar_url = meta.avatar_url || meta.picture || '';
  return { login, name, email, avatar_url, provider: 'github' };
}

interface GithubAuthState {
  token:            string | null;
  user:             GitHubUser | null;
  isAuthenticated:  boolean;
  isAuthenticating: boolean;

  trustedExtensions: Record<string, ExtensionAccess>; // Gatekeeper Registry

  initAuth:         () => Promise<void>;
  signInWithGitHub: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  loginWithPAT:     (token: string, email: string) => Promise<boolean>;
  logout:           () => Promise<void>;

  requestToken:          (extId: string, extName: string) => Promise<string | null>; // API
  toggleExtensionAccess: (extId: string) => Promise<void>; // API
  setSession: (user: any, token: string | null) => Promise<void>;
}

const AUTH_FILE = 'storage/user/github_auth.json';
let authListenerInitialized = false;
const pendingTokenWaiters = new Map<string, Array<(token: string | null) => void>>();

function resolvePendingTokenWaiters(extId: string, token: string | null): void {
  const waiters = pendingTokenWaiters.get(extId);
  if (!waiters) return;
  pendingTokenWaiters.delete(extId);
  for (const fn of waiters) {
    fn(token);
  }
}

async function applyGitConfig(name: string, email: string): Promise<void> {
  if (!name || !email) return;
  const q = (v: string) => `'${String(v).replace(/'/g, `'\\''`)}'`;
  const run = (cmd: string) => new Promise<void>(res => {
    taskManager.execute(cmd, '/', () => {}).result.then(() => res()).catch(() => res());
  });
  await run(`git config --global user.name ${q(name)}`);
  await run(`git config --global user.email ${q(email)}`);
}

async function startOAuthProvider(provider: 'github' | 'google'): Promise<void> {
  const providerLabel = provider === 'github' ? 'GitHub' : 'Google';

  if (!isSupabaseConfigured) {
    useNotificationStore.getState().addNotification({
      type: 'error',
      title: t('{0} Sign In Unavailable', providerLabel),
      source: t('Auth'),
      message: t('Supabase credentials (VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY) are not configured in this build.'),
    });
    return;
  }

  try {
    await supabase.auth.signOut({ scope: 'local' });
  } catch {
    // Ignore local sign-out errors if no prior session existed
  }

  setPendingOAuthProvider(provider);
  useGithubAuthStore.setState({ isAuthenticating: true });

  const isNative = Capacitor.isNativePlatform();
  const redirectTo = isNative
    ? 'mscode://auth/callback'
    : `${window.location.origin}${window.location.pathname}`;

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo,
      skipBrowserRedirect: true,
      ...(provider === 'github' ? { scopes: 'repo read:user' } : {}),
    },
  });

  if (error) {
    setPendingOAuthProvider(null);
    useGithubAuthStore.setState({ isAuthenticating: false });
    useNotificationStore.getState().addNotification({
      type: 'error',
      title: t('{0} Sign In Failed', providerLabel),
      source: t('Auth'),
      message: error.message,
    });
    return;
  }

  if (!data?.url) {
    setPendingOAuthProvider(null);
    useGithubAuthStore.setState({ isAuthenticating: false });
    return;
  }

  try {
    if (isNative) {
      await Browser.open({ url: data.url });
    } else {
      // Standard top-level redirect in web browser; Supabase detectSessionInUrl completes PKCE on return
      window.location.assign(data.url);
    }
  } catch (openErr: any) {
    setPendingOAuthProvider(null);
    useGithubAuthStore.setState({ isAuthenticating: false });
    useNotificationStore.getState().addNotification({
      type: 'error',
      title: t('{0} Sign In Failed', providerLabel),
      source: t('Auth'),
      message: openErr?.message || t('Unable to open authentication browser.'),
    });
  }
}

export const useGithubAuthStore = create<GithubAuthState>((set, get) => ({
  token:            null,
  user:             null,
  isAuthenticated:  false,
  isAuthenticating: false,
  trustedExtensions: {},

  initAuth: async () => {
    let activeUser: GitHubUser | null = null;
    let activeToken: string | null = null;
    let savedExtensions: Record<string, ExtensionAccess> = {};

    try {
      // In web browser mode, if returning from OAuth with ?code=..., ensure Supabase finishes exchanging it
      if (!Capacitor.isNativePlatform() && typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const code = params.get('code');
        const errDesc = params.get('error_description') || params.get('error');
        if (errDesc) {
          useNotificationStore.getState().addNotification({
            type: 'error',
            title: t('Sign In Error'),
            source: t('Auth'),
            message: decodeURIComponent(errDesc).replace(/\+/g, ' '),
          });
          window.history.replaceState({}, document.title, window.location.pathname);
        } else if (code && isSupabaseConfigured) {
          try {
            const { data } = await supabase.auth.exchangeCodeForSession(code);
            if (data?.session?.provider_token) {
              activeToken = data.session.provider_token;
            }
          } catch {
            // detectSessionInUrl may have already exchanged the code
          } finally {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
        }
      }

      let cachedGitHubUser: GitHubUser | null = null;
      try {
        const contents = await Filesystem.readFile({ path: AUTH_FILE, directory: Directory.Data, encoding: Encoding.UTF8 });
        const data = JSON.parse(contents.data as string);
        const cachedProvider = resolveSupabaseProvider(data?.user);
        const isCachedGitHub = !cachedProvider || cachedProvider === 'github';
        if (isCachedGitHub) {
          if (data?.token && !activeToken) {
            activeToken = data.token;
          }
          if (data?.user) {
            cachedGitHubUser = mapSupabaseUserToGitHubUser({ ...data.user, provider: 'github' });
          }
          if (data?.trustedExtensions) savedExtensions = data.trustedExtensions;
        }
      } catch { /* No PAT or cached session saved yet */ }

      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user) {
        const activeProvider = resolveActiveOAuthProvider(session.user, {
          providerToken: session.provider_token,
        });
        const hasGithub = userHasLinkedProvider(session.user, 'github');
        if (
          activeProvider === 'github' ||
          (hasGithub && (Boolean(session.provider_token) || Boolean(cachedGitHubUser)))
        ) {
          activeUser = mapSupabaseUserToGitHubUser(session.user);
          if (session.provider_token) {
            activeToken = session.provider_token;
          }
        } else if (activeProvider === 'google') {
          // Keep Google sessions strictly isolated in googleAuthStore
          await useGoogleAuthStore.getState().setSession(session.user);
        }
      }

      if (!activeUser && cachedGitHubUser) {
        activeUser = cachedGitHubUser;
      }

      if (activeUser && (!activeUser.provider || activeUser.provider === 'github')) {
        set({ token: activeToken, user: activeUser, isAuthenticated: true, isAuthenticating: false, trustedExtensions: savedExtensions });
        if (activeToken) {
          try {
            await Filesystem.writeFile({
              path: AUTH_FILE,
              data: JSON.stringify({ token: activeToken, user: activeUser, trustedExtensions: savedExtensions }),
              directory: Directory.Data,
              encoding: Encoding.UTF8,
              recursive: true,
            });
          } catch { /* ignore on web stub */ }
        }
        await applyGitConfig(activeUser.name || activeUser.login, activeUser.email);
      }

      // Initialize isolated Google session state in parallel without touching GitHub auth
      void useGoogleAuthStore.getState().initAuth();
    } catch (error) {
      console.error("Auth initialization failed:", error);
    }

    if (authListenerInitialized) return;
    authListenerInitialized = true;

    supabase.auth.onAuthStateChange(async (event, session) => {
      if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.user) {
        const activeProvider = resolveActiveOAuthProvider(session.user, {
          providerToken: session.provider_token,
        });
        const hasGithub = userHasLinkedProvider(session.user, 'github');
        const isGithubFlow =
          activeProvider === 'github' ||
          (hasGithub && (get().isAuthenticating || Boolean(session.provider_token)));

        if (!isGithubFlow) {
          if (activeProvider === 'google') {
            await useGoogleAuthStore.getState().setSession(session.user);
          }
          set({ isAuthenticating: false });
          return;
        }

        const newUser = mapSupabaseUserToGitHubUser(session.user);
        const nextToken = session.provider_token || get().token || null;
        set({ user: newUser, token: nextToken, isAuthenticated: true, isAuthenticating: false });
        try {
          await Filesystem.writeFile({
            path: AUTH_FILE,
            data: JSON.stringify({ token: nextToken, user: newUser, trustedExtensions: get().trustedExtensions }),
            directory: Directory.Data,
            encoding: Encoding.UTF8,
            recursive: true,
          });
        } catch { /* ignore on web stub */ }
        await applyGitConfig(newUser.name || newUser.login, newUser.email);
      } else if (event === 'SIGNED_OUT') {
        if (!get().token) set({ user: null, isAuthenticated: false, isAuthenticating: false, trustedExtensions: {} });
      }
    });
  },

  signInWithGitHub: async () => {
    await startOAuthProvider('github');
  },

  // Kept for future sync / marketplace review flows; runs through the isolated googleAuthStore
  signInWithGoogle: async () => {
    await useGoogleAuthStore.getState().signInWithGoogle();
  },

  loginWithPAT: async (token, email) => {
    set({ isAuthenticating: true });
    try {
      const res = await fetch('https://api.github.com/user', {
        headers: { Authorization: `token ${token}`, Accept: 'application/vnd.github.v3+json' },
      });
      if (!res.ok) throw new Error(res.status === 401 ? t('Invalid token.') : t('Token lacks required scopes.'));

      const data = await res.json();
      const user: GitHubUser = { login: data.login, name: data.name || data.login, email, avatar_url: data.avatar_url ?? '', provider: 'github' };
      const trustedExtensions = get().trustedExtensions;

      await Filesystem.writeFile({
        path: AUTH_FILE, data: JSON.stringify({ token, user, trustedExtensions }), directory: Directory.Data, encoding: Encoding.UTF8, recursive: true,
      });

      set({ token, user, isAuthenticated: true, isAuthenticating: false });
      await applyGitConfig(user.name, user.email);
      return true;
    } catch {
      set({ isAuthenticating: false });
      return false;
    }
  },

  logout: async () => {
    set({ token: null, user: null, isAuthenticated: false, isAuthenticating: false, trustedExtensions: {} });
    try { await supabase.auth.signOut(); } catch {}
    try { await Filesystem.deleteFile({ path: AUTH_FILE, directory: Directory.Data }); } catch {}
  },

  // ─── GATEKEEPER LOGIC ───────────────────────────────────────────────────────
  requestToken: async (extId, extName) => {
    return new Promise((resolve) => {
      const state = get();

      if (!state.isAuthenticated) { return resolve(null); }

      if (state.trustedExtensions[extId]?.granted === true) {
        if (!state.token) {
          console.log(`[Gatekeeper] Permission is granted, but GitHub Token is missing.`);
          return resolve(null);
        }
        return resolve(state.token);
      }

      const existingWaiters = pendingTokenWaiters.get(extId);
      if (existingWaiters) {
        existingWaiters.push(resolve);
        return;
      }
      pendingTokenWaiters.set(extId, [resolve]);

      const isPreviouslyDenied = state.trustedExtensions[extId]?.granted === false;
      const gatekeeperNotifId = `gatekeeper-auth-${extId}`;

      useNotificationStore.getState().addNotification({
        id: gatekeeperNotifId,
        type: 'confirmation',
        title: isPreviouslyDenied ? t('Re-enable Access') : t('Extension Access Request'),
        source: t('Gatekeeper'),
        message: isPreviouslyDenied
          ? t('You previously disabled access for "{0}". Do you want to allow it to access your GitHub account now?', extName)
          : t('The extension "{0}" wants to access your GitHub account.', extName),
        actions: [
          {
            label: t('Allow'), variant: 'type1', onClick: async () => {
              useNotificationStore.getState().removeNotification(gatekeeperNotifId);
              const newExts = { ...get().trustedExtensions, [extId]: { id: extId, name: extName, granted: true } };
              set({ trustedExtensions: newExts });
              try {
                await Filesystem.writeFile({ path: AUTH_FILE, data: JSON.stringify({ token: get().token, user: get().user, trustedExtensions: newExts }), directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
              } catch { /* ignore */ }

              resolvePendingTokenWaiters(extId, get().token || null);
            }
          },
          {
            label: t('Deny'), variant: 'type2', onClick: async () => {
              useNotificationStore.getState().removeNotification(gatekeeperNotifId);
              const newExts = { ...get().trustedExtensions, [extId]: { id: extId, name: extName, granted: false } };
              set({ trustedExtensions: newExts });
              try {
                await Filesystem.writeFile({ path: AUTH_FILE, data: JSON.stringify({ token: get().token, user: get().user, trustedExtensions: newExts }), directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
              } catch { /* ignore */ }
              resolvePendingTokenWaiters(extId, null);
            }
          }
        ]
      });
    });
  },

  setSession: async (user, token) => {
    const activeProvider = resolveActiveOAuthProvider(user, { providerToken: token });
    const hasGithub = userHasLinkedProvider(user, 'github');
    const allowGitHub =
      activeProvider === 'github' ||
      user?.provider === 'github' ||
      (hasGithub && Boolean(token));
    // Strict guard: only GitHub sessions (or linked accounts authenticating via GitHub) may write to githubAuthStore
    if (!allowGitHub) {
      if (activeProvider === 'google') {
        await useGoogleAuthStore.getState().setSession(user);
      }
      set({ isAuthenticating: false });
      return;
    }

    const normalizedUser = mapSupabaseUserToGitHubUser(user);
    const resolvedToken = token || get().token || null;

    set({
      isAuthenticated: true,
      user: normalizedUser,
      token: resolvedToken,
      isAuthenticating: false,
    });

    await applyGitConfig(normalizedUser.name || normalizedUser.login, normalizedUser.email);

    // Clear any stale Gatekeeper prompts for extensions already granted under this session
    const grantedExts = get().trustedExtensions;
    const notifStore = useNotificationStore.getState();
    for (const [id, info] of Object.entries(grantedExts)) {
      if (info?.granted) {
        notifStore.removeNotification(`gatekeeper-auth-${id}`);
      }
    }

    try {
      const state = get();
      await Filesystem.writeFile({
        path: AUTH_FILE,
        data: JSON.stringify({
          token: resolvedToken,
          user: normalizedUser,
          trustedExtensions: state.trustedExtensions,
        }),
        directory: Directory.Data,
        encoding: Encoding.UTF8,
        recursive: true,
      });
    } catch (e) {
      console.error("[AuthStore] Failed to save session to disk:", e);
    }
  },

  toggleExtensionAccess: async (extId) => {
    const exts = { ...get().trustedExtensions };
    if (exts[extId]) {
      exts[extId].granted = !exts[extId].granted;
      set({ trustedExtensions: exts });
      useNotificationStore.getState().removeNotification(`gatekeeper-auth-${extId}`);
      try { await Filesystem.writeFile({ path: AUTH_FILE, data: JSON.stringify({ token: get().token, user: get().user, trustedExtensions: exts }), directory: Directory.Data, encoding: Encoding.UTF8, recursive: true }); } catch {}
    }
  },
}));

useGithubAuthStore.subscribe((state, prevState) => {
  if (
    state.isAuthenticated !== prevState.isAuthenticated ||
    state.trustedExtensions !== prevState.trustedExtensions
  ) {
    msEvents.emit('onDidChangeAuthSession');
  }
});