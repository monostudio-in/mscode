// src/ui/layouts/MainLayout/MainLayout.tsx
import React, { useEffect, useState, useRef } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { fs } from '@/core/fileSystem';
import { motion, AnimatePresence, useDragControls } from 'framer-motion';
import { useTabStore } from '@/store/tabStore';
import { useSidebarStore }        from "@/store/sidebarStore";
import { useMenuStore } from '@/store/menuStore';
import { usePaletteStore } from '@/store/paletteStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore'; 
import { StartPage } from './components/StartPage/StartPage';

import { Sidebar } from './components/SideBar/Sidebar';
import { TopBar } from './components/TopBar/TopBar';

import { ContextMenu } from '@/ui/components/ContextMenu';
import { CommandPalette } from '@/ui/components/CommandPalette';
import { NotificationUI } from '@/ui/components/Notification/NotificationUI';
import { QuickKeyboardBar } from '@/ui/components/QuickKeyboard/QuickKeyboardBar';
import { StatusBar, StatusBarController } from '@/features/statusbar/StatusBar';
import { StatusHubModal } from '@/features/statusbar/StatusHubModal';
import {
  normalizeStatusBarPosition,
  normalizeStatusBarSplit,
} from '@/features/statusbar/utils/statusBarLayout';
import { TermisPanel } from '@/features/termis/TermisPanel';
import { useTermisStore } from '@/features/termis/store/termisStore';

import { tabRegistry } from '@/core/extensionAPI/registry/tabRegistry'; 
import { customPreviewerRegistry } from '@/core/extensionAPI/registry/previewerRegistry';
import {
  getActiveMediaTabId,
  subscribeMediaRegistry,
} from '@/core/media/playerRegistry';
import { detectMediaMode } from '@/core/media/mediaKinds';
import {
  confirmAndOpenFileWithBinaryGuard,
  guardActiveTabIfBinaryOrOversized,
} from '@/core/services/binaryFileGuard';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { scanAllOpenTabsExternalChanges } from '@/core/services/externalFileSyncService';

import './MainLayout.css';
import { notifyThemeChanged } from '@/core/native/statusBarSync';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { PanelErrorBoundary } from '@/ui/components/ErrorBoundary/ErrorBoundary';
import { triggerRestartNormally, useSafeModeStore } from '@/core/services/safeModeService';
import { BrowserOverlay } from '@/features/browser/components/BrowserOverlay';

