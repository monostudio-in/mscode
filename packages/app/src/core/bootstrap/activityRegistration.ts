// src/core/bootstrap/activityRegistration.ts
//
// ─── HOW THIS WORKS ───────────────────────────────────────────────────────────
//
//  Option A — Use sidebarRegistry (recommended, SidebarEngine handles layout):
//    sidebarRegistry.registerPanel({ activityBarId: 'files', header: {...}, sections: [...] })
//
//  Option B — Direct content on ActivityBar item (legacy, still supported):
//    registerItem({ id: 'files', ..., content: Explorer })
//
//  Both work. Option A gives automatic Header, Collapsible, Resizer, Overflow.
// ─────────────────────────────────────────────────────────────────────────────


import { useActivityBarStore }  from '@/store/activityBarStore';
import { commands }             from '@/core/extensionAPI/registry/commandRegistry';
import { rectToMenuAnchor, useMenuStore } from '@/store/menuStore';
import { usePaletteStore }      from '@/store/paletteStore';
import { bootstrapExplorer }    from '@/features/explorer/Explorer.tsx';
import { SearchPanel }          from '@/features/search/SearchPanel';
import { bootstrapExtensions }  from '@/features/extensions/extensionsBootstrap';
import { bootstrapGit }         from '@/features/git/gitBootstrap';
import { bootstrapDebug }       from '@/features/debug/debugBootstrap';
import { useGithubAuthStore }   from '@/store/githubAuthStore';
import { ENABLE_GOOGLE_ACCOUNT_MENU, useGoogleAuthStore } from '@/store/googleAuthStore';
import { t }                    from '@/core/l10n';

export function bootstrapActivity() {
  const { registerItem } = useActivityBarStore.getState();

  bootstrapExplorer();
  
  registerItem({
    id: 'search', icon: 'search', label: 'Search',
    priority: 20, position: 'top', openSidebarContent: true, content: SearchPanel,
  });

  registerItem({
    id: 'git', icon: 'git-branch', label: 'Source Control',
    priority: 30, position: 'top', openSidebarContent: true,
  });
  bootstrapGit();
  bootstrapDebug();

  registerItem({
    id: 'extensions', icon: 'extensions', label: 'Extensions',
    priority: 40, position: 'top', openSidebarContent: true, 
  });
  bootstrapExtensions();

  registerItem({
    id: 'github-account', icon: 'account', label: 'Accounts',
    priority: 10, position: 'bottom', openSidebarContent: false,
    onClick: (e?: MouseEvent) => _handleAccountClick(e),
  });

  registerItem({
    id: 'settings-btn', icon: 'settings', label: 'Settings',
    priority: 20, position: 'bottom', openSidebarContent: false,
    onClick: (e?: MouseEvent) => _handleSettingsClick(e),
  });
}

// ─── Account Handler (Context Menu) ──────────────────────────────────────────

function _handleAccountClick(e?: MouseEvent) {
  const triggerEl =
    (e?.currentTarget instanceof Element ? e.currentTarget : null) ??
    (e?.target instanceof Element ? e.target.closest('.action-icon') : null);
  const anchorRect = rectToMenuAnchor(triggerEl?.getBoundingClientRect());
  const x = anchorRect?.left ?? e?.clientX ?? 60;
  const y = anchorRect?.bottom ?? e?.clientY ?? window.innerHeight - 150;

  const { isAuthenticated, user, signInWithGitHub } = useGithubAuthStore.getState();
  const isGitHubSession = isAuthenticated && user && (!user.provider || user.provider === 'github');

  // Activity-bar bottom items → grow upward from bottom-left
  if (isGitHubSession) {
    const displayLabel = user.login || user.name || user.email || 'Account';
    useMenuStore.getState().openMenu('activitybar/account', x, y, [
      { id: 'acc-user', label: `${displayLabel} (GitHub)`, icon: 'github', disabled: true },
      { type: 'separator', id: 'sep1' },
      { id: 'acc-manage', label: t('Manage Trusted Extensions'), icon: 'shield', onClick: () => _manageTrustedExtensions() },
      { type: 'separator', id: 'sep2' },
      { id: 'acc-logout', label: t('Sign Out'), icon: 'sign-out', onClick: () => commands.executeCommand('github.signOut') }
    ], 'bottom-left', { anchorRect });
  } else {
    const items = [
      { id: 'acc-login-github', label: t('Sign in with GitHub'), icon: 'github', onClick: () => signInWithGitHub() },
    ];
    if (ENABLE_GOOGLE_ACCOUNT_MENU) {
      items.push({
        id: 'acc-login-google',
        label: t('Sign in with Google'),
        icon: 'account',
        onClick: () => useGoogleAuthStore.getState().signInWithGoogle(),
      });
    }
    useMenuStore.getState().openMenu('activitybar/account', x, y, items, 'bottom-left', { anchorRect });
  }
}

