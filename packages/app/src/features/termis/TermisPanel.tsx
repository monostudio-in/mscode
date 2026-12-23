// src/features/termis/TermisPanel.tsx

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { haptic } from '@monostudio/editor';
import {
  isDockedLocation,
  useTermisStore,
  type TermisLocation,
} from './store/termisStore';
import { useTerminalStore } from './components/terminal/store/terminalStore';
import type { ExecMode } from './components/terminal';
import { applyTerminalPolicy, TERMINAL_CONFIG } from './components/terminal';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { OutputPanel } from './components/output/components/OutputPanel';
import { ProblemsPanel } from './components/problems/ProblemsPanel';
import { DebugConsoleView } from '@/features/debug/components/DebugConsoleView';
import { TerminalInstance } from './components/terminal/components/TerminalInstance';
import { terminalProcessRegistry } from './components/terminal/core/TerminalRegistry';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Select } from '@/ui/components/Select/Select';
import { rectToMenuAnchor, useMenuStore, type MenuItem } from '@/store/menuStore';
import { Modal } from '@/ui/components/Modal/Modal';
import { useTerminalOnboardingStore } from './components/terminal/onboarding/terminalOnboardingStore';
import { t, useLocale } from '@/core/l10n';
import { getZoomedViewportSize, readEffectiveElementScale } from '@/core/display/dpiScale';
import './TermisPanel.css';

const STATUS_COLOR: Record<string, string> = {
  initializing: '#888',
  ready:        '#4ec9b0',
  busy:         '#dcdcaa',
  exited:       '#888',
  error:        '#f44747',
};

const FLOATING_BTN_SIZE = 40;
const FLOATING_MARGIN = 10;
const FLOATING_POS_STORAGE_KEY = 'mscode.termis.floatingPos';

function clampFloatingPos(x: number, y: number): { x: number; y: number } {
  const viewport = getZoomedViewportSize();
  const maxX = Math.max(FLOATING_MARGIN, viewport.width - FLOATING_BTN_SIZE - FLOATING_MARGIN);
  const maxY = Math.max(FLOATING_MARGIN, viewport.height - FLOATING_BTN_SIZE - FLOATING_MARGIN);
  return {
    x: Math.min(Math.max(FLOATING_MARGIN, Math.round(x)), maxX),
    y: Math.min(Math.max(FLOATING_MARGIN, Math.round(y)), maxY),
  };
}

function loadFloatingPos(): { x: number; y: number } {
  try {
    const raw = localStorage.getItem(FLOATING_POS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
        return clampFloatingPos(parsed.x, parsed.y);
      }
    }
  } catch {
    // ignore storage errors
  }
  const viewport = getZoomedViewportSize();
  return clampFloatingPos(
    viewport.width - FLOATING_BTN_SIZE - 14,
    viewport.height - FLOATING_BTN_SIZE - 56,
  );
}

const TERMIS_FORCE_SELECT_HEADER_WIDTH = 260;
const TERMIS_FORCE_SELECT_MIN_TABS_WIDTH = 120;
const TERMIS_DEFAULT_REQUIRED_TABS_WIDTH = 310;

