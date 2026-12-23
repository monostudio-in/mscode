// src/ui/layouts/MainLayout/MainLayout.tsx
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { motion, AnimatePresence, useDragControls } from 'framer-motion';
import { useTabStore } from '@/store/tabStore';
import { useSidebarStore }        from "@/store/sidebarStore";
import { useMenuStore } from '@/store/menuStore';
import { usePaletteStore } from '@/store/paletteStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useBackButtonStore } from '@/store/backButtonStore';

import { Sidebar } from './components/SideBar/Sidebar';
import { SecondarySidebar } from './components/SideBar/SecondarySidebar';
import { ActivityBar } from './components/ActivityBar/ActivityBar';
import {
  getActivityBarHorizontalLayout,
  isActivityBarHorizontal,
  isActivityBarInsideSidebar,
  normalizeActivityBarPosition,
  normalizeActivityBarYAxisPosition,
  normalizeSidebarPosition,
  resolveActivityBarIconSize,
  resolveActivityBarSize,
  resolveHamburgerSide,
  shouldDockActivityBarSeparately,
} from './components/ActivityBar/activityBarLayout';
import { TopBar } from './components/TopBar/TopBar';

import { ContextMenuHost } from '@/ui/components/ContextMenu';
import { useThemeStore } from '@/core/theme/store/themeStore';
import { NotificationUI } from '@/ui/components/Notification/NotificationUI';
import { QuickKeyboardBar } from '@/ui/components/QuickKeyboard/QuickKeyboardBar';
import { StatusBar, StatusBarController } from '@/features/statusbar/StatusBar';
import { StatusHubModal } from '@/features/statusbar/StatusHubModal';
import { ProcessManagerPanel } from '@/features/processManager';
import {
  normalizeStatusBarPosition,
  normalizeStatusBarSplit,
} from '@/features/statusbar/utils/statusBarLayout';
import { TermisPanel } from '@/features/termis/TermisPanel';
import {
  handleSmartFloatingCollapseKeyboardChange,
  useTermisStore,
} from '@/features/termis/store/termisStore';

import { guardActiveTabIfBinaryOrOversized } from '@/core/services/binaryFileGuard';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { scanAllOpenTabsExternalChanges } from '@/core/services/externalFileSyncService';

import './MainLayout.css';
import { notifyThemeChanged } from '@/core/native/statusBarSync';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { triggerRestartNormally, useSafeModeStore } from '@/core/services/safeModeService';
import { BrowserOverlay } from '@/features/browser/components/BrowserOverlay';
import { useBrowserStore } from '@/features/browser/store/browserStore';
import { SpotlightOverlay } from '@/features/onboarding';
import { ExtensionModalHost } from '@/ui/components/Modal/ExtensionModalHost';
import { computeSizeClass, initDeviceObservers, useDeviceStore } from '@/features/workbench/deviceStore';
import { EditorWorkbenchStage } from '@/features/workbench/components/EditorWorkbenchStage';
import { DebugToolbar } from '@/features/debug/components/DebugToolbar';
import { PhoneDebugSheet } from '@/features/debug/components/PhoneDebugSheet';
import { DebugOverlays } from '@/features/debug/components/DebugOverlays';
import { resolveRenderedSidebarPanelWidth } from '@/store/sidebarWidth';
import { applyDpiScaleToDocument, clampDpiScale } from '@/core/display/dpiScale';
import { Capacitor } from '@capacitor/core';
import { customPreviewerRegistry } from '@/core/extensionAPI/registry/previewerRegistry';
import { DEFAULT_TEXT_EDITOR_ID } from '@/core/extensionAPI/registry/editorRegistry';

