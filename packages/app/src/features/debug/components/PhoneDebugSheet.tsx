// src/features/debug/components/PhoneDebugSheet.tsx
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { haptic } from '@monostudio/editor';
import {
  useDebugStore,
  type DebugPanelLocation,
  type PhoneDebugSheetTab,
} from '@/core/debug';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useBackButtonStore } from '@/store/backButtonStore';
import { rectToMenuAnchor, useMenuStore, type MenuItem } from '@/store/menuStore';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Select } from '@/ui/components/Select/Select';
import { VariablesSection } from './VariablesSection';
import { WatchSection } from './WatchSection';
import { CallStackSection } from './CallStackSection';
import { BreakpointsSection } from './BreakpointsSection';
import { DebugConsoleView } from './DebugConsoleView';
import { t, useLocale } from '@/core/l10n';
import { getZoomedViewportSize, readConfiguredDpiFactor } from '@/core/display/dpiScale';

const FLOATING_BTN_SIZE = 40;
const FLOATING_MARGIN = 10;
const DEBUG_FLOATING_POS_KEY = 'mscode.debug.floatingPos';

function clampFloatingPos(x: number, y: number): { x: number; y: number } {
  if (typeof window === 'undefined') return { x: 20, y: 20 };
  const viewport = getZoomedViewportSize();
  const maxX = Math.max(FLOATING_MARGIN, viewport.width - FLOATING_BTN_SIZE - FLOATING_MARGIN);
  const maxY = Math.max(FLOATING_MARGIN, viewport.height - FLOATING_BTN_SIZE - FLOATING_MARGIN);
  return {
    x: Math.min(Math.max(FLOATING_MARGIN, Math.round(x)), maxX),
    y: Math.min(Math.max(FLOATING_MARGIN, Math.round(y)), maxY),
  };
}

function loadFloatingPos(): { x: number; y: number } {
  if (typeof window === 'undefined') return { x: 20, y: 20 };
  try {
    const raw = localStorage.getItem(DEBUG_FLOATING_POS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
        return clampFloatingPos(parsed.x, parsed.y);
      }
    }
  } catch {
    /* ignore */
  }
  const viewport = getZoomedViewportSize();
  return clampFloatingPos(
    14,
    viewport.height - FLOATING_BTN_SIZE - 56,
  );
}

interface PhoneDebugSheetProps {
  dockSlot?: DebugPanelLocation;
}

const DEBUG_FORCE_SELECT_HEADER_WIDTH = 260;
const DEBUG_FORCE_SELECT_MIN_TABS_WIDTH = 120;
const DEBUG_DEFAULT_REQUIRED_TABS_WIDTH = 365;