export const TermisPanel: React.FC<{ mode?: 'panel' | 'fullscreen' }> = ({ mode = 'panel' }) => {
  const locale = useLocale();
  const {
    isOpen,
    location,
    panelHeight,
    panelWidth,
    isMinimized,
    activeView,
    setActiveView,
    closePanel,
    setPanelHeight,
    setPanelWidth,
    minimizePanel,
    minimizePanelWithRestoreHeight,
    restorePanel,
    openTermis,
  } = useTermisStore();
  const panelRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const requiredTabsWidthRef = useRef<number>(TERMIS_DEFAULT_REQUIRED_TABS_WIDTH);
  const suppressTabClickRef = useRef<boolean>(false);
  const [headerWidth, setHeaderWidth] = useState(0);
  const [actionsWidth, setActionsWidth] = useState(0);
  const [requiredTabsWidth, setRequiredTabsWidth] = useState(TERMIS_DEFAULT_REQUIRED_TABS_WIDTH);
  const [isResizing, setIsResizing] = useState(false);
  const [isDragPreviewMinimized, setIsDragPreviewMinimized] = useState(false);
  const [floatingPos, setFloatingPos] = useState<{ x: number; y: number }>(() => loadFloatingPos());
  const [isDraggingFloating, setIsDraggingFloating] = useState(false);

  const {
    instances,
    activeId,
    setActive,
    removeInstance,
    renameInstance,
    requestSpawn,
    confirmExclusiveSpawn,
    isSwitchingMode,
  } = useTerminalStore();

  const openMenuDirect = useMenuStore(s => s.openMenuDirect);
  const workspacePath = useExplorerStore(s => s.workspacePath);
  const settings = useSettingsStore(s => s.settings);

  const minimizeMode = settings['termis.minimizeMode'] === 'floating' ? 'floating' : 'bar';
  const resizeControl = settings['termis.resizeControl'] === 'handle' ? 'handle' : 'header';
  const overflowTabsMode = settings['termis.onOverflowTabs'] === 'makeSelect' ? 'makeSelect' : 'keep';
  const isPanelMinimized = mode === 'panel' && isMinimized;
  const isMinimizedBar = isPanelMinimized && minimizeMode === 'bar';
  const isMinimizedFloating = isPanelMinimized && minimizeMode === 'floating';
  const isLeftDock = mode === 'panel' && location === 'left';
  const isRightDock = mode === 'panel' && location === 'right';
  const isSideDock = isLeftDock || isRightDock;
  const isTopDock = mode === 'panel' && location === 'top';
  const isBottomFloatingDock = mode === 'panel' && location === 'bottom-floating';
  // Left/right side docks always use dedicated thin edge resizer instead of header drag
  const isHeaderResizable = mode === 'panel' && !isPanelMinimized && !isSideDock && resizeControl === 'header';
  const effectiveMinimized = isPanelMinimized || isDragPreviewMinimized;

  // Keep runtime TERMINAL_CONFIG in sync with Settings → Terminal → Backend
  useEffect(() => {
    applyTerminalPolicy(settings);
  }, [settings]);

  // Reset cached natural tab width when locale or dock orientation changes
  useEffect(() => {
    requiredTabsWidthRef.current = isSideDock ? 230 : TERMIS_DEFAULT_REQUIRED_TABS_WIDTH;
    setRequiredTabsWidth(requiredTabsWidthRef.current);
  }, [locale, isSideDock]);

  // Track header, actions, and natural tab strip widths for overflow detection
  useEffect(() => {
    const headerEl = headerRef.current;
    const actionsEl = actionsRef.current;
    const measure = () => {
      if (headerEl) {
        const w = Math.round(headerEl.getBoundingClientRect().width);
        setHeaderWidth(prev => (prev === w ? prev : w));
      }
      if (actionsEl) {
        const aw = Math.round(actionsEl.getBoundingClientRect().width);
        setActionsWidth(prev => (prev === aw ? prev : aw));
      }
      const tabsEl = tabsRef.current;
      if (tabsEl && tabsEl.scrollWidth > 0) {
        const nat = Math.ceil(tabsEl.scrollWidth);
        if (Math.abs(nat - requiredTabsWidthRef.current) > 2) {
          requiredTabsWidthRef.current = nat;
          setRequiredTabsWidth(nat);
        }
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    if (headerEl) ro.observe(headerEl);
    if (actionsEl) ro.observe(actionsEl);
    if (tabsRef.current) ro.observe(tabsRef.current);
    return () => ro.disconnect();
  }, [mode, isOpen, location, isMinimized, activeView, overflowTabsMode]);

  // Keep draggable floating button within viewport bounds on resize / rotation
  useEffect(() => {
    const onResize = () => {
      setFloatingPos(prev => clampFloatingPos(prev.x, prev.y));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const exclusiveMode = TERMINAL_CONFIG.EXCLUSIVE_MODE;
  const defaultExecMode = TERMINAL_CONFIG.DEFAULT_EXEC_MODE;

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);

  // Exclusive-kill confirm
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmMsg, setConfirmMsg] = useState('');
  const [pendingMode, setPendingMode] = useState<ExecMode | null>(null);
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const onboardingCompleted = useTerminalOnboardingStore(s => s.completed);

  // First-time Terminal usage after fresh install: pop up non-ignorable backend chooser
  const isTerminalVisible =
    activeView === 'terminal' &&
    !isPanelMinimized &&
    (mode === 'fullscreen' || (isOpen && isDockedLocation(location)));

  useEffect(() => {
    if (!isTerminalVisible || onboardingCompleted) return;
    useTerminalOnboardingStore.getState().requireOnboarding((chosenMode) => {
      const store = useTerminalStore.getState();
      if (store.instances.length === 0) {
        const res = store.requestSpawn(chosenMode, {
          workingDir: useExplorerStore.getState().workspacePath || '/storage/emulated/0',
          title: 'Terminal',
        });
        if (res.ok) {
          useTermisStore.getState().setActiveView('terminal');
        }
      }
    });
  }, [isTerminalVisible, onboardingCompleted]);

  useEffect(() => {
    if (editingId && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [editingId]);

  const startDragResize = (
    e: React.PointerEvent<HTMLDivElement>,
    options: { requireThreshold: boolean; fromTabs?: boolean },
  ) => {
    if (mode !== 'panel' || isMinimized) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const handleEl = e.currentTarget;
    const activePointerId = e.pointerId;
    const scale = readEffectiveElementScale(panelRef.current);
    const rect = panelRef.current?.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const startHeight = rect && rect.height > 0 ? rect.height / scale : panelHeight;
    const startWidth = rect && rect.width > 0 ? rect.width / scale : panelWidth;
    const dockAtStart = location;
    const isVerticalDock = dockAtStart !== 'left' && dockAtStart !== 'right';
    const minimizeSnapThreshold = resizeControl === 'handle' ? 54 : 44;
    const tabsEl = tabsRef.current;
    const tabsCanScrollHoriz =
      Boolean(options.fromTabs && tabsEl && tabsEl.scrollWidth > tabsEl.clientWidth + 2);
    let rafId = 0;
    let activated = !options.requireThreshold;
    let dragMinimized = false;

    if (activated) {
      e.preventDefault();
      e.stopPropagation();
      try {
        handleEl.setPointerCapture?.(activePointerId);
      } catch {
        /* ignore unsupported pointer capture */
      }
      setIsResizing(true);
    }

    const scheduleResizeNotify = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        window.dispatchEvent(new Event('resize'));
      });
    };

    const preventTouchScroll = (ev: TouchEvent) => {
      if (activated && ev.cancelable) ev.preventDefault();
    };

    const cleanupListeners = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('touchmove', preventTouchScroll);
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== activePointerId) return;
      const dx = (ev.clientX - startX) / scale;
      const dy = (ev.clientY - startY) / scale;
      if (!activated) {
        if (Math.hypot(dx, dy) < 5) return;
        // If user swiped horizontally on overflowing tabs, let tab strip scroll instead of resizing
        if (tabsCanScrollHoriz && Math.abs(dx) > Math.abs(dy)) {
          cleanupListeners();
          return;
        }
        activated = true;
        suppressTabClickRef.current = true;
        try {
          handleEl.setPointerCapture?.(activePointerId);
        } catch {
          /* ignore */
        }
        setIsResizing(true);
      }
      if (ev.cancelable) ev.preventDefault();
      if (dockAtStart === 'right') {
        setPanelWidth(startWidth - dx);
      } else if (dockAtStart === 'left') {
        setPanelWidth(startWidth + dx);
      } else if (isVerticalDock) {
        const rawHeight = dockAtStart === 'top' ? startHeight + dy : startHeight - dy;
        const hitMin = rawHeight <= minimizeSnapThreshold;
        dragMinimized = hitMin;
        setIsDragPreviewMinimized(hitMin);
        setPanelHeight(hitMin ? 36 : rawHeight);
      }
      scheduleResizeNotify();
    };

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== activePointerId) return;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (activated) {
        try {
          handleEl.releasePointerCapture?.(activePointerId);
        } catch {
          /* ignore */
        }
        setIsResizing(false);
        setIsDragPreviewMinimized(false);
        if (dragMinimized) {
          minimizePanelWithRestoreHeight(startHeight);
        }
        window.dispatchEvent(new Event('resize'));
        window.setTimeout(() => {
          suppressTabClickRef.current = false;
        }, 80);
      }
      cleanupListeners();
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('touchmove', preventTouchScroll, { passive: false });
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    startDragResize(e, { requireThreshold: false });
  };

  const handleHeaderResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isHeaderResizable) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, option, .ms-select-container, .ms-panel-actions')) {
      return;
    }
    const fromTabs = Boolean(target?.closest('.ms-panel-tabs, .ms-panel-tab'));
    startDragResize(e, { requireThreshold: true, fromTabs });
  };

  const handleFloatingPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const originX = floatingPos.x;
    const originY = floatingPos.y;
    let moved = false;
    let latestPos = { x: originX, y: originY };

    const scale = readEffectiveElementScale(panelRef.current);
    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / scale;
      const dy = (ev.clientY - startY) / scale;
      if (!moved && Math.hypot(dx, dy) > 6) {
        moved = true;
        setIsDraggingFloating(true);
      }
      if (moved) {
        latestPos = clampFloatingPos(originX + dx, originY + dy);
        setFloatingPos(latestPos);
      }
    };

    const cleanup = () => {
      setIsDraggingFloating(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };

    const onUp = () => {
      cleanup();
      if (moved) {
        try {
          localStorage.setItem(FLOATING_POS_STORAGE_KEY, JSON.stringify(latestPos));
        } catch {
          // ignore storage errors
        }
      } else {
        haptic('soft');
        restorePanel();
      }
    };

    const onCancel = () => {
      cleanup();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  if (mode === 'panel' && (!isOpen || !isDockedLocation(location))) return null;

  const spawnOpts = () => ({
    workingDir: workspacePath || '/storage/emulated/0',
    title: 'Terminal',
  });

  /** Picker result → exclusive plan → spawn or confirm. */
  const openNewTerminal = async (execMode: ExecMode) => {
    if (isSwitchingMode) {
      setStatusToast('Cleaning up other sessions… please wait.');
      return;
    }

    const result = requestSpawn(execMode, spawnOpts());

    if (result.blocked) {
      setStatusToast(result.blocked);
      return;
    }

    if (result.ok && result.id) {
      setActiveView('terminal');
      return;
    }

    const plan = result.plan;
    if (plan && plan.toKill.length > 0) {
      if (plan.needsConfirm) {
        setPendingMode(execMode);
        setConfirmMsg(plan.confirmMessage);
        setConfirmOpen(true);
        return;
      }
      // Auto-kill without confirm (idle + SKIP_CONFIRM_IF_IDLE)
      setStatusToast('Closing other sessions…');
      const r = await confirmExclusiveSpawn(execMode, spawnOpts());
      setStatusToast(r.ok ? null : r.error || null);
      if (r.ok) setActiveView('terminal');
      return;
    }

    if (result.blocked) setStatusToast(result.blocked);
  };

  const handleConfirmYes = async () => {
    setConfirmOpen(false);
    if (!pendingMode) return;
    setStatusToast('Closing other sessions…');
    const r = await confirmExclusiveSpawn(pendingMode, spawnOpts());
    setPendingMode(null);
    setStatusToast(r.ok ? null : r.error || null);
    if (r.ok) setActiveView('terminal');
  };

  const handleConfirmNo = () => {
    setConfirmOpen(false);
    setPendingMode(null);
    // User stays on picker conceptually — menu already closed; they can press + again
  };

  /** Spawn using Settings → Default Terminal Backend (no picker). */
  const handleNewTerminal = () => {
    useTerminalOnboardingStore.getState().requireOnboarding((chosenMode) => {
      void openNewTerminal(chosenMode);
    });
  };

  /**
   * + button behaviour:
   *  - exclusiveMode ON  → spawn defaultExecMode directly (no menu)
   *  - exclusiveMode OFF → show Native / PRoot picker (both allowed side-by-side)
   */
  const handlePlusClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    haptic('soft');
    if (isSwitchingMode) {
      setStatusToast('Cleaning up other sessions… please wait.');
      return;
    }

    if (!useTerminalOnboardingStore.getState().completed) {
      useTerminalOnboardingStore.getState().requireOnboarding((chosenMode) => {
        void openNewTerminal(chosenMode);
      });
      return;
    }

    // Exclusive: one backend only — just open the configured default
    if (exclusiveMode) {
      void openNewTerminal(defaultExecMode);
      return;
    }

    // Both allowed → show picker
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = Math.round(rect.left);
    const y = Math.round(rect.top);

    const items: MenuItem[] = [
      {
        id: 'termis.new.native',
        label: 'Android bionic',
        description: 'Native shell',
        icon: 'terminal',
        onClick: () => { void openNewTerminal('native'); },
      },
      {
        id: 'termis.new.proot',
        label: 'Linux proot',
        description: 'Alpine (network rootfs)',
        icon: 'server',
        onClick: () => { void openNewTerminal('proot'); },
      },
    ];

    openMenuDirect(x, y, items, 'top-left', {
      keepFocus: true,
      anchorRect: rectToMenuAnchor(rect),
    });
  };

  const handleDockPositionClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    haptic('soft');

    const currentLoc: TermisLocation = mode === 'fullscreen' ? 'tab' : location;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const openUpward = rect.bottom > window.innerHeight * 0.58;
    const x = Math.max(8, Math.round(rect.right - 220));
    const y = openUpward
      ? Math.max(12, Math.round(rect.top - 220))
      : Math.round(rect.bottom + 4);

    const selectDock = (target: TermisLocation) => {
      haptic('soft');
      openTermis(activeView, target);
    };

    const items: MenuItem[] = [
      {
        id: 'termis.dock.tab',
        label: t('Editor Tab'),
        description: currentLoc === 'tab' ? t('Active') : t('Full tab view'),
        icon: currentLoc === 'tab' ? 'check' : 'screen-full',
        onClick: () => selectDock('tab'),
      },
      {
        id: 'termis.dock.bottom-floating',
        label: t('Bottom Floating'),
        description: currentLoc === 'bottom-floating' ? t('Active') : t('Overlay over editor'),
        icon: currentLoc === 'bottom-floating' ? 'check' : 'window',
        onClick: () => selectDock('bottom-floating'),
      },
      {
        id: 'termis.dock.bottom',
        label: t('Bottom Docked'),
        description: currentLoc === 'bottom' ? t('Active') : t('Resizes editor (space)'),
        icon: currentLoc === 'bottom' ? 'check' : 'layout-panel',
        onClick: () => selectDock('bottom'),
      },
      {
        id: 'termis.dock.top',
        label: t('Top Docked'),
        description: currentLoc === 'top' ? t('Active') : t('Bottom resizer, resizes editor'),
        icon: currentLoc === 'top' ? 'check' : 'arrow-up',
        onClick: () => selectDock('top'),
      },
      {
        id: 'termis.dock.left',
        label: t('Left Side Panel'),
        description: currentLoc === 'left' ? t('Active') : t('IDE left, left-right resize'),
        icon: currentLoc === 'left' ? 'check' : 'layout-sidebar-left',
        onClick: () => selectDock('left'),
      },
      {
        id: 'termis.dock.right',
        label: t('Right Side Panel'),
        description: currentLoc === 'right' ? t('Active') : t('IDE right, left-right resize'),
        icon: currentLoc === 'right' ? 'check' : 'layout-sidebar-right',
        onClick: () => selectDock('right'),
      },
    ];

    openMenuDirect(x, y, items, openUpward ? 'bottom-right' : 'top-right', {
      keepFocus: true,
      anchorRect: rectToMenuAnchor(rect),
    });
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    haptic('soft');
    if (!activeId) return;
    terminalProcessRegistry.get(activeId)?.clear?.();
  };

  const startRename = (id: string, current: string) => {
    setEditingId(id);
    setEditTitle(current);
  };

  const commitRename = () => {
    if (editingId) {
      renameInstance(editingId, editTitle);
      setEditingId(null);
    }
  };

  const cancelRename = () => setEditingId(null);

  const floatingIconName =
    activeView === 'problems'
      ? 'error'
      : activeView === 'output'
        ? 'output'
        : activeView === 'debug-console'
          ? 'debug-console'
          : 'terminal';

  const collapseIcon = isTopDock
    ? effectiveMinimized
      ? 'chevron-down'
      : 'chevron-up'
    : isLeftDock
      ? effectiveMinimized
        ? 'chevron-right'
        : 'chevron-left'
      : isRightDock
        ? effectiveMinimized
          ? 'chevron-left'
          : 'chevron-right'
        : effectiveMinimized
          ? 'chevron-up'
          : 'chevron-down';

  const panelStyle: React.CSSProperties | undefined =
    mode === 'fullscreen'
      ? { height: '100%' }
      : isSideDock
        ? isMinimizedFloating
          ? { width: 0, height: '100%' }
          : isMinimizedBar
            ? { height: '100%' }
            : { width: panelWidth, height: '100%' }
        : isMinimizedFloating
          ? { height: 0 }
          : isMinimizedBar
            ? undefined
            : { height: panelHeight };

  const dockClass = mode === 'panel' ? ` dock-${location}` : '';

  const showDedicatedResizer =
    mode === 'panel' && !isPanelMinimized && (isSideDock || resizeControl === 'handle');
  const showEdgeResizer = mode === 'panel' && !isPanelMinimized;

  const resizerElement = showDedicatedResizer ? (
    <div
      className={`ms-panel-resizer${isLeftDock ? ' is-vertical is-right-edge' : isRightDock ? ' is-vertical' : isTopDock ? ' is-bottom' : ' is-top'}`}
      role="separator"
      aria-orientation={isSideDock ? 'vertical' : 'horizontal'}
      aria-label="Resize Termis panel"
      onPointerDown={handleResizePointerDown}
    >
      <span className="ms-panel-resizer-grip" aria-hidden="true" />
    </div>
  ) : null;

  const edgeResizerElement = showEdgeResizer ? (
    <div
      className={`ms-panel-edge-resizer${
        isLeftDock
          ? ' is-right-edge'
          : isRightDock
            ? ' is-left-edge'
            : isTopDock
              ? ' is-bottom-edge'
              : ' is-top-edge'
      }`}
      role="separator"
      aria-orientation={isSideDock ? 'vertical' : 'horizontal'}
      aria-label="Resize Termis panel edge"
      onPointerDown={handleResizePointerDown}
    />
  ) : null;

  const availableTabsWidth =
    headerWidth > 0 ? Math.max(0, headerWidth - actionsWidth - 18) : 0;
  const isVeryNarrowHeader =
    mode === 'panel' &&
    ((headerWidth > 0 &&
      (headerWidth < TERMIS_FORCE_SELECT_HEADER_WIDTH ||
        availableTabsWidth < TERMIS_FORCE_SELECT_MIN_TABS_WIDTH)) ||
      (headerWidth === 0 && isSideDock));
  const isTabsOverflowing =
    headerWidth > 0 && availableTabsWidth + 2 < requiredTabsWidth;
  const isCompactHeader =
    mode === 'panel' &&
    (isVeryNarrowHeader || (overflowTabsMode === 'makeSelect' && isTabsOverflowing));

  const switchView = (nextView: 'terminal' | 'output' | 'problems' | 'debug-console') => {
    haptic('soft');
    if (nextView === 'terminal' && instances.length === 0) handleNewTerminal();
    if (isMinimizedBar) {
      restorePanel(nextView);
    } else {
      setActiveView(nextView);
    }
  };

  return (
    <>
      <div
        ref={panelRef}
        className={`ms-termis-panel ${mode}${dockClass}${isResizing ? ' is-resizing' : ''}${isMinimizedBar ? ' is-minimized-bar' : ''}${isMinimizedFloating ? ' is-minimized-floating' : ''}${isDragPreviewMinimized ? ' is-drag-minimized' : ''}`}
        style={panelStyle}
      >
        {!isTopDock && !isLeftDock && resizerElement}
        {edgeResizerElement}

        {isSideDock && isMinimizedBar ? (
          <div
            className="ms-panel-right-minimized-rail"
            data-mono-keep-focus="true"
            title="Click to restore Termis"
            onMouseDown={e => e.preventDefault()}
            onPointerDown={e => {
              if (e.pointerType !== 'touch') e.preventDefault();
            }}
            onClick={() => {
              haptic('soft');
              restorePanel();
            }}
          >
            <button
              type="button"
              className="ms-panel-right-rail-btn"
              title="Restore Termis"
              aria-label="Restore Termis"
              onClick={e => {
                e.stopPropagation();
                haptic('soft');
                restorePanel();
              }}
            >
              <Icon name={isLeftDock ? 'chevron-right' : 'chevron-left'} size={15} />
            </button>
            <div className="ms-panel-right-rail-label">
              <Icon name={floatingIconName} size={14} />
              <span>TERMIS</span>
            </div>
            <div className="ms-panel-right-rail-footer">
              <button
                type="button"
                className="ms-panel-right-rail-btn"
                title="Close Panel"
                onClick={e => {
                  e.stopPropagation();
                  haptic('soft');
                  closePanel();
                }}
              >
                <Icon name="close" size={13} />
              </button>
            </div>
          </div>
        ) : null}

        <div
          className={`ms-panel-content${isTopDock && !isMinimizedBar ? ' is-top-dock-content' : ''}`}
          style={isSideDock && isMinimizedBar ? { display: 'none' } : undefined}
        >
          <div
            ref={headerRef}
            className={`ms-panel-header${isMinimizedBar ? ' is-minimized' : ''}${isBottomFloatingDock ? ' is-floating-dock' : ''}${isHeaderResizable ? ' is-header-resizable' : ''}${isTopDock && !isMinimizedBar ? ' is-top-bottom-header' : ''}`}
            data-mono-keep-focus="true"
            title={
              isMinimizedBar
                ? 'Click anywhere to restore Termis'
                : isHeaderResizable
                  ? 'Drag header to resize Termis'
                  : undefined
            }
            onMouseDown={e => {
              const target = e.target as HTMLElement | null;
              if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
                return;
              }
              e.preventDefault();
            }}
            onPointerDown={e => {
              if (e.pointerType !== 'touch') {
                const target = e.target as HTMLElement | null;
                if (!(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'))) {
                  e.preventDefault();
                }
              }
              handleHeaderResizePointerDown(e);
            }}
            onClick={
              isMinimizedBar
                ? () => {
                    haptic('soft');
                    restorePanel();
                  }
                : undefined
            }
          >
            {isCompactHeader ? (
              <div className="ms-panel-header-select" onClick={e => e.stopPropagation()}>
                <Select
                  value={activeView}
                  onChange={val => switchView(val as 'terminal' | 'output' | 'problems' | 'debug-console')}
                  placement="bottom"
                  options={[
                    { value: 'terminal', label: 'TERMINAL' },
                    { value: 'output', label: 'OUTPUT' },
                    { value: 'problems', label: 'PROBLEMS' },
                    { value: 'debug-console', label: 'DEBUG CONSOLE' },
                  ]}
                />
              </div>
            ) : (
              <div ref={tabsRef} className="ms-panel-tabs">
                <div
                  className={`ms-panel-tab ${activeView === 'problems' ? 'active' : ''}`}
                  onClick={e => {
                    e.stopPropagation();
                    if (suppressTabClickRef.current) return;
                    switchView('problems');
                  }}
                >
                  PROBLEMS
                </div>
                <div
                  className={`ms-panel-tab ${activeView === 'output' ? 'active' : ''}`}
                  onClick={e => {
                    e.stopPropagation();
                    if (suppressTabClickRef.current) return;
                    switchView('output');
                  }}
                >
                  OUTPUT
                </div>
                <div
                  className={`ms-panel-tab ${activeView === 'debug-console' ? 'active' : ''}`}
                  onClick={e => {
                    e.stopPropagation();
                    if (suppressTabClickRef.current) return;
                    switchView('debug-console');
                  }}
                >
                  DEBUG CONSOLE
                </div>
                <div
                  className={`ms-panel-tab ${activeView === 'terminal' ? 'active' : ''}`}
                  onClick={e => {
                    e.stopPropagation();
                    if (suppressTabClickRef.current) return;
                    switchView('terminal');
                  }}
                >
                  TERMINAL
                </div>
              </div>
            )}

            <div ref={actionsRef} className="ms-panel-actions">
              {activeView === 'terminal' && !isMinimizedBar && (
                <>
                  <button
                    type="button"
                    title={
                      exclusiveMode
                        ? `New Terminal (${defaultExecMode === 'proot' ? 'Linux proot' : 'Android bionic'})`
                        : 'New Terminal — choose backend'
                    }
                    disabled={isSwitchingMode}
                    onClick={handlePlusClick}
                  >
                    <Icon name="add" size={14} />
                  </button>
                  <button type="button" title="Clear Terminal" onClick={handleClear}>
                    <Icon name="clear-all" size={14} />
                  </button>
                </>
              )}

              {!isMinimizedBar && (
                <button
                  type="button"
                  title={mode === 'panel' ? 'Change Termis Dock Position' : 'Dock Termis (Bottom / Top / Right)'}
                  aria-label="Change Termis Dock Position"
                  onClick={handleDockPositionClick}
                >
                  <Icon name="layout-panel" size={14} />
                </button>
              )}

              {activeView === 'terminal' && !isMinimizedBar && (
                <button
                  type="button"
                  title="Toggle Terminal Sidebar"
                  onClick={e => {
                    e.stopPropagation();
                    haptic('soft');
                    setIsSidebarOpen(!isSidebarOpen);
                  }}
                >
                  <Icon name="menu" size={14} />
                </button>
              )}

              {mode === 'panel' && (
                <>
                  <button
                    type="button"
                    className="ms-panel-collapse-btn"
                    title={effectiveMinimized ? 'Restore Termis' : 'Collapse Termis'}
                    aria-label={effectiveMinimized ? 'Restore Termis' : 'Collapse Termis'}
                    onClick={e => {
                      e.stopPropagation();
                      haptic('soft');
                      if (isMinimized) {
                        restorePanel();
                      } else {
                        minimizePanel();
                      }
                    }}
                  >
                    <Icon name={collapseIcon} size={15} />
                  </button>
                  <button
                    type="button"
                    title="Close Panel"
                    onClick={e => {
                      e.stopPropagation();
                      haptic('soft');
                      closePanel();
                    }}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </>
              )}
            </div>
          </div>

          {!isPanelMinimized && (isSwitchingMode || statusToast) && (
            <div className="ms-termis-status-bar">
              {isSwitchingMode ? 'Cleaning up…' : statusToast}
              {statusToast && !isSwitchingMode && (
                <button
                  type="button"
                  onClick={() => {
                    haptic('soft');
                    setStatusToast(null);
                  }}
                >
                  <Icon name="close" size={12} />
                </button>
              )}
            </div>
          )}

          <div className="ms-panel-body" style={isPanelMinimized ? { display: 'none' } : undefined}>
            <div
              style={{
                display: activeView === 'terminal' ? 'flex' : 'none',
                width: '100%',
                height: '100%',
              }}
            >
              <div
                className="ms-terminal-instances-container"
                style={{ flexGrow: 1, position: 'relative' }}
              >
                {instances.length === 0 && (
                  <EmptyTerminalState
                    onNew={() => {
                      haptic('soft');
                      handleNewTerminal();
                    }}
                  />
                )}
                {instances.map(inst => (
                  <TerminalInstance
                    key={inst.id}
                    terminalId={inst.id}
                    isActive={inst.id === activeId}
                  />
                ))}
              </div>

              {isSidebarOpen && instances.length > 0 && (
                <div className="ms-terminal-inner-sidebar">
                  {instances.map(inst => {
                    const badge = inst.execMode === 'proot' ? 'linux' : 'native';
                    const isEditing = editingId === inst.id;
                    return (
                      <div
                        key={inst.id}
                        className={`ms-terminal-sidebar-item ${inst.id === activeId ? 'active' : ''}`}
                        onClick={() => {
                          if (!isEditing) {
                            haptic('soft');
                            setActive(inst.id);
                          }
                        }}
                      >
                        <div className="ms-terminal-sidebar-item-left">
                          <div
                            className="ms-terminal-status-dot"
                            style={{ backgroundColor: STATUS_COLOR[inst.status] ?? '#888' }}
                          />
                          <Icon name="terminal" size={14} />
                          <div className="ms-terminal-sidebar-title-block">
                            {isEditing ? (
                              <input
                                ref={renameInputRef}
                                className="ms-terminal-rename-input"
                                value={editTitle}
                                onChange={e => setEditTitle(e.target.value)}
                                onClick={e => e.stopPropagation()}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    commitRename();
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    cancelRename();
                                  }
                                }}
                                onBlur={commitRename}
                              />
                            ) : (
                              <span
                                className="ms-terminal-sidebar-title"
                                title="Double-click to rename"
                                onDoubleClick={e => {
                                  e.stopPropagation();
                                  startRename(inst.id, inst.title);
                                }}
                              >
                                {inst.title}
                              </span>
                            )}
                            <span className="ms-terminal-runtime-badge">{badge}</span>
                          </div>
                        </div>
                        <div className="ms-terminal-sidebar-item-actions">
                          <button
                            type="button"
                            title="Close"
                            onClick={e => {
                              e.stopPropagation();
                              haptic('soft');
                              removeInstance(inst.id);
                            }}
                          >
                            <Icon name="close" size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {activeView === 'output' && <OutputPanel />}
            {activeView === 'problems' && <ProblemsPanel />}
            {activeView === 'debug-console' && <DebugConsoleView />}
          </div>
        </div>

        {(isTopDock || isLeftDock) && resizerElement}

        <Modal
          isOpen={confirmOpen}
          title="Switch terminal type"
          iconName="warning"
          onClose={handleConfirmNo}
          footerActions={
            <>
              <button type="button" className="ms-termis-modal-btn secondary" onClick={handleConfirmNo}>
                Cancel
              </button>
              <button type="button" className="ms-termis-modal-btn primary" onClick={() => { void handleConfirmYes(); }}>
                Continue
              </button>
            </>
          }
        >
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--ms-text-main)' }}>
            {confirmMsg}
          </p>
        </Modal>
      </div>

      {isMinimizedFloating &&
        typeof document !== 'undefined' &&
        createPortal(
          <button
            type="button"
            data-mono-keep-focus="true"
            className={`ms-termis-floating-btn${isDraggingFloating ? ' is-dragging' : ''}`}
            style={{
              left: `${floatingPos.x}px`,
              top: `${floatingPos.y}px`,
            }}
            title="Restore Termis (drag to move)"
            aria-label="Restore Termis"
            onMouseDown={e => e.preventDefault()}
            onPointerDown={handleFloatingPointerDown}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                haptic('soft');
                restorePanel();
              }
            }}
          >
            <Icon name={floatingIconName} size={18} />
          </button>,
          document.body,
        )}
    </>
  );
};

const EmptyTerminalState: React.FC<{ onNew: () => void }> = ({ onNew }) => (
  <div className="ms-empty-terminal">
    <Icon name="terminal" size={32} color="var(--ms-text-faded)" />
    <span>No terminal sessions</span>
    <button type="button" onClick={onNew}>
      New Terminal
    </button>
  </div>
);