export const MainLayout: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const { tabs, activeTabId, addTab } = useTabStore();
  const { state: sidebarState, setState: setSidebarState, width: panelWidth, initialized: sidebarInitialized } = useSidebarStore();

  const closeMenu = useMenuStore((s) => s.closeMenu);
  const { settings, userOverrides, workspaceOverrides } = useSettingsStore();
  const activeThemeId = useThemeStore((s) => s.activeThemeId);
  const termisIsOpen = useTermisStore((s) => s.isOpen);
  const termisLocation = useTermisStore((s) => s.location);
  const safeModeActive = useSafeModeStore((s) => s.active);
  const safeModeReason = useSafeModeStore((s) => s.reason);
  const safeModeDirtyItems = useSafeModeStore((s) => s.dirtyItems);
  const safeModeBannerDismissed = useSafeModeStore((s) => s.bannerDismissed);
  const dismissSafeModeBanner = useSafeModeStore((s) => s.dismissBanner);

  const viewportSizeClass = useDeviceStore((s) => s.viewportSizeClass);
  const viewportWidth = useDeviceStore((s) => s.viewportWidth);
  const zenMode = useDeviceStore((s) => s.zenMode);
  const setZenMode = useDeviceStore((s) => s.setZenMode);
  const browserFullscreen = useBrowserStore((s) => s.fullscreen && !s.overlay.open);
  useSyncExternalStore(customPreviewerRegistry.subscribe, customPreviewerRegistry.getVersion);
  const activeTab = useTabStore((s) => s.tabs.find((tb) => tb.id === s.activeTabId));
  const hasRegisteredPreviewer = Boolean(
    activeTab &&
    activeTab.type !== 'fallback_text' &&
    activeTab.customEditorId !== DEFAULT_TEXT_EDITOR_ID &&
    customPreviewerRegistry.getPreviewerForExtension(activeTab.filePath || activeTab.id),
  );
  const isPreviewTab = Boolean(
    activeTab && (
      activeTab.type === 'browser' ||
      activeTab.type === 'image' ||
      activeTab.type === 'preview' ||
      activeTab.showStatusBar === false ||
      hasRegisteredPreviewer ||
      (activeTab.customEditorId &&
        activeTab.customEditorId !== DEFAULT_TEXT_EDITOR_ID &&
        activeTab.customEditorId !== 'mscode.searchEditor')
    ),
  );
  const hideStatusBarInBrowserFs = settings['browser.ui.fullscreenHidesStatusBar'] !== false;
  const hideTabsChrome = zenMode || browserFullscreen;
  const hideStatusBarChrome = zenMode || (browserFullscreen && hideStatusBarInBrowserFs) || isPreviewTab;

  const currentTheme = settings['workbench.theme'] || 'dracula';
  const statusBarPosition = normalizeStatusBarPosition(settings['workbench.statusBar.position']);
  const statusBarSplit = normalizeStatusBarSplit(settings['workbench.statusBar.split']);
  const topBarPosition: 'top' | 'bottom' = settings['workbench.topBar.position'] === 'bottom' ? 'bottom' : 'top';

  const sidebarPosition = normalizeSidebarPosition(settings['workbench.sidebar.position']);
  const activityBarPosition = normalizeActivityBarPosition(settings['workbench.activityBar.position']);
  const activityBarYAxis = normalizeActivityBarYAxisPosition(settings['workbench.activityBar.yAxisPosition']);
  const activityBarIconSize = resolveActivityBarIconSize(settings['workbench.activityBar.iconSize']);
  const hasExplicitActivityBarWidth =
    Object.prototype.hasOwnProperty.call(workspaceOverrides, 'workbench.activityBar.width') ||
    Object.prototype.hasOwnProperty.call(userOverrides, 'workbench.activityBar.width');
  const configuredActivityBarSize = resolveActivityBarSize(settings['workbench.activityBar.width']);

  const horizontalActivityBar = isActivityBarHorizontal(activityBarYAxis);
  const insideSidebar = isActivityBarInsideSidebar(
    activityBarYAxis,
    settings['workbench.activityBar.insideSidebar'],
  );
  const renderOuterHorizontalActivityBar = horizontalActivityBar && !insideSidebar;
  const horizontalSlots = getActivityBarHorizontalLayout(activityBarYAxis, topBarPosition);
  const hamburgerSide = resolveHamburgerSide(sidebarPosition, activityBarPosition, topBarPosition);
  const separateActivityRail = shouldDockActivityBarSeparately(
    sidebarPosition,
    activityBarPosition,
    activityBarYAxis,
  );
  const embedActivityBar = !horizontalActivityBar && !separateActivityRail;

  const dpiScale = clampDpiScale(settings['workbench.display.dpiScale']);
  const dpiFactor = dpiScale / 100;
  const effectiveViewportWidth = viewportWidth > 0 ? Math.round(viewportWidth / dpiFactor) : viewportWidth;
  const effectiveViewportSizeClass =
    effectiveViewportWidth > 0 ? computeSizeClass(effectiveViewportWidth) : viewportSizeClass;

  const isLargeScreen = effectiveViewportSizeClass !== 'compact';
  const sidebarMode: 'auto' | 'float' | 'dock' =
    settings['workbench.sidebar.mode'] === 'float'
      ? 'float'
      : settings['workbench.sidebar.mode'] === 'dock'
        ? 'dock'
        : 'auto';
  const isDockedSidebar =
    sidebarMode === 'dock' ? true : sidebarMode === 'float' ? false : isLargeScreen;
  const rawClickOutsideAction = settings['workbench.sidebar.clickOutsideAction'];
  const clickOutsideAction: 'hide' | 'collapse' | 'none' =
    !rawClickOutsideAction || rawClickOutsideAction === 'auto'
      ? isDockedSidebar
        ? 'none'
        : 'hide'
      : rawClickOutsideAction;
  const [isSidebarResizing, setIsSidebarResizing] = useState(false);

  // Framer Motion drag controllers
  const dragControls = useDragControls();
  const themeActivityWidth = React.useMemo(() => {
    if (typeof document === 'undefined') return 44;
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--ms-activity-width').trim();
    const parsed = parseFloat(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 44;
  }, [activeThemeId, currentTheme]);
  const activityWidth = hasExplicitActivityBarWidth ? configuredActivityBarSize : themeActivityWidth;
  const absorbedActivityWidth = horizontalActivityBar ? activityWidth : 0;
  const embeddedActivityWidth = embedActivityBar ? activityWidth : 0;
  const rawResolvedPanelW = resolveRenderedSidebarPanelWidth(
    panelWidth,
    isDockedSidebar,
    effectiveViewportWidth,
    embeddedActivityWidth,
    absorbedActivityWidth,
  );
  const resolvedPanelW =
    isDockedSidebar && effectiveViewportWidth > 0
      ? Math.min(
          rawResolvedPanelW,
          Math.max(180, effectiveViewportWidth - embeddedActivityWidth - 72),
        )
      : rawResolvedPanelW;
  const SIDEBAR_WIDTH = embeddedActivityWidth + resolvedPanelW;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (hasExplicitActivityBarWidth) {
      document.documentElement.style.setProperty('--ms-activity-width', `${configuredActivityBarSize}px`);
    } else {
      document.documentElement.style.removeProperty('--ms-activity-width');
    }
  }, [hasExplicitActivityBarWidth, configuredActivityBarSize]);

  useEffect(() => {
    applyDpiScaleToDocument(dpiScale);
    const raf = requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
    });
    return () => cancelAnimationFrame(raf);
  }, [dpiScale]);

  const sidebarSpacerTargetWidth = (() => {
    if (sidebarState === 'hidden') return 0;
    if (sidebarState === 'collapsed') return embedActivityBar ? activityWidth : 0;
    return isDockedSidebar ? SIDEBAR_WIDTH : 0;
  })();

  const [allowSidebarSpacerAnim, setAllowSidebarSpacerAnim] = useState(false);
  useEffect(() => {
    if (!sidebarInitialized) return;
    const raf = requestAnimationFrame(() => setAllowSidebarSpacerAnim(true));
    return () => cancelAnimationFrame(raf);
  }, [sidebarInitialized]);

  const topActivitySlotRef = React.useRef<HTMLDivElement>(null);
  const bottomActivitySlotRef = React.useRef<HTMLDivElement>(null);
  const dragClearRafRef = React.useRef<number | null>(null);

  const syncHorizontalActivitySlots = React.useCallback(
    (progress: number | null) => {
      if (dragClearRafRef.current != null) {
        cancelAnimationFrame(dragClearRafRef.current);
        dragClearRafRef.current = null;
      }
      const slots = [topActivitySlotRef.current, bottomActivitySlotRef.current].filter(
        (el): el is HTMLDivElement => Boolean(el),
      );
      if (slots.length === 0) return;

      if (progress === null) {
        // Release after React commits the new sidebarState class so the bar
        // transitions smoothly from the current finger position to its target.
        dragClearRafRef.current = requestAnimationFrame(() => {
          dragClearRafRef.current = null;
          for (const el of slots) {
            el.style.transition = '';
            el.style.height = '';
            el.style.paddingTop = '';
            el.style.paddingBottom = '';
            el.style.opacity = '';
            el.style.borderColor = '';
          }
        });
        return;
      }

      const clamped = Math.max(0, Math.min(1, progress));
      const h = Math.round(activityWidth * clamped);
      const pad = clamped > 0.05 ? '' : '0px';
      const opacity = Math.min(1, clamped * 1.35).toFixed(3);
      for (const el of slots) {
        el.style.transition = 'none';
        el.style.height = `${h}px`;
        el.style.paddingTop = pad;
        el.style.paddingBottom = pad;
        el.style.opacity = opacity;
        el.style.borderColor = clamped > 0.05 ? '' : 'transparent';
      }
    },
    [activityWidth],
  );

  useEffect(() => {
    return () => {
      if (dragClearRafRef.current != null) {
        cancelAnimationFrame(dragClearRafRef.current);
      }
    };
  }, []);

  const topBarProps = {
    activityWidth,
    isLargeScreen: isDockedSidebar,
    allowSpacerAnim: allowSidebarSpacerAnim && !isSidebarResizing,
    hamburgerSide,
    suppressExpandedHamburgerReserve: !embedActivityBar,
    iconSize: activityBarIconSize,
  };

  const handleEditorClick = () => {
    if (sidebarState === 'expanded') {
      if (clickOutsideAction === 'hide') setSidebarState('hidden');
      else if (clickOutsideAction === 'collapse') setSidebarState(insideSidebar ? 'hidden' : 'collapsed');
    }
  };

  useEffect(() => initDeviceObservers(), []);

  useEffect(() => {
    let prevVisible = useDeviceStore.getState().keyboard.visible;
    return useDeviceStore.subscribe((state) => {
      const nextVisible = state.keyboard.visible;
      if (nextVisible !== prevVisible) {
        handleSmartFloatingCollapseKeyboardChange(prevVisible, nextVisible);
        prevVisible = nextVisible;
      }
    });
  }, []);

  useEffect(() => {
    document.body.setAttribute('data-theme', currentTheme);
    document.documentElement.setAttribute('data-theme', currentTheme);
    // Push status-bar colors after theme CSS vars settle
    notifyThemeChanged();
  }, [currentTheme]);

  // Allow hardware back button or Escape-Escape to exit Zen Mode cleanly
  useEffect(() => {
    if (!zenMode) return;
    const handlerId = 'zen-mode-exit-handler';
    useBackButtonStore.getState().push(handlerId, () => {
      setZenMode(false);
      return true;
    });
    return () => {
      useBackButtonStore.getState().remove(handlerId);
    };
  }, [zenMode, setZenMode]);

  // Sync Android native status bar visibility when browser fullscreen toggles
  useEffect(() => {
    try {
      if (!Capacitor.isNativePlatform()) return;
    } catch {
      return;
    }
    const shouldHideNativeBar = browserFullscreen && hideStatusBarInBrowserFs;
    void import('@capacitor/status-bar')
      .then((mod) => {
        if (!mod?.StatusBar) return;
        return shouldHideNativeBar ? mod.StatusBar.hide() : mod.StatusBar.show();
      })
      .catch(() => {});
  }, [browserFullscreen, hideStatusBarInBrowserFs]);

  // Mono Command Events (keystrokes themselves go exclusively through keybindingManager)
  useEffect(() => {
    const onShowCommands = () => {
      usePaletteStore.setState({ isOpen: true, isQuickPick: false, query: '>' });
    };

    const onExecuteCommand = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.id) {
        void commands.executeCommand(detail.id, ...(detail.args || []));
      }
    };

    window.addEventListener('mono:showCommands', onShowCommands);
    window.addEventListener('mono:executeCommand', onExecuteCommand);
    return () => {
      window.removeEventListener('mono:showCommands', onShowCommands);
      window.removeEventListener('mono:executeCommand', onExecuteCommand);
    };
  }, []);

  // Active binary / crash-size guard: if the active tab is a binary file with no
  // registered previewer (or exceeds crash limits), remove it from the active tab,
  // fire a Settings notification, and underline the file in red inside File Explorer.
  useEffect(() => {
    if (!activeTabId) return;
    const activeTab = tabs.find((t) => t.id === activeTabId);
    if (!activeTab) return;
    const cachedContent = useEditorViewStateStore.getState().viewStates[activeTab.id]?.content;
    guardActiveTabIfBinaryOrOversized(activeTab, cachedContent, true);
  }, [activeTabId, tabs]);

  // Scan ALL open tabs for external disk changes when returning to MS Code
  // (Android app switch / WebView resume / visibility return / window focus).
  useEffect(() => {
    const triggerExplorerFocusSync = () => {
      void import('@/features/explorer/services/explorerSyncService').then(({ explorerSyncService }) => {
        void explorerSyncService.revalidateActiveRoots('focus');
      });
    };
    const scanAll = () => {
      if (document.visibilityState === 'hidden') return;
      void scanAllOpenTabsExternalChanges('watch');
      triggerExplorerFocusSync();
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void scanAllOpenTabsExternalChanges('watch');
        triggerExplorerFocusSync();
      }
    };

    window.addEventListener('focus', scanAll);
    document.addEventListener('visibilitychange', onVis);

    let disposed = false;
    let appListenerHandle: { remove: () => Promise<void> } | null = null;
    try {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          void scanAllOpenTabsExternalChanges('watch');
          triggerExplorerFocusSync();
        }
      })
        .then((handle) => {
          if (disposed) {
            void handle.remove().catch(() => {});
          } else {
            appListenerHandle = handle;
          }
        })
        .catch(() => {});
    } catch {
      // Ignore outside Capacitor runtime
    }

    return () => {
      disposed = true;
      window.removeEventListener('focus', scanAll);
      document.removeEventListener('visibilitychange', onVis);
      if (appListenerHandle) {
        void appListenerHandle.remove().catch(() => {});
      }
    };
  }, []);

  return (
    <div className="ms-master-container" style={{ position: 'relative', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      
      {/* OVERLAY DRAGGER: Sliding sidebar interactions via pointer events forwarded over the content overlay */}
      <AnimatePresence>
        {sidebarState === 'expanded' && !isDockedSidebar && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            style={{ position: 'fixed', inset: 0, backgroundColor: 'transparent', zIndex: 100000, touchAction: 'none' }}
            onPointerDown={(e) => dragControls.start(e)} // Routes event handlers directly to the sidebar instance
            onClick={handleEditorClick} 
          />
        )}
      </AnimatePresence>

      {/* Single status-bar data sync controller (stays active even when Status Bar is hidden) */}
      <StatusBarController />

      {/* Top edge Status Bars (primary and/or split) */}
      {!hideStatusBarChrome && statusBarPosition === 'top' && <StatusBar role="primary" edge="top" />}
      {!hideStatusBarChrome && statusBarSplit === 'top' && <StatusBar role="split" edge="top" />}

      <div className="ms-workbench-body">
        {/* Left edge Status Bars (primary and/or split) */}
        {!hideStatusBarChrome && statusBarPosition === 'left' && <StatusBar role="primary" edge="left" />}
        {!hideStatusBarChrome && statusBarSplit === 'left' && <StatusBar role="split" edge="left" />}

        <div
          className="ms-editor-layout"
          onClick={closeMenu}
          data-sidebar-position={sidebarPosition}
          data-activitybar-position={activityBarPosition}
          data-activitybar-yaxis={activityBarYAxis}
          style={{ position: 'relative' }}
        >
        {/* Horizontal TOP Activity Bar (stays mounted for smooth gesture reveal) */}
        {!hideTabsChrome && renderOuterHorizontalActivityBar && horizontalSlots.top !== 'none' && (
          <div
            ref={topActivitySlotRef}
            aria-hidden={sidebarState === 'hidden'}
            className={`activity-bar-horizontal-slot activity-bar-horizontal-slot--top${sidebarState === 'hidden' ? ' activity-bar-horizontal-slot--hidden' : ''}`}
          >
            <ActivityBar
              orientation="horizontal"
              slot={horizontalSlots.top}
              position={activityBarPosition}
              edge="top"
              showHamburger={horizontalSlots.hamburgerSlot === 'top'}
              hamburgerSide={hamburgerSide}
              reverseSecondary={horizontalSlots.reverseSecondary}
              iconSize={activityBarIconSize}
            />
          </div>
        )}

        <div className="ms-editor-layout-row">
        {/* Standalone vertical LEFT Activity Bar when opposite from right sidebar */}
        {!hideTabsChrome && separateActivityRail && activityBarPosition === 'left' && sidebarState !== 'hidden' && (
          <div
            className="sidebar-activity-slot sidebar-activity-slot--standalone"
            style={{ width: `${activityWidth}px`, minWidth: `${activityWidth}px` }}
          >
            <ActivityBar
              orientation="vertical"
              position="left"
              edge="left"
              iconSize={activityBarIconSize}
            />
          </div>
        )}

        {/* Primary Sidebar on LEFT */}
        {!hideTabsChrome && sidebarPosition === 'left' && (
          <>
            <Sidebar
              dragControls={dragControls}
              isLargeScreen={isDockedSidebar}
              position="left"
              activityBarPosition={activityBarPosition}
              embedActivityBar={embedActivityBar}
              insideSidebarHorizontal={insideSidebar}
              activityBarYAxis={activityBarYAxis}
              activityWidth={activityWidth}
              iconSize={activityBarIconSize}
              topBarPosition={topBarPosition}
              onEdgePullProgress={renderOuterHorizontalActivityBar ? syncHorizontalActivitySlots : undefined}
              onResizeStateChange={setIsSidebarResizing}
            />
            <motion.div
              initial={false}
              animate={{ width: sidebarSpacerTargetWidth }}
              transition={
                allowSidebarSpacerAnim && !isSidebarResizing
                  ? { type: 'spring', damping: 25, stiffness: 400, mass: 0.5 }
                  : { duration: 0 }
              }
              style={{ flexShrink: 0, height: '100%' }}
            />
          </>
        )}

        {/* Secondary Sidebar on LEFT when primary sidebar is on right */}
        {!hideTabsChrome && sidebarPosition === 'right' && (
          <SecondarySidebar isLargeScreen={isLargeScreen} side="left" />
        )}

        {!hideTabsChrome && termisIsOpen && termisLocation === 'left' && <TermisPanel mode="panel" />}
        {!hideTabsChrome && <PhoneDebugSheet dockSlot="left" />}

        <div className="content-area" style={{ position: 'relative', zIndex: 1 }} onClick={handleEditorClick}>
          {!hideTabsChrome && topBarPosition === 'top' && (
            <TopBar position="top" {...topBarProps} />
          )}
          <DebugToolbar dockedSlot />
          {safeModeActive && !safeModeBannerDismissed && (
            <div
              role="status"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
                padding: '6px 12px',
                background: 'rgba(204, 167, 0, 0.14)',
                borderBottom: '1px solid rgba(204, 167, 0, 0.35)',
                color: 'var(--ms-text-main)',
                fontSize: '12px',
                flexShrink: 0,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                <span style={{ fontWeight: 700, color: '#cca700', whiteSpace: 'nowrap' }}>
                  {safeModeReason === 'crash-loop' ? 'Safe Mode (Auto Recovery)' : 'Safe Mode'}
                </span>
                <span style={{ color: 'var(--ms-text-faded)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  Extensions paused · Settings & unsaved edits preserved
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                {safeModeDirtyItems.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      for (const item of safeModeDirtyItems) {
                        addTab({
                          id: item.id,
                          type: 'code',
                          title: item.title,
                          filePath: item.filePath,
                        });
                      }
                    }}
                    style={{
                      padding: '3px 8px',
                      borderRadius: '4px',
                      border: '1px solid rgba(204, 167, 0, 0.45)',
                      background: 'transparent',
                      color: 'var(--ms-text-main)',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Open Dirty ({safeModeDirtyItems.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerRestartNormally();
                  }}
                  style={{
                    padding: '3px 9px',
                    borderRadius: '4px',
                    border: 'none',
                    background: 'var(--ms-accent)',
                    color: '#ffffff',
                    fontSize: '11px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Restart Normally
                </button>
                <button
                  type="button"
                  aria-label="Dismiss Safe Mode banner"
                  onClick={(e) => {
                    e.stopPropagation();
                    dismissSafeModeBanner();
                  }}
                  style={{
                    padding: '2px 6px',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--ms-text-faded)',
                    fontSize: '12px',
                    cursor: 'pointer',
                  }}
                >
                  ✕
                </button>
              </div>
            </div>
          )}
          {termisIsOpen && termisLocation === 'top' && <TermisPanel mode="panel" />}
          {!hideTabsChrome && <PhoneDebugSheet dockSlot="top" />}
          <div className="ms-editor-stage">
            <article className="editor-view">
              <EditorWorkbenchStage>{children}</EditorWorkbenchStage>
            </article>
            {!hideTabsChrome && termisIsOpen && termisLocation === 'bottom-floating' && <TermisPanel mode="panel" />}
            {!hideTabsChrome && <PhoneDebugSheet dockSlot="bottom-floating" />}
          </div>
          {!hideTabsChrome && termisIsOpen && termisLocation === 'bottom' && <TermisPanel mode="panel" />}
          {!hideTabsChrome && <PhoneDebugSheet dockSlot="bottom" />}
          {!hideTabsChrome && <QuickKeyboardBar />}
          {!hideTabsChrome && topBarPosition === 'bottom' && (
            <TopBar position="bottom" {...topBarProps} />
          )}
        </div>
        {!hideTabsChrome && termisIsOpen && termisLocation === 'right' && <TermisPanel mode="panel" />}
        {!hideTabsChrome && <PhoneDebugSheet dockSlot="right" />}
        {!hideTabsChrome && sidebarPosition === 'left' && (
          <SecondarySidebar isLargeScreen={isLargeScreen} side="right" />
        )}

        {/* Primary Sidebar on RIGHT */}
        {!hideTabsChrome && sidebarPosition === 'right' && (
          <>
            <motion.div
              initial={false}
              animate={{ width: sidebarSpacerTargetWidth }}
              transition={
                allowSidebarSpacerAnim && !isSidebarResizing
                  ? { type: 'spring', damping: 25, stiffness: 400, mass: 0.5 }
                  : { duration: 0 }
              }
              style={{ flexShrink: 0, height: '100%' }}
            />
            <Sidebar
              dragControls={dragControls}
              isLargeScreen={isDockedSidebar}
              position="right"
              activityBarPosition={activityBarPosition}
              embedActivityBar={embedActivityBar}
              insideSidebarHorizontal={insideSidebar}
              activityBarYAxis={activityBarYAxis}
              activityWidth={activityWidth}
              iconSize={activityBarIconSize}
              topBarPosition={topBarPosition}
              onEdgePullProgress={renderOuterHorizontalActivityBar ? syncHorizontalActivitySlots : undefined}
              onResizeStateChange={setIsSidebarResizing}
            />
          </>
        )}

        {/* Standalone vertical RIGHT Activity Bar when opposite from left sidebar */}
        {!hideTabsChrome && separateActivityRail && activityBarPosition === 'right' && sidebarState !== 'hidden' && (
          <div
            className="sidebar-activity-slot sidebar-activity-slot--standalone"
            style={{ width: `${activityWidth}px`, minWidth: `${activityWidth}px` }}
          >
            <ActivityBar
              orientation="vertical"
              position="right"
              edge="right"
              iconSize={activityBarIconSize}
            />
          </div>
        )}
        </div>

        {/* Horizontal BOTTOM Activity Bar (stays mounted for smooth gesture reveal) */}
        {!hideTabsChrome && renderOuterHorizontalActivityBar && horizontalSlots.bottom !== 'none' && (
          <div
            ref={bottomActivitySlotRef}
            aria-hidden={sidebarState === 'hidden'}
            className={`activity-bar-horizontal-slot activity-bar-horizontal-slot--bottom${sidebarState === 'hidden' ? ' activity-bar-horizontal-slot--hidden' : ''}`}
          >
            <ActivityBar
              orientation="horizontal"
              slot={horizontalSlots.bottom}
              position={activityBarPosition}
              edge="bottom"
              showHamburger={horizontalSlots.hamburgerSlot === 'bottom'}
              hamburgerSide={hamburgerSide}
              reverseSecondary={horizontalSlots.reverseSecondary}
              iconSize={activityBarIconSize}
            />
          </div>
        )}
      </div>

        {/* Right edge Status Bars (primary and/or split) */}
        {!hideStatusBarChrome && statusBarSplit === 'right' && <StatusBar role="split" edge="right" />}
        {!hideStatusBarChrome && statusBarPosition === 'right' && <StatusBar role="primary" edge="right" />}
      </div>
      
      <NotificationUI />

      {/* Bottom edge primary Status Bar */}
      {!hideStatusBarChrome && statusBarPosition === 'bottom' && <StatusBar role="primary" edge="bottom" />}

      {zenMode && (
        <button
          type="button"
          className="ms-zen-exit-btn"
          onClick={() => setZenMode(false)}
          title="Exit Zen Mode"
        >
          Exit Zen
        </button>
      )}

      <StatusHubModal />
      <ProcessManagerPanel />

      <ContextMenuHost />
      <DebugToolbar />
      <DebugOverlays />
      <BrowserOverlay />
      <ExtensionModalHost />
      <SpotlightOverlay />
    </div>
  );
};