export const MainLayout: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const { tabs, activeTabId, addTab, recentTabIds } = useTabStore();
  const { state: sidebarState, setState: setSidebarState, width: panelWidth, initialized: sidebarInitialized } = useSidebarStore();
  
  const { isOpen, isClosing, position, origin, items, closeMenu } = useMenuStore();
  const { openPalette, openQuickPick } = usePaletteStore();
  const { workspacePath } = useExplorerStore();
  const { settings } = useSettingsStore();
  const termisIsOpen = useTermisStore((s) => s.isOpen);
  const termisLocation = useTermisStore((s) => s.location);
  const safeModeActive = useSafeModeStore((s) => s.active);
  const safeModeReason = useSafeModeStore((s) => s.reason);
  const safeModeDirtyItems = useSafeModeStore((s) => s.dirtyItems);
  const safeModeBannerDismissed = useSafeModeStore((s) => s.bannerDismissed);
  const dismissSafeModeBanner = useSafeModeStore((s) => s.dismissBanner);

  const currentTheme = settings['workbench.theme'] || 'dracula';
  const maxCachedTabs = settings['workbench.editor.maxCachedTabs'] ?? 10;
  const clickOutsideAction = settings['workbench.sidebar.clickOutsideAction'] || 'collapse';
  const statusBarPosition = normalizeStatusBarPosition(settings['workbench.statusBar.position']);
  const statusBarSplit = normalizeStatusBarSplit(settings['workbench.statusBar.split']);
  const topBarPosition: 'top' | 'bottom' = settings['workbench.topBar.position'] === 'bottom' ? 'bottom' : 'top';

  // Pin the tab that owns background media so LRU eviction cannot unmount it
  const [pinnedMediaTabId, setPinnedMediaTabId] = useState<string | null>(() =>
    getActiveMediaTabId(),
  );
  useEffect(() => subscribeMediaRegistry(() => setPinnedMediaTabId(getActiveMediaTabId())), []);

  const mountedTabIds = new Set(recentTabIds.slice(0, maxCachedTabs));
  if (pinnedMediaTabId) mountedTabIds.add(pinnedMediaTabId);

  // Stable editor mount order: only append new tabs / remove closed ones.
  // NEVER reorder this list — moving Monaco DOM nodes disposes InstantiationService
  // and crashes the IDE on tab switch / tab-bar reorder.
  const editorMountOrderRef = useRef<string[]>([]);
  {
    const openIds = new Set(tabs.map(t => t.id));
    // Drop closed tabs (keep relative order of survivors)
    editorMountOrderRef.current = editorMountOrderRef.current.filter(id => openIds.has(id));
    // Append newly opened tabs at the end only
    for (const t of tabs) {
      if (!editorMountOrderRef.current.includes(t.id)) {
        editorMountOrderRef.current.push(t.id);
      }
    }
  }

  const [isLargeScreen, setIsLargeScreen] = useState(window.innerWidth > 1024 || window.innerHeight < window.innerWidth);
  
  // Framer Motion drag controllers
  const dragControls = useDragControls();
  const SIDEBAR_WIDTH = 44 + (panelWidth || 300); // Dynamic calculation based on current state variables

  const handleEditorClick = () => {
    if (sidebarState === 'expanded') {
      if (clickOutsideAction === 'hide') setSidebarState('hidden');
      else if (clickOutsideAction === 'collapse') setSidebarState('collapsed');
    }
  };

  useEffect(() => {
    const handleResize = () => setIsLargeScreen(window.innerWidth > 1024 || (window.innerWidth > window.innerHeight));
    window.addEventListener('resize', handleResize);
    document.body.setAttribute('data-theme', currentTheme);
    document.documentElement.setAttribute('data-theme', currentTheme);
    // Push status-bar colors after theme CSS vars settle
    notifyThemeChanged();
    return () => window.removeEventListener('resize', handleResize);
  }, [currentTheme]);

  const [allowSidebarSpacerAnim, setAllowSidebarSpacerAnim] = useState(false);
  useEffect(() => {
    if (!sidebarInitialized) return;
    const raf = requestAnimationFrame(() => setAllowSidebarSpacerAnim(true));
    return () => cancelAnimationFrame(raf);
  }, [sidebarInitialized]);

  // Global Keyboard Shortcuts & Mono Command Events
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && e.shiftKey && key === 'p') {
        e.preventDefault();
        openPalette('>');
      } else if (mod && !e.shiftKey && key === 'p') {
        e.preventDefault();
        openPalette('');
      } else if (mod && e.shiftKey && key === 'o') {
        e.preventDefault();
        openPalette('@');
      } else if (mod && !e.shiftKey && key === 'g') {
        e.preventDefault();
        openPalette(':');
      } else if (mod && !e.shiftKey && key === 't') {
        e.preventDefault();
        openPalette('#');
      }
    };

    const onShowCommands = () => {
      usePaletteStore.setState({ isOpen: true, isQuickPick: false, query: '>' });
    };

    const onExecuteCommand = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.id) {
        void commands.executeCommand(detail.id, ...(detail.args || []));
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    window.addEventListener('mono:showCommands', onShowCommands);
    window.addEventListener('mono:executeCommand', onExecuteCommand);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
      window.removeEventListener('mono:showCommands', onShowCommands);
      window.removeEventListener('mono:executeCommand', onExecuteCommand);
    };
  }, [openPalette]);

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
    const scanAll = () => {
      if (document.visibilityState === 'hidden') return;
      void scanAllOpenTabsExternalChanges('watch');
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void scanAllOpenTabsExternalChanges('watch');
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
    <div className="ms-master-container" style={{ position: 'relative', display: 'flex', flexDirection: 'column', height: '100dvh', width: '100vw', overflow: 'hidden' }}>
      
      {/* OVERLAY DRAGGER: Sliding sidebar interactions via pointer events forwarded over the content overlay */}
      <AnimatePresence>
        {sidebarState === 'expanded' && !isLargeScreen && (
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
      {statusBarPosition === 'top' && <StatusBar role="primary" edge="top" />}
      {statusBarSplit === 'top' && <StatusBar role="split" edge="top" />}

      <div className="ms-workbench-body">
        {/* Left edge Status Bars (primary and/or split) */}
        {statusBarPosition === 'left' && <StatusBar role="primary" edge="left" />}
        {statusBarSplit === 'left' && <StatusBar role="split" edge="left" />}

        <div className="ms-editor-layout" onClick={closeMenu} style={{ position: 'relative' }}>
        
        {/* Pass drag configurations through to the Sidebar sub-tree component */}
        <Sidebar dragControls={dragControls} isLargeScreen={isLargeScreen} />

        <motion.div
          initial={false}
          animate={{ 
            width: sidebarState === 'hidden' ? 0 : (sidebarState === 'collapsed' ? 44 : (isLargeScreen ? SIDEBAR_WIDTH : 0)) 
          }}
          transition={allowSidebarSpacerAnim ? { type: 'spring', damping: 25, stiffness: 400, mass: 0.5 } : { duration: 0 }}
          style={{ flexShrink: 0, height: '100%' }}
        />

        <div className="content-area" style={{ position: 'relative', zIndex: 1 }} onClick={handleEditorClick}>
          {topBarPosition === 'top' && <TopBar position="top" />}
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
          <div className="ms-editor-stage">
            <article className="editor-view">
            {tabs.length > 0 ? (
              // Iterate in FIXED mount order (append-only). Tab-bar order / LRU
              // must never reshuffle these children — Monaco cannot survive DOM moves.
              (() => {
                const tabById = new Map(tabs.map(t => [t.id, t]));
                return editorMountOrderRef.current.map(id => {
                  const tab = tabById.get(id);
                  if (!tab) {
                    // Keep a keyed empty slot so later siblings never shift in the DOM
                    return <div key={id} style={{ display: 'none' }} />;
                  }

                  // LRU: outside cache → empty placeholder (same key, no Monaco).
                  // This prevents sibling editor DOM nodes from moving when a middle tab is evicted.
                  if (!mountedTabIds.has(id)) {
                    return <div key={tab.id} style={{ display: 'none' }} />;
                  }

                  return (
                    <div key={tab.id} style={{ display: activeTabId === tab.id ? 'block' : 'none', height: '100%', width: '100%' }}>
                      <PanelErrorBoundary
                        title={tab.title || tab.type}
                        onClose={() => useTabStore.getState().closeTab(tab.id)}
                      >
                        {/* Routing logic for tabs */}
                        {(() => {
                          // LAYER 1: Direct Content Injection (Legacy support)
                          if ((tab as any).content) {
                            return (tab as any).content;
                          }

                          // LAYER 1.5: Custom Previewer Registry (Images, PDFs, etc.)
                          if (tab.type !== 'fallback_text') {
                            const CustomPreviewer = customPreviewerRegistry.getPreviewerForExtension(tab.filePath || tab.id);
                            if (CustomPreviewer) {
                              const PreviewerComponent = CustomPreviewer.component;
                              return <PreviewerComponent tabId={tab.id} filePath={tab.filePath || tab.id} />;
                            }
                          }

                          // LAYER 2: Extension API & Core Registry (The Standard Way)
                          const resolveType = tab.type === 'fallback_text' ? 'code' : tab.type;
                          const RegisteredCustomView = tabRegistry.getTab(resolveType);
                          
                          if (RegisteredCustomView) {
                            return (
                               <RegisteredCustomView 
                                 {...((tab as any).props || {})}
                                 tabId={tab.id} 
                                 filePath={tab.filePath || tab.id} 
                                 tab={tab}
                                 extensionId={tab.filePath} 
                                 mode={resolveType === 'termis' ? 'fullscreen' : undefined} 
                               />
                            );
                          }

                          // LAYER 3: Ultimate Fallback if view isn't registered
                          return (
                            <div style={{ padding: '20px', color: 'var(--ms-text-faded)' }}>
                              ⚠️ No view registered for tab type: <b>{tab.type}</b>
                            </div>
                          );
                        })()}
                      </PanelErrorBoundary>
                    </div>
                  );
                });
              })()
            ) : (
              <StartPage />
            )}
            {children}
            </article>
            {termisIsOpen && termisLocation === 'bottom-floating' && <TermisPanel mode="panel" />}
          </div>
          {termisIsOpen && termisLocation === 'bottom' && <TermisPanel mode="panel" />}
          <QuickKeyboardBar />
          {topBarPosition === 'bottom' && <TopBar position="bottom" />}
        </div>
        {termisIsOpen && termisLocation === 'right' && <TermisPanel mode="panel" />}
      </div>

        {/* Right edge Status Bars (primary and/or split) */}
        {statusBarSplit === 'right' && <StatusBar role="split" edge="right" />}
        {statusBarPosition === 'right' && <StatusBar role="primary" edge="right" />}
      </div>
      
      <NotificationUI />

      {/* Bottom edge primary Status Bar */}
      {statusBarPosition === 'bottom' && <StatusBar role="primary" edge="bottom" />}

      <StatusHubModal />

      {(isOpen || isClosing) && items.length > 0 && (
        <ContextMenu
          items={items}
          isClosing={isClosing}
          origin={origin}
          style={{ position: 'fixed', top: position.y, left: position.x, zIndex: 999999 }}
        />
      )}
      <BrowserOverlay />
      <CommandPalette />
    </div>
  );
};