// packages/app/tests/menuActivityStatusTermisFixes.test.ts
import { beforeEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface TestGlobal {
  window?: Window;
  document?: unknown;
  localStorage?: Storage;
}

const g = globalThis as unknown as TestGlobal;

if (typeof g.window === 'undefined') {
  g.window = globalThis as unknown as Window;
}
if (typeof g.document === 'undefined') {
  g.document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    getElementById: () => null,
    createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, style: {} }),
    head: { appendChild: () => {} },
    visibilityState: 'visible',
    documentElement: {
      setAttribute: () => {},
      getAttribute: () => null,
      dataset: {} as Record<string, string>,
      style: { setProperty: () => {}, removeProperty: () => {} },
      classList: { contains: () => false, add: () => {}, remove: () => {} },
    },
    body: { setAttribute: () => {}, style: {} },
  };
}
if (typeof g.localStorage === 'undefined') {
  const store = new Map<string, string>();
  g.localStorage = {
    get length() {
      return store.size;
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    getItem(k: string) {
      return store.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      store.set(k, String(v));
    },
    removeItem(k: string) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
  };
}

const { resolveContextMenuMetrics } = await import('../src/core/theme/editorCssVars');
const { computeRootMenuLayout, computeSubmenuLayout } = await import(
  '../src/ui/components/ContextMenu/ContextMenu'
);
const { getDefaultSettings } = await import('../src/features/settings/config/settingsSchema');
const { useSettingsStore } = await import('../src/features/settings/store/settingsStore');
const {
  useTermisStore,
  maybeAutoCollapseFloatingTermisOnEditorTap,
  handleSmartFloatingCollapseKeyboardChange,
} = await import('../src/features/termis/store/termisStore');
const { draculaTheme } = await import('../src/core/theme/themes/builtinExtraThemes');
const { mscodeDarkTheme } = await import('../src/core/theme/themes/mscode-dark');

describe('menu, activity bar, status panel, and smart terminal fixes', () => {
  beforeEach(() => {
    useSettingsStore.setState({
      settings: getDefaultSettings(),
      userOverrides: {},
      workspaceOverrides: {},
    });
    useTermisStore.setState({
      isOpen: false,
      isMinimized: false,
      autoMinimizedByEditor: false,
      location: 'bottom-floating',
    });
  });

  it('uses spring menu animation, panel statusbar clickAction, and disabled smartFloatingCollapse by default', () => {
    const defaults = getDefaultSettings();
    expect(defaults['workbench.contextMenu.animation']).toBe('spring');
    expect(defaults['workbench.contextMenu.style']).toBe('mono-compact');
    expect(defaults['workbench.statusBar.clickAction']).toBe('panel');
    expect(defaults['termis.smartFloatingCollapse']).toBe(false);
  });

  it('resolves Android Material, Mono Compact, and Mono Tablet context menu presets while respecting overrides', () => {
    const defaults = getDefaultSettings();
    const android = resolveContextMenuMetrics(
      { ...defaults, 'workbench.contextMenu.style': 'android-material' },
      new Set(['workbench.contextMenu.style']),
    );
    expect(android.style).toBe('android-material');
    expect(android.iconSize).toBe(20);
    expect(android.iconGap).toBe(14);
    expect(android.borderRadius).toBe(16);
    expect(android.itemHeight).toBe(48);

    const tablet = resolveContextMenuMetrics(
      { ...defaults, 'workbench.contextMenu.style': 'mono-tablet' },
      new Set(['workbench.contextMenu.style']),
    );
    expect(tablet.style).toBe('mono-tablet');
    expect(tablet.minWidth).toBe(256);
    expect(tablet.itemHeight).toBe(44);

    const overriddenAndroid = resolveContextMenuMetrics(
      { ...defaults, 'workbench.contextMenu.style': 'android-material', 'workbench.contextMenu.borderRadius': 10 },
      new Set(['workbench.contextMenu.style', 'workbench.contextMenu.borderRadius']),
    );
    expect(overriddenAndroid.borderRadius).toBe(10);
  });

  it('anchors button/three-dot menus over trigger rect and keeps tall menus within viewport height', () => {
    const rightAnchored = computeRootMenuLayout({
      cursorX: 300,
      cursorY: 40,
      anchorRect: { left: 320, right: 356, top: 12, bottom: 40, width: 36, height: 28 },
      menuWidth: 220,
      menuHeight: 240,
      viewportWidth: 380,
      viewportHeight: 600,
      origin: 'top-right',
    });
    expect(rightAnchored.left + 220).toBe(356);
    expect(rightAnchored.top).toBe(12);
    expect(rightAnchored.maxHeight).toBe(584);

    const tallSub = computeSubmenuLayout({
      parentItemRect: { left: 20, right: 240, top: 180, bottom: 220, width: 220, height: 40 },
      menuWidth: 220,
      menuHeight: 900,
      viewportWidth: 360,
      viewportHeight: 500,
      preferredSide: 'right',
    });
    expect(tallSub.maxHeight).toBe(484);
    expect(tallSub.top).toBe(8);
  });

  it('handles smart floating terminal collapse & keyboard-hide restore without overriding manual minimize', () => {
    // 1. Default OFF: tapping editor does not minimize
    useTermisStore.setState({
      isOpen: true,
      isMinimized: false,
      autoMinimizedByEditor: false,
      location: 'bottom-floating',
    });
    maybeAutoCollapseFloatingTermisOnEditorTap();
    expect(useTermisStore.getState().isMinimized).toBe(false);

    // 2. Enabled: tapping editor minimizes with autoMinimizedByEditor=true; keyboard close restores
    useSettingsStore.setState((s) => ({
      settings: { ...s.settings, 'termis.smartFloatingCollapse': true },
    }));
    maybeAutoCollapseFloatingTermisOnEditorTap();
    expect(useTermisStore.getState().isMinimized).toBe(true);
    expect(useTermisStore.getState().autoMinimizedByEditor).toBe(true);

    handleSmartFloatingCollapseKeyboardChange(true, false);
    expect(useTermisStore.getState().isMinimized).toBe(false);
    expect(useTermisStore.getState().autoMinimizedByEditor).toBe(false);

    // 3. Manual minimize suppresses auto-restore when keyboard hides
    useTermisStore.getState().minimizePanel();
    expect(useTermisStore.getState().isMinimized).toBe(true);
    expect(useTermisStore.getState().autoMinimizedByEditor).toBe(false);

    handleSmartFloatingCollapseKeyboardChange(true, false);
    expect(useTermisStore.getState().isMinimized).toBe(true);
  });

  it('defines activity bar layout tokens on selected built-in themes and removes outer borders from root & modals', () => {
    expect(mscodeDarkTheme.uiColors['ms-activity-radius']).toBeUndefined();
    expect(draculaTheme.uiColors['ms-activity-radius']).toBe('22px');
    expect(draculaTheme.uiColors['ms-activity-width']).toBe('52px');
    expect(draculaTheme.uiColors['ms-activity-gap']).toBe('4px');

    const rootCss = readFileSync(resolve(import.meta.dir, '../src/index.css'), 'utf8');
    const modalCss = readFileSync(resolve(import.meta.dir, '../src/ui/components/Modal/Modal.css'), 'utf8');
    const menuCss = readFileSync(
      resolve(import.meta.dir, '../src/ui/components/ContextMenu/ContextMenu.css'),
      'utf8',
    );
    const hubCss = readFileSync(
      resolve(import.meta.dir, '../src/features/statusbar/StatusHubModal.css'),
      'utf8',
    );
    const hubTsx = readFileSync(
      resolve(import.meta.dir, '../src/features/statusbar/StatusHubModal.tsx'),
      'utf8',
    );

    expect(rootCss).not.toContain('border-inline: 1px solid');
    expect(modalCss).toContain('border: none;');
    expect(menuCss).toContain('border: none;');
    expect(hubCss).toContain('border: none;');
    expect(hubCss).toContain('.ms-status-hub-drag-zone');
    expect(hubTsx).toContain('className="ms-status-hub-drag-zone"');
    expect(hubTsx.indexOf('className="ms-status-hub-drag-zone"')).toBeLessThan(
      hubTsx.indexOf('className="ms-status-hub-body"'),
    );
  });

  it('aligns Explorer header and Files section three-dot padding and provides Source Control section visibility menu', async () => {
    const sidebarHeaderCss = readFileSync(
      resolve(import.meta.dir, '../src/ui/components/SidebarHeader/SidebarHeader.css'),
      'utf8',
    );
    const collapsibleCss = readFileSync(
      resolve(import.meta.dir, '../src/ui/components/Collapsible/Collapsible.css'),
      'utf8',
    );
    const gitSkeletonTsx = readFileSync(
      resolve(import.meta.dir, '../src/features/git/GitSkeleton.tsx'),
      'utf8',
    );

    expect(sidebarHeaderCss).toContain('padding-inline: 20px 10px;');
    expect(collapsibleCss).toContain('padding-inline-end: 10px;');

    expect(gitSkeletonTsx).toContain("id: 'git-views-container'");
    expect(gitSkeletonTsx).toContain("id: 'changes', label: 'Changes', disabled: true");
    expect(gitSkeletonTsx).toContain("viewLabel: 'Commit History'");
    expect(gitSkeletonTsx).toContain("viewLabel: 'Stashes'");
    expect(gitSkeletonTsx).toContain("viewLabel: 'Tags'");

    const { sidebarRegistry } = await import('../src/core/extensionAPI/registry/sidebarRegistry');
    sidebarRegistry.registerPanel({
      activityBarId: 'test-git',
      header: { title: 'Source Control' },
      sections: [
        { id: 'changes', title: 'Changes', permanent: true, content: 'Changes' },
        { id: 'stashes', title: 'Stashes', content: 'Stashes' },
      ],
    });
    sidebarRegistry.setSectionVisibility('test-git', 'stashes', false);
    expect(sidebarRegistry.getPanel('test-git')?.sections.find((s) => s.id === 'stashes')?.hidden).toBe(true);

    // Re-registering preserves user-toggled visibility
    sidebarRegistry.registerPanel({
      activityBarId: 'test-git',
      header: { title: 'Source Control' },
      sections: [
        { id: 'changes', title: 'Changes', permanent: true, content: 'Changes' },
        { id: 'stashes', title: 'Stashes', content: 'Stashes' },
      ],
    });
    expect(sidebarRegistry.getPanel('test-git')?.sections.find((s) => s.id === 'stashes')?.hidden).toBe(true);
    sidebarRegistry.unregisterPanel('test-git');
  });

  it('caps active floating toasts to 3 max and configures unobstructed horizontal swipe on toast cards', async () => {
    const { MAX_VISIBLE_TOASTS, useNotificationStore } = await import('../src/store/notificationStore');
    expect(MAX_VISIBLE_TOASTS).toBe(3);

    useNotificationStore.getState().clearAll();
    useNotificationStore.getState().addNotification({ id: 't1', type: 'info', title: 'One', source: 'Test' });
    useNotificationStore.getState().addNotification({ id: 't2', type: 'info', title: 'Two', source: 'Test' });
    useNotificationStore.getState().addNotification({ id: 't3', type: 'loading', title: 'Loading', source: 'Test' });
    useNotificationStore.getState().addNotification({ id: 't4', type: 'warning', title: 'Four', source: 'Test' });
    useNotificationStore.getState().addNotification({ id: 't5', type: 'success', title: 'Five', source: 'Test' });

    const all = useNotificationStore.getState().notifications;
    const active = all.filter((n) => n.isToast);
    expect(all.length).toBe(5);
    expect(active.length).toBe(3);
    // Loading toast + two newest transient toasts kept active
    expect(active.map((n) => n.id)).toEqual(['t5', 't4', 't3']);

    useNotificationStore.getState().clearAll();

    const notifUiTsx = readFileSync(
      resolve(import.meta.dir, '../src/ui/components/Notification/NotificationUI.tsx'),
      'utf8',
    );
    const notifCss = readFileSync(
      resolve(import.meta.dir, '../src/ui/components/Notification/Notification.css'),
      'utf8',
    );
    expect(notifUiTsx).toContain('.slice(0, MAX_VISIBLE_TOASTS)');
    expect(notifUiTsx).toContain("touchAction: isToast ? 'none' : 'pan-y'");
    expect(notifCss).toContain('.ms-notif-card.is-toast');
  });

  it('opens StatusHubModal cleanly without an overlay layer, lowers min resize height, and flashes targeted tiles twice', async () => {
    const statusBarTsx = readFileSync(
      resolve(import.meta.dir, '../src/features/statusbar/StatusBar.tsx'),
      'utf8',
    );
    const statusBarCss = readFileSync(
      resolve(import.meta.dir, '../src/features/statusbar/StatusBar.css'),
      'utf8',
    );
    const hubTsx = readFileSync(
      resolve(import.meta.dir, '../src/features/statusbar/StatusHubModal.tsx'),
      'utf8',
    );
    const hubCss = readFileSync(
      resolve(import.meta.dir, '../src/features/statusbar/StatusHubModal.css'),
      'utf8',
    );

    expect(statusBarTsx).toContain("clickAction === 'panel'");
    expect(statusBarTsx).not.toContain('ms-statusbar-panel-layer');
    expect(statusBarCss).not.toContain('ms-statusbar-panel-layer');
    expect(statusBarTsx).toContain('useStatusHubStore.getState().open(item.id)');
    expect(hubTsx).toContain('const MIN_SHEET_HEIGHT = 150;');
    expect(hubTsx).toContain('const CLOSE_THRESHOLD_PX = 20;');
    expect(hubTsx).toContain('backdropArmedRef');
    expect(hubTsx).toContain('data-status-hub-target');
    expect(hubTsx).toContain('ms-status-hub-card--flash');
    expect(hubCss).toContain('.ms-status-hub-card--flash');
    expect(hubCss).toContain('ms-status-hub-flash 420ms');

    const { useStatusHubStore } = await import('../src/features/statusbar/store/statusHubStore');
    useStatusHubStore.getState().close();
    useStatusHubStore.getState().open('lang-mode');
    expect(useStatusHubStore.getState().isOpen).toBe(true);
    expect(useStatusHubStore.getState().highlightedItemId).toBe('lang-mode');
    const firstSeq = useStatusHubStore.getState().highlightSeq;
    expect(firstSeq).toBeGreaterThan(0);

    useStatusHubStore.getState().open();
    expect(useStatusHubStore.getState().isOpen).toBe(true);
    expect(useStatusHubStore.getState().highlightedItemId).toBeNull();
    expect(useStatusHubStore.getState().highlightSeq).toBe(firstSeq);

    useStatusHubStore.getState().close();
    expect(useStatusHubStore.getState().isOpen).toBe(false);
  });

  it('installs Git automatically in native mode via NativeTerminal.pkgInstall and verifies $PREFIX/bin/git cleanly', () => {
    const gitRunnerTs = readFileSync(
      resolve(import.meta.dir, '../src/features/git/core/modules/gitRunner.ts'),
      'utf8',
    );

    expect(gitRunnerTs).toContain("NativeTerminal.pkgInstall({ packages: ['git'] })");
    expect(gitRunnerTs).toContain('[ -f "$PREFIX/bin/git" ] && git --version');
    expect(gitRunnerTs).toContain("'pkg install -y git && [ -f \"$PREFIX/bin/git\" ] && git --version'");
    expect(gitRunnerTs).not.toContain('pkg install git; command -v git');
    expect(gitRunnerTs).toContain("exitCode === 127 || errMessage.toLowerCase().includes('git not installed')");
  });

  it('routes linked Google+GitHub OAuth sessions to GitHub auth store instead of Google auth store', async () => {
    const {
      resolveActiveOAuthProvider,
      setPendingOAuthProvider,
      useGoogleAuthStore,
    } = await import('../src/store/googleAuthStore');
    const {
      mapSupabaseUserToGitHubUser,
      useGithubAuthStore,
    } = await import('../src/store/githubAuthStore');

    useGoogleAuthStore.setState({ user: null, isAuthenticated: false, isAuthenticating: false });
    useGithubAuthStore.setState({ user: null, token: null, isAuthenticated: false, isAuthenticating: false });
    setPendingOAuthProvider(null);

    const linkedSupabaseUser = {
      id: 'user-linked-1',
      email: 'cranonic@example.com',
      app_metadata: {
        provider: 'google',
        providers: ['google', 'github'],
      },
      user_metadata: {
        full_name: 'Cranonic',
        avatar_url: 'https://lh3.googleusercontent.com/avatar',
        iss: 'https://accounts.google.com',
      },
      identities: [
        {
          provider: 'google',
          last_sign_in_at: '2026-12-01T10:00:00Z',
          identity_data: {
            email: 'cranonic@example.com',
            full_name: 'Cranonic Google',
          },
        },
        {
          provider: 'github',
          last_sign_in_at: '2026-12-13T12:00:00Z',
          identity_data: {
            user_name: 'Cranonic',
            full_name: 'Cranonic',
            avatar_url: 'https://avatars.githubusercontent.com/u/12345',
            email: 'cranonic@example.com',
          },
        },
      ],
    };

    // 1. Even when Supabase preserves app_metadata.provider === 'google', GitHub resolves active
    expect(resolveActiveOAuthProvider(linkedSupabaseUser, { providerToken: 'gho_testtoken123' })).toBe('github');
    expect(resolveActiveOAuthProvider(linkedSupabaseUser)).toBe('github');

    // 2. Pending OAuth provider guarantees GitHub when timestamps match or identities aren't ordered
    const tiedUser = {
      ...linkedSupabaseUser,
      identities: linkedSupabaseUser.identities.map((id) => ({
        ...id,
        last_sign_in_at: '2026-12-13T12:00:00Z',
      })),
    };
    setPendingOAuthProvider('github');
    expect(resolveActiveOAuthProvider(tiedUser)).toBe('github');
    setPendingOAuthProvider(null);

    const mapped = mapSupabaseUserToGitHubUser(linkedSupabaseUser);
    expect(mapped.login).toBe('Cranonic');
    expect(mapped.provider).toBe('github');

    await useGithubAuthStore.getState().setSession(mapped, 'gho_testtoken123');
    expect(useGithubAuthStore.getState().isAuthenticated).toBe(true);
    expect(useGithubAuthStore.getState().user?.login).toBe('Cranonic');
    expect(useGithubAuthStore.getState().token).toBe('gho_testtoken123');
    expect(useGoogleAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('keeps viewportSizeClass stable across 625px-920px horizontal sidebar docking so MainLayout never oscillates', async () => {
    const mainLayoutTsx = readFileSync(
      resolve(import.meta.dir, '../src/ui/layouts/MainLayout.tsx'),
      'utf8',
    );
    expect(mainLayoutTsx).toContain('useDeviceStore((s) => s.viewportSizeClass)');
    expect(mainLayoutTsx).toContain("const isLargeScreen = viewportSizeClass !== 'compact'");

    const { useDeviceStore } = await import('../src/features/workbench/deviceStore');
    const winAny = g.window as unknown as { innerWidth?: number; innerHeight?: number };
    const prevW = winAny.innerWidth;
    const prevH = winAny.innerHeight;

    try {
      for (const viewportW of [630, 760, 880, 915]) {
        winAny.innerWidth = viewportW;
        winAny.innerHeight = 420;

        useDeviceStore.getState().updateViewportSize(viewportW, 420);
        useDeviceStore.getState().updateStageSize(viewportW, 420);
        expect(useDeviceStore.getState().viewportSizeClass).not.toBe('compact');

        // Simulate docked sidebar (344px) shrinking the editor stage below 576px
        const dockedStageW = viewportW - 344;
        useDeviceStore.getState().updateStageSize(dockedStageW, 420);

        expect(useDeviceStore.getState().sizeClass).toBe(dockedStageW < 576 ? 'compact' : 'medium');
        expect(useDeviceStore.getState().viewportWidth).toBe(viewportW);
        expect(useDeviceStore.getState().viewportSizeClass).not.toBe('compact');
      }
    } finally {
      winAny.innerWidth = prevW;
      winAny.innerHeight = prevH;
    }
  });

  it('omits TopBar hamburger space in activity-bar-only (collapsed) mode while keeping it when overlay sidebar opens', async () => {
    const { shouldReserveTopBarHamburgerSpace } = await import('../src/store/sidebarStore');

    // Hidden: hamburger is visible and takes space on all screen sizes
    expect(shouldReserveTopBarHamburgerSpace('hidden', false)).toBe(true);
    expect(shouldReserveTopBarHamburgerSpace('hidden', true)).toBe(true);

    // Collapsed (Activity Bar icons only): Activity Bar is already on the left → no extra TopBar space
    expect(shouldReserveTopBarHamburgerSpace('collapsed', false)).toBe(false);
    expect(shouldReserveTopBarHamburgerSpace('collapsed', true)).toBe(false);

    // Expanded: mobile overlay keeps space so tabs never jump left; desktop docked sidebar omits dead gap
    expect(shouldReserveTopBarHamburgerSpace('expanded', false)).toBe(true);
    expect(shouldReserveTopBarHamburgerSpace('expanded', true)).toBe(false);

    // Compact-screen invariant: MainLayout spacer + TopBar hamburger slot always equals activityWidth
    const activityWidth = 44;
    for (const state of ['hidden', 'collapsed', 'expanded'] as const) {
      const spacerW = state === 'collapsed' ? activityWidth : 0;
      const hamburgerW = shouldReserveTopBarHamburgerSpace(state, false) ? activityWidth : 0;
      expect(spacerW + hamburgerW).toBe(activityWidth);
    }

    const topBarCss = readFileSync(
      resolve(import.meta.dir, '../src/ui/layouts/components/TopBar/TopBar.css'),
      'utf8',
    );
    expect(topBarCss).toContain('inset-inline-start: var(--ms-topbar-leading-inset');
  });

  it('prevents submenu ghost clicks when parent tap opens an overlapping submenu and restricts hover to mouse pointers', async () => {
    const { shouldAcceptMenuClick } = await import('../src/ui/components/ContextMenu/ContextMenu');

    const now = 5000;
    // Suppressed parent item or immediate synthetic click right after submenu mount is blocked
    expect(
      shouldAcceptMenuClick({
        itemId: 'sub-item-1',
        suppressedItemId: null,
        menuMountedAt: now - 40,
        lastSubmenuOpenAt: now - 40,
        now,
        detail: 1,
      }),
    ).toBe(false);

    // Explicitly suppressed item is blocked even with detail === 0
    expect(
      shouldAcceptMenuClick({
        itemId: 'sub-item-1',
        suppressedItemId: 'sub-item-1',
        menuMountedAt: now - 1000,
        lastSubmenuOpenAt: now - 1000,
        now,
        detail: 0,
      }),
    ).toBe(false);

    // Keyboard activation (detail === 0) on non-suppressed item always works
    expect(
      shouldAcceptMenuClick({
        itemId: 'sub-item-1',
        suppressedItemId: null,
        menuMountedAt: now - 10,
        lastSubmenuOpenAt: now - 10,
        now,
        detail: 0,
      }),
    ).toBe(true);

    // Fresh deliberate click inside submenu after guard window succeeds
    expect(
      shouldAcceptMenuClick({
        itemId: 'sub-item-1',
        suppressedItemId: null,
        menuMountedAt: now,
        lastSubmenuOpenAt: now,
        now: now + 500,
        detail: 1,
      }),
    ).toBe(true);

    const ctxSrc = readFileSync(
      resolve(import.meta.dir, '../src/ui/components/ContextMenu/ContextMenu.tsx'),
      'utf8',
    );
    const editorMenuSrc = readFileSync(
      resolve(import.meta.dir, '../src/features/editor/components/EditorMenu/EditorMenu.tsx'),
      'utf8',
    );
    expect(ctxSrc).toContain("e.pointerType !== 'mouse'");
    expect(ctxSrc).toContain('shouldAcceptMenuClick');
    expect(editorMenuSrc).toContain("e.pointerType === 'mouse'");
  });
});