// ─── Trusted Extensions Manager UI ────────────────────────────────────────────

function _manageTrustedExtensions() {
  const { trustedExtensions, toggleExtensionAccess } = useGithubAuthStore.getState();
  
  const exts = Object.values(trustedExtensions || {}) as Array<{
    id: string;
    name: string;
    granted: boolean;
  }>;

  if (exts.length === 0) {
    usePaletteStore.getState().openQuickPick(t('Manage Trusted Extensions'), [
      { id: 'none', label: t('No extensions have requested access yet.'), leftIcon: 'info', readonly: true }
    ], () => {});
    return;
  }

  const items = exts.map(ext => ({
    id: ext.id,
    label: ext.name,
    description: ext.granted ? t('Allowed (Click to Revoke)') : t('Denied (Click to Allow)'),
    leftIcon: ext.granted ? 'check' : 'close',
    onSelect: () => {
      toggleExtensionAccess(ext.id);
      // Refresh UI
      setTimeout(() => _manageTrustedExtensions(), 100);
    }
  }));

  usePaletteStore.getState().openQuickPick(t('Toggle GitHub Access for Extensions'), items, (selected) => {
    if (selected.onSelect) selected.onSelect();
  });
}

// ─── Settings Handler ─────────────────────────────────────────────────────────



function _handleSettingsClick(e?: MouseEvent) {
  const triggerEl =
    (e?.currentTarget instanceof Element ? e.currentTarget : null) ??
    (e?.target instanceof Element ? e.target.closest('.action-icon') : null);
  const anchorRect = rectToMenuAnchor(triggerEl?.getBoundingClientRect());
  const x = anchorRect?.left ?? e?.clientX ?? 60;
  const y = anchorRect?.bottom ?? e?.clientY ?? window.innerHeight - 150;

  // Settings sits at bottom of activity bar → open with bottom-left scale origin
  useMenuStore.getState().openMenu('activitybar/settings', x, y, undefined, 'bottom-left', { anchorRect });
}

// ─── Usage examples ───────────────────────────────────────────────────────────
//
// Add a section to Explorer from an extension:
//
//   sidebarRegistry.addSection('files', {
//     id:             'my-git-status',
//     title:          'Changed Files',
//     content:        MyGitStatusComponent,
//     defaultHeight:  200,
//     rightActions: [{ id: 'refresh', icon: 'refresh', onClick: () => refresh() }],
//   });
//
// Register a whole new panel:
//
//   registerItem({ id: 'my-panel', icon: 'beaker', label: 'My Panel', priority: 50, position: 'top', openSidebarContent: true });
//   sidebarRegistry.registerPanel({
//     activityBarId: 'my-panel',
//     header: { title: 'My Extension', rightActions: [...] },
//     sections: [{ id: 'main', title: 'Data', content: MyComponent, fillHeight: true }],
//   });


// sidebarRegistry.addSection('files', {
//         id: 'my-npm-scripts',
//         title: 'NPM SCRIPTS',
//         content: "hello", 
//         defaultExpanded: true,
//       });