export const PhoneDebugSheet: React.FC<PhoneDebugSheetProps> = ({ dockSlot }) => {
  const locale = useLocale();
  const inDebugMode = useDebugStore((s) => s.inDebugMode);
  const snap = useDebugStore((s) => s.phoneSheetSnap);
  const tab = useDebugStore((s) => s.phoneSheetTab);
  const location = useDebugStore((s) => s.panelLocation);
  const panelHeight = useDebugStore((s) => s.panelHeight);
  const panelWidth = useDebugStore((s) => s.panelWidth);
  const isMinimized = useDebugStore((s) => s.isPanelMinimized);
  const setTab = useDebugStore((s) => s.setPhoneSheetTab);
  const setPanelLocation = useDebugStore((s) => s.setPanelLocation);
  const setPanelHeight = useDebugStore((s) => s.setPanelHeight);
  const setPanelWidth = useDebugStore((s) => s.setPanelWidth);
  const minimizePanel = useDebugStore((s) => s.minimizePanel);
  const minimizePanelWithRestoreHeight = useDebugStore((s) => s.minimizePanelWithRestoreHeight);
  const restorePanel = useDebugStore((s) => s.restorePanel);
  const closePanel = useDebugStore((s) => s.closePanel);

  const settings = useSettingsStore((s) => s.settings);
  const openMenuDirect = useMenuStore((s) => s.openMenuDirect);

  const panelRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const requiredTabsWidthRef = useRef<number>(DEBUG_DEFAULT_REQUIRED_TABS_WIDTH);
  const suppressTabClickRef = useRef<boolean>(false);
  const [headerWidth, setHeaderWidth] = useState(0);
  const [actionsWidth, setActionsWidth] = useState(0);
  const [requiredTabsWidth, setRequiredTabsWidth] = useState(DEBUG_DEFAULT_REQUIRED_TABS_WIDTH);
  const [isResizing, setIsResizing] = useState(false);
  const [isDragPreviewMinimized, setIsDragPreviewMinimized] = useState(false);
  const [floatingPos, setFloatingPos] = useState<{ x: number; y: number }>(() => loadFloatingPos());
  const [isDraggingFloating, setIsDraggingFloating] = useState(false);

  const minimizeMode = settings['debug.panel.minimizeMode'] === 'floating' ? 'floating' : 'bar';
  const resizeControl = settings['debug.panel.resizeControl'] === 'handle' ? 'handle' : 'header';
  const overflowTabsMode = settings['debug.panel.onOverflowTabs'] === 'makeSelect' ? 'makeSelect' : 'keep';

  const matchesSlot = !dockSlot || dockSlot === location;
  const isVisible = inDebugMode && snap !== 'closed' && matchesSlot;

  const isMinimizedEffective = isMinimized || snap === 'collapsed';
  const isMinimizedBar = isMinimizedEffective && minimizeMode === 'bar';
  const isMinimizedFloating = isMinimizedEffective && minimizeMode === 'floating';

  const isLeftDock = location === 'left';
  const isRightDock = location === 'right';
  const isSideDock = isLeftDock || isRightDock;
  const isTopDock = location === 'top';
  const isBottomFloatingDock = location === 'bottom-floating';
  // Left/right side docks always use dedicated thin edge resizer instead of header drag
  const isHeaderResizable = !isMinimizedEffective && !isSideDock && resizeControl === 'header';
  const effectiveMinimized = isMinimizedEffective || isDragPreviewMinimized;

  useEffect(() => {
    if (!isVisible || isMinimizedEffective) return;
    const handlerId = 'phone-debug-sheet-dismiss';
    useBackButtonStore.getState().push(handlerId, () => {
      minimizePanel();
      return true;
    });
    return () => {
      useBackButtonStore.getState().remove(handlerId);
    };
  }, [isVisible, isMinimizedEffective, minimizePanel]);

  useEffect(() => {
    requiredTabsWidthRef.current = isSideDock ? 215 : DEBUG_DEFAULT_REQUIRED_TABS_WIDTH;
    setRequiredTabsWidth(requiredTabsWidthRef.current);
  }, [locale, isSideDock]);

  useEffect(() => {
    if (!isVisible) return;
    const headerEl = headerRef.current;
    const actionsEl = actionsRef.current;
    const measure = () => {
      if (headerEl) {
        const w = Math.round(headerEl.getBoundingClientRect().width);
        setHeaderWidth((prev) => (prev === w ? prev : w));
      }
      if (actionsEl) {
        const aw = Math.round(actionsEl.getBoundingClientRect().width);
        setActionsWidth((prev) => (prev === aw ? prev : aw));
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
  }, [isVisible, location, isMinimizedEffective, tab, overflowTabsMode]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      setFloatingPos((prev) => clampFloatingPos(prev.x, prev.y));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  if (!isVisible) return null;

  const startDragResize = (
    e: React.PointerEvent<HTMLDivElement>,
    options: { requireThreshold: boolean; fromTabs?: boolean },
  ) => {
    if (isMinimizedEffective) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const handleEl = e.currentTarget;
    const activePointerId = e.pointerId;
    const rect = panelRef.current?.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const startHeight = rect && rect.height > 0 ? rect.height : panelHeight;
    const startWidth = rect && rect.width > 0 ? rect.width : panelWidth;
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
      const scale = readConfiguredDpiFactor();
      const dx = (ev.clientX - startX) / scale;
      const dy = (ev.clientY - startY) / scale;
      if (!activated) {
        if (Math.hypot(dx, dy) < 5) return;
        // Let horizontal swipe on overflowing tabs scroll naturally instead of resizing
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
    if (target?.closest('input, textarea, select, option, .ms-select-container, .ms-debug-sheet-actions')) {
      return;
    }
    const fromTabs = Boolean(target?.closest('.ms-debug-sheet-tabs, .ms-debug-sheet-tab'));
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

    const onMove = (ev: PointerEvent) => {
      const scale = readConfiguredDpiFactor();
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
          localStorage.setItem(DEBUG_FLOATING_POS_KEY, JSON.stringify(latestPos));
        } catch {
          /* ignore */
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

  const handleDockPositionClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    haptic('soft');

    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const openUpward = rect.bottom > window.innerHeight * 0.58;
    const x = Math.max(8, Math.round(rect.right - 220));
    const y = openUpward
      ? Math.max(12, Math.round(rect.top - 200))
      : Math.round(rect.bottom + 4);

    const selectDock = (target: DebugPanelLocation) => {
      haptic('soft');
      setPanelLocation(target, false);
      if (isMinimizedEffective) {
        restorePanel();
      }
    };

    const items: MenuItem[] = [
      {
        id: 'debug.dock.bottom-floating',
        label: t('Bottom Floating'),
        description: location === 'bottom-floating' ? t('Active') : t('Overlay over editor'),
        icon: location === 'bottom-floating' ? 'check' : 'window',
        onClick: () => selectDock('bottom-floating'),
      },
      {
        id: 'debug.dock.bottom',
        label: t('Bottom Docked'),
        description: location === 'bottom' ? t('Active') : t('Resizes editor (default)'),
        icon: location === 'bottom' ? 'check' : 'layout-panel',
        onClick: () => selectDock('bottom'),
      },
      {
        id: 'debug.dock.top',
        label: t('Top Docked'),
        description: location === 'top' ? t('Active') : t('Bottom resizer, resizes editor'),
        icon: location === 'top' ? 'check' : 'arrow-up',
        onClick: () => selectDock('top'),
      },
      {
        id: 'debug.dock.left',
        label: t('Left Side Panel'),
        description: location === 'left' ? t('Active') : t('IDE left, left-right resize'),
        icon: location === 'left' ? 'check' : 'layout-sidebar-left',
        onClick: () => selectDock('left'),
      },
      {
        id: 'debug.dock.right',
        label: t('Right Side Panel'),
        description: location === 'right' ? t('Active') : t('IDE right, left-right resize'),
        icon: location === 'right' ? 'check' : 'layout-sidebar-right',
        onClick: () => selectDock('right'),
      },
    ];

    openMenuDirect(x, y, items, openUpward ? 'bottom-right' : 'top-right', {
      keepFocus: true,
      anchorRect: rectToMenuAnchor(rect),
    });
  };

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

  const panelStyle: React.CSSProperties | undefined = isSideDock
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

  const dockClass = ` dock-${location}`;

  const showDedicatedResizer =
    !isMinimizedEffective && (isSideDock || resizeControl === 'handle');

  const resizerElement = showDedicatedResizer ? (
    <div
      className={`ms-debug-sheet-resizer${isLeftDock ? ' is-vertical is-right-edge' : isRightDock ? ' is-vertical' : isTopDock ? ' is-bottom' : ' is-top'}`}
      role="separator"
      aria-orientation={isSideDock ? 'vertical' : 'horizontal'}
      aria-label={t('Resize Debug Panel')}
      onPointerDown={handleResizePointerDown}
    >
      <span className="ms-debug-sheet-resizer-grip" aria-hidden="true" />
    </div>
  ) : null;

  const availableTabsWidth =
    headerWidth > 0 ? Math.max(0, headerWidth - actionsWidth - 18) : 0;
  const isVeryNarrowHeader =
    (headerWidth > 0 &&
      (headerWidth < DEBUG_FORCE_SELECT_HEADER_WIDTH ||
        availableTabsWidth < DEBUG_FORCE_SELECT_MIN_TABS_WIDTH)) ||
    (headerWidth === 0 && isSideDock);
  const isTabsOverflowing =
    headerWidth > 0 && availableTabsWidth + 2 < requiredTabsWidth;
  const isCompactHeader =
    isVeryNarrowHeader || (overflowTabsMode === 'makeSelect' && isTabsOverflowing);

  const switchTab = (nextTab: PhoneDebugSheetTab) => {
    haptic('soft');
    if (isMinimizedBar) {
      restorePanel(nextTab);
    } else {
      setTab(nextTab);
    }
  };

  const tabs: Array<{ id: PhoneDebugSheetTab; label: string }> = [
    { id: 'variables', label: t('Variables') },
    { id: 'watch', label: t('Watch') },
    { id: 'callstack', label: t('Call Stack') },
    { id: 'breakpoints', label: t('Breakpoints') },
    { id: 'console', label: t('Console') },
  ];

  return (
    <>
      <div
        ref={panelRef}
        className={`ms-debug-sheet${dockClass}${isResizing ? ' is-resizing' : ''}${isMinimizedBar ? ' is-minimized-bar' : ''}${isMinimizedFloating ? ' is-minimized-floating' : ''}${isDragPreviewMinimized ? ' is-drag-minimized' : ''}`}
        style={panelStyle}
      >
        {!isTopDock && !isLeftDock && resizerElement}

        {isSideDock && isMinimizedBar ? (
          <div
            className="ms-debug-sheet-rail"
            data-mono-keep-focus="true"
            title={t('Click to restore Debug panel')}
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              if (e.pointerType !== 'touch') e.preventDefault();
            }}
            onClick={() => {
              haptic('soft');
              restorePanel();
            }}
          >
            <button
              type="button"
              data-ms-haptic="handled"
              className="ms-debug-sheet-rail-btn"
              title={t('Restore Debug panel')}
              aria-label={t('Restore Debug panel')}
              onClick={(e) => {
                e.stopPropagation();
                haptic('soft');
                restorePanel();
              }}
            >
              <Icon name={isLeftDock ? 'chevron-right' : 'chevron-left'} size={15} />
            </button>
            <div className="ms-debug-sheet-rail-label">
              <Icon name="debug-alt" size={14} />
              <span>DEBUG</span>
            </div>
            <div className="ms-debug-sheet-rail-footer">
              <button
                type="button"
                data-ms-haptic="handled"
                className="ms-debug-sheet-rail-btn"
                title={t('Close Panel')}
                onClick={(e) => {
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
          className={`ms-debug-sheet-content${isTopDock && !isMinimizedBar ? ' is-top-dock-content' : ''}`}
          style={isSideDock && isMinimizedBar ? { display: 'none' } : undefined}
        >
          <div
            ref={headerRef}
            className={`ms-debug-sheet-header${isMinimizedBar ? ' is-minimized' : ''}${isBottomFloatingDock ? ' is-floating-dock' : ''}${isHeaderResizable ? ' is-header-resizable' : ''}${isTopDock && !isMinimizedBar ? ' is-top-bottom-header' : ''}`}
            data-mono-keep-focus="true"
            title={
              isMinimizedBar
                ? t('Click anywhere to restore Debug panel')
                : isHeaderResizable
                  ? t('Drag header to resize Debug panel')
                  : undefined
            }
            onMouseDown={(e) => {
              const target = e.target as HTMLElement | null;
              if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
                return;
              }
              e.preventDefault();
            }}
            onPointerDown={(e) => {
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
              <div className="ms-debug-sheet-header-select" onClick={(e) => e.stopPropagation()}>
                <Select
                  value={tab}
                  onChange={(val) => switchTab(val as PhoneDebugSheetTab)}
                  placement="bottom"
                  portal
                  options={tabs.map((item) => ({
                    value: item.id,
                    label: item.label.toUpperCase(),
                  }))}
                />
              </div>
            ) : (
              <div ref={tabsRef} className="ms-debug-sheet-tabs">
                {tabs.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-ms-haptic="handled"
                    className={`ms-debug-sheet-tab${tab === item.id ? ' active' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (suppressTabClickRef.current) return;
                      switchTab(item.id);
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            <div ref={actionsRef} className="ms-debug-sheet-actions">
              {!isMinimizedBar && (
                <button
                  type="button"
                  data-ms-haptic="handled"
                  title={t('Change Debug Panel Dock Position')}
                  aria-label={t('Change Debug Panel Dock Position')}
                  onClick={handleDockPositionClick}
                >
                  <Icon name="layout-panel" size={14} />
                </button>
              )}

              <button
                type="button"
                data-ms-haptic="handled"
                className="ms-debug-sheet-collapse-btn"
                title={effectiveMinimized ? t('Restore Debug Panel') : t('Collapse Debug Panel')}
                aria-label={effectiveMinimized ? t('Restore Debug Panel') : t('Collapse Debug Panel')}
                onClick={(e) => {
                  e.stopPropagation();
                  haptic('soft');
                  if (isMinimizedEffective) {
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
                data-ms-haptic="handled"
                title={t('Close Panel')}
                aria-label={t('Close Panel')}
                onClick={(e) => {
                  e.stopPropagation();
                  haptic('soft');
                  closePanel();
                }}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          </div>

          <div
            className="ms-debug-sheet-body"
            style={isMinimizedEffective ? { display: 'none' } : undefined}
          >
            {tab === 'variables' && <VariablesSection />}
            {tab === 'watch' && <WatchSection />}
            {tab === 'callstack' && <CallStackSection />}
            {tab === 'breakpoints' && <BreakpointsSection />}
            {tab === 'console' && <DebugConsoleView />}
          </div>
        </div>

        {(isTopDock || isLeftDock) && resizerElement}
      </div>

      {isMinimizedFloating &&
        typeof document !== 'undefined' &&
        createPortal(
          <button
            type="button"
            data-mono-keep-focus="true"
            data-ms-haptic="handled"
            className={`ms-debug-floating-btn${isDraggingFloating ? ' is-dragging' : ''}`}
            style={{
              left: `${floatingPos.x}px`,
              top: `${floatingPos.y}px`,
            }}
            title={t('Restore Debug Panel (drag to move)')}
            aria-label={t('Restore Debug Panel')}
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={handleFloatingPointerDown}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                haptic('soft');
                restorePanel();
              }
            }}
          >
            <Icon name="debug-alt" size={18} />
          </button>,
          document.body,
        )}
    </>
  );
};
