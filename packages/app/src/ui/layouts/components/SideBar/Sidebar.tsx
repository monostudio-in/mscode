// src/ui/layouts/MainLayout/components/SideBar/Sidebar.tsx
//
// Panel rendering priority:
//   1. sidebarRegistry has a panel for activePanel  → SidebarEngine
//   2. ActivityBarItem has content          → render it directly
//   3. ActivityBarItem exists but no component       → DefaultPanelFallback
//   4. Nothing matches                               → null

import React, { useEffect, useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import { motion, useAnimation, AnimatePresence } from 'framer-motion';
import { useBackButtonStore }     from '@/store/backButtonStore';
import { useSidebarStore }        from '@/store/sidebarStore';
import { useActivityBarStore }    from '@/store/activityBarStore';
import { sidebarRegistry }        from '@/core/extensionAPI/registry/sidebarRegistry';
import { SidebarEngine }          from '@/ui/components/SidebarEngine/SidebarEngine';
import { ActivityBar }            from '../ActivityBar/ActivityBar';
import {
  getActivityBarHorizontalLayout,
  isActivityBarHorizontal,
  resolveHamburgerSide,
  type ActivityBarPosition,
  type ActivityBarYAxisPosition,
  type SidebarPosition,
} from '../ActivityBar/activityBarLayout';
import { PanelErrorBoundary }     from '@/ui/components/ErrorBoundary/ErrorBoundary';
import { useThemeStore }          from '@/core/theme/store/themeStore';
import { useDeviceStore }         from '@/features/workbench/deviceStore';
import {
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  clampSidebarWidth,
  resolveRenderedSidebarPanelWidth,
} from '@/store/sidebarWidth';
import { t, useLocale }           from '@/core/l10n';

function readThemeActivityWidth(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 44;
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--ms-activity-width').trim();
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 44;
}

// ─── Fallback ─────────────────────────────────────────────────────────────────

const DefaultPanelFallback: React.FC<{ label: string }> = ({ label }) => {
  useLocale();
  return (
    <div style={{
      flex:           1,
      display:        'flex',
      alignItems:     'center',
      justifyContent: 'center',
      flexDirection:  'column',
      gap:            '12px',
      color:          'var(--ms-text-faded)',
      fontSize:       '13px',
      padding:        '24px',
      textAlign:      'center',
    }}>
      <span style={{ fontSize: '32px', opacity: 0.3 }}>☰</span>
      <span>{t(label)}</span>
    </div>
  );
};

// ─── Props ────────────────────────────────────────────────────────────────────

interface SidebarProps {
  dragControls?: any;
  isLargeScreen?: boolean;
  position?: SidebarPosition;
  activityBarPosition?: ActivityBarPosition;
  embedActivityBar?: boolean;
  insideSidebarHorizontal?: boolean;
  activityBarYAxis?: ActivityBarYAxisPosition;
  activityWidth?: number;
  iconSize?: number;
  topBarPosition?: 'top' | 'bottom';
  onEdgePullProgress?: (progress: number | null) => void;
}

// ─── Component ────────────────────────────────────────────────────────────────

export const Sidebar: React.FC<SidebarProps> = ({
  dragControls,
  isLargeScreen,
  position = 'left',
  activityBarPosition = 'left',
  embedActivityBar = true,
  insideSidebarHorizontal = false,
  activityBarYAxis = 'side',
  activityWidth: activityWidthProp,
  iconSize,
  topBarPosition = 'top',
  onEdgePullProgress,
}) => {
  const {
    state: sidebarState,
    setState: setSidebarState,
    lastActiveState,
    activePanel,
    setWidth: setPanelWidth,
    width: panelWidth,
    initialized: sidebarInitialized,
  } = useSidebarStore();

  const { topItems, bottomItems } = useActivityBarStore();

  // Stable references for useSyncExternalStore
  const subscribe = useCallback((cb: () => void) => sidebarRegistry.subscribe(cb), []);
  const getSnapshot = useCallback(() => sidebarRegistry.getPanel(activePanel), [activePanel]);

  const registryPanel = useSyncExternalStore(subscribe, getSnapshot);

  const activeThemeId = useThemeStore((s) => s.activeThemeId);
  const viewportWidth = useDeviceStore((s) => s.viewportWidth) || (typeof window !== 'undefined' ? window.innerWidth : 0);
  const controls = useAnimation();
  const isRight = position === 'right';
  const themeActivityWidth = useMemo(() => {
    void activeThemeId;
    return readThemeActivityWidth();
  }, [activeThemeId]);
  const effectiveActivityWidth = activityWidthProp ?? themeActivityWidth;
  const COLLAPSED_W = embedActivityBar ? effectiveActivityWidth : 0;
  const absorbedActivityWidth = isActivityBarHorizontal(activityBarYAxis) ? effectiveActivityWidth : 0;
  const resolvedPanelW = resolveRenderedSidebarPanelWidth(
    panelWidth,
    Boolean(isLargeScreen),
    viewportWidth,
    COLLAPSED_W,
    absorbedActivityWidth,
  );
  const SIDEBAR_W = COLLAPSED_W + resolvedPanelW;
  const dirSign = isRight ? 1 : -1;
  const insideHamburgerSide = resolveHamburgerSide(position, activityBarPosition, topBarPosition);
  const insideHorizontalSlots = useMemo(
    () =>
      insideSidebarHorizontal && activityBarYAxis !== 'side'
        ? getActivityBarHorizontalLayout(activityBarYAxis, topBarPosition)
        : null,
    [insideSidebarHorizontal, activityBarYAxis, topBarPosition],
  );

  // ── Active item from ActivityBar ───────────────────────────────────────────
  const allItems = [...topItems, ...bottomItems];
  const activeItem = allItems.find((i) => i.id === activePanel && i.openSidebarContent);

  // ── Animation (GPU-composited Android spring) ─────────────────────────────
  const snapTo = (x: number, width: number) =>
    controls.start({ x, width, transition: { type: 'spring', damping: 28, stiffness: 420, mass: 0.45 } });

  const computePose = (
    st: typeof sidebarState,
    lastSt: typeof lastActiveState,
    sidebarW: number,
    collapsedW: number,
  ) => {
    const offscreenW = !embedActivityBar
      ? sidebarW
      : lastSt === 'expanded'
        ? sidebarW
        : collapsedW;

    if (st === 'hidden') {
      return { x: dirSign * offscreenW, width: offscreenW };
    }
    if (st === 'collapsed') {
      if (!embedActivityBar) {
        return { x: dirSign * sidebarW, width: sidebarW };
      }
      return { x: 0, width: collapsedW };
    }
    return { x: 0, width: sidebarW };
  };

  const initialPose = computePose(sidebarState, lastActiveState, SIDEBAR_W, COLLAPSED_W);

  const didMountRef = useRef(false);
  const wasInitializedRef = useRef(sidebarInitialized);
  const prevPositionRef = useRef(position);
  const prevEmbedRef = useRef(embedActivityBar);
  const prevInsideHorizontalRef = useRef(insideSidebarHorizontal);

  useEffect(() => {
    const target = computePose(sidebarState, lastActiveState, SIDEBAR_W, COLLAPSED_W);

    const justHydrated = !wasInitializedRef.current && sidebarInitialized;
    const layoutSwitched =
      prevPositionRef.current !== position ||
      prevEmbedRef.current !== embedActivityBar ||
      prevInsideHorizontalRef.current !== insideSidebarHorizontal;
    wasInitializedRef.current = sidebarInitialized;
    prevPositionRef.current = position;
    prevEmbedRef.current = embedActivityBar;
    prevInsideHorizontalRef.current = insideSidebarHorizontal;

    if (!didMountRef.current || justHydrated || layoutSwitched) {
      didMountRef.current = true;
      controls.set(target);
      return;
    }

    snapTo(target.x, target.width);
  }, [
    sidebarState,
    panelWidth,
    lastActiveState,
    SIDEBAR_W,
    COLLAPSED_W,
    sidebarInitialized,
    position,
    embedActivityBar,
    insideSidebarHorizontal,
  ]);

  // ── Back-button (mobile) ───────────────────────────────────────────────────
  useEffect(() => {
    if (sidebarState === 'expanded' && !isLargeScreen) {
      const id = 'sidebar-close-handler';
      useBackButtonStore.getState().push(id, () => {
        setSidebarState(embedActivityBar || insideSidebarHorizontal ? 'hidden' : 'collapsed');
        return true;
      });
      return () => useBackButtonStore.getState().remove(id);
    }
  }, [sidebarState, isLargeScreen, embedActivityBar, insideSidebarHorizontal, setSidebarState]);

  // ── Swipe to close ────────────────────────────────────────────────────────
  const handleDragEnd = (_e: any, info: any) => {
    const w = lastActiveState === 'expanded' || !embedActivityBar ? SIDEBAR_W : COLLAPSED_W;
    const shouldClose = isRight
      ? info.velocity.x > 500 || info.offset.x > w / 2
      : info.velocity.x < -500 || info.offset.x < -w / 2;

    if (shouldClose) {
      setSidebarState(embedActivityBar || insideSidebarHorizontal ? 'hidden' : 'collapsed');
      snapTo(dirSign * w, w);
    } else {
      setSidebarState(embedActivityBar && !insideSidebarHorizontal ? lastActiveState : 'expanded');
      snapTo(0, w);
    }
  };

  // ── Edge pull (hidden → open) ─────────────────────────────────────────────
  const pull = useRef<{ id: number; x0: number; lastX: number; lastT: number; v: number; dx: number } | null>(null);
  const PULL_W = SIDEBAR_W;
  const hiddenW = lastActiveState === 'expanded' || !embedActivityBar ? SIDEBAR_W : COLLAPSED_W;

  const onEdgeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pull.current = { id: e.pointerId, x0: e.clientX, lastX: e.clientX, lastT: e.timeStamp, v: 0, dx: 0 };
  };
  const onEdgeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = pull.current;
    if (!p || p.id !== e.pointerId) return;
    const dt = Math.max(1, e.timeStamp - p.lastT);
    const deltaX = isRight ? p.lastX - e.clientX : e.clientX - p.lastX;
    p.v = deltaX / dt; // positive toward open direction (px/ms)
    p.lastX = e.clientX;
    p.lastT = e.timeStamp;
    const rawPull = isRight ? p.x0 - e.clientX : e.clientX - p.x0;
    p.dx = Math.max(0, Math.min(PULL_W, rawPull));
    if (p.dx > 4) {
      const nextX = isRight ? PULL_W - p.dx : -PULL_W + p.dx;
      controls.set({ x: nextX, width: PULL_W });
      onEdgePullProgress?.(Math.max(0, Math.min(1, p.dx / Math.max(1, PULL_W))));
    }
  };
  const onEdgeUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = pull.current;
    pull.current = null;
    if (!p || p.id !== e.pointerId) return;
    if (p.dx <= 4) return; // tap → nothing
    if (p.dx > PULL_W * 0.4 || p.v > 0.5) setSidebarState('expanded');
    else snapTo(dirSign * hiddenW, hiddenW);
    onEdgePullProgress?.(null);
  };
  const onEdgeCancel = () => {
    if (pull.current && pull.current.dx > 4) snapTo(dirSign * hiddenW, hiddenW);
    pull.current = null;
    onEdgePullProgress?.(null);
  };

  // ── Resize handle ─────────────────────────────────────────────────────────
  const handleResizeDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = clampSidebarWidth(panelWidth);
    const maxPanelW = Math.max(
      SIDEBAR_MIN_WIDTH,
      Math.min(SIDEBAR_MAX_WIDTH, window.innerWidth - COLLAPSED_W - absorbedActivityWidth - 220),
    );
    let latestWidth = startWidth;
    const onMove = (ev: PointerEvent) => {
      const delta = isRight ? startX - ev.clientX : ev.clientX - startX;
      latestWidth = Math.max(SIDEBAR_MIN_WIDTH, Math.min(maxPanelW, Math.round(startWidth + delta)));
      setPanelWidth(latestWidth, { syncSetting: false });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = 'default';
      setPanelWidth(latestWidth, { syncSetting: true });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    document.body.style.cursor = 'col-resize';
  };

  // ── Panel resolver ────────────────────────────────────────────────────────
  const renderPanel = () => {
    if (registryPanel) {
      return <SidebarEngine panelDef={registryPanel} />;
    }

    if (activeItem?.content) {
      const Component = activeItem.content;
      return <Component />;
    }

    if (activeItem) {
      return <DefaultPanelFallback label={activeItem.label} />;
    }

    return null;
  };

  const dragLimit = lastActiveState === 'expanded' || !embedActivityBar ? SIDEBAR_W : COLLAPSED_W;
  const showEdgePullStrip = sidebarState === 'hidden' || (!embedActivityBar && sidebarState === 'collapsed');

  return (
    <>
      {showEdgePullStrip && (
        <div
          onPointerDown={onEdgeDown}
          onPointerMove={onEdgeMove}
          onPointerUp={onEdgeUp}
          onPointerCancel={onEdgeCancel}
          style={{
            position: 'fixed',
            ...(isRight ? { right: 0 } : { left: 0 }),
            top: 0,
            bottom: 0,
            width: '14px',
            zIndex: 100000,
            background: 'transparent',
            touchAction: 'none',
          }}
        />
      )}
      <motion.aside
        animate={controls}
        initial={initialPose}
        drag={!isLargeScreen ? 'x' : false}
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={isRight ? { left: 0, right: dragLimit } : { left: -dragLimit, right: 0 }}
        dragElastic={0.05}
        dragMomentum={false}
        onDragEnd={handleDragEnd}
        data-position={position}
        style={{
          position: 'absolute',
          top: 0,
          ...(isRight ? { right: 0, left: 'auto' } : { left: 0, right: 'auto' }),
          bottom: 0,
          zIndex: 100001,
          display: 'flex',
          flexDirection: embedActivityBar && activityBarPosition === 'right' ? 'row-reverse' : 'row',
          backgroundColor: 'var(--ms-bg-side)',
          touchAction: 'pan-y',
          overflow: 'hidden',
          willChange: 'transform, width',
          backfaceVisibility: 'hidden',
          pointerEvents:
            sidebarState === 'hidden' || (!embedActivityBar && sidebarState === 'collapsed')
              ? 'none'
              : 'auto',
        }}
      >
        {/* Embedded Activity Bar (vertical & same edge as sidebar) */}
        {embedActivityBar && (
          <div
            className="sidebar-activity-slot"
            style={
              activityWidthProp
                ? { width: `${activityWidthProp}px`, minWidth: `${activityWidthProp}px` }
                : undefined
            }
          >
            <ActivityBar
              orientation="vertical"
              position={activityBarPosition}
              edge={activityBarPosition}
              iconSize={iconSize}
            />
          </div>
        )}

        {/* Panel */}
        <div
          className={`sidebar-panel${isRight ? ' sidebar-panel--right' : ''}`}
          style={{
            width: `${resolvedPanelW}px`,
            minWidth: `${resolvedPanelW}px`,
            flexShrink: 0,
            height: '100%',
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {/* Resize handle */}
          {isLargeScreen && sidebarState === 'expanded' && (
            <div
              onPointerDown={handleResizeDown}
              onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--ms-accent)')}
              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
              style={{
                position: 'absolute',
                ...(isRight ? { left: -2 } : { right: -2 }),
                top: 0,
                bottom: 0,
                width: '4px',
                cursor: 'col-resize',
                zIndex: 10,
                backgroundColor: 'transparent',
                transition: 'background-color 0.2s',
              }}
            />
          )}

          {/* Inside-sidebar TOP horizontal Activity Bar */}
          {insideHorizontalSlots && insideHorizontalSlots.top !== 'none' && (
            <div className="activity-bar-horizontal-slot activity-bar-horizontal-slot--top activity-bar-horizontal-slot--inside">
              <ActivityBar
                orientation="horizontal"
                slot={insideHorizontalSlots.top}
                position={activityBarPosition}
                edge="top"
                showHamburger={insideHorizontalSlots.hamburgerSlot === 'top'}
                hamburgerSide={insideHamburgerSide}
                reverseSecondary={insideHorizontalSlots.reverseSecondary}
                iconSize={iconSize}
              />
            </div>
          )}

          {/* Dynamic panel content */}
          <div
            className="sidebar-content"
            style={{
              display: 'flex',
              flexDirection: 'column',
              flex: 1,
              minHeight: 0,
              overflow: 'hidden',
            }}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={activePanel}
                initial={{ opacity: 0, scale: 0.982, y: 4 }}
                animate={{
                  opacity: 1,
                  scale: 1,
                  y: 0,
                  transition: { duration: 0.18, ease: [0.2, 0, 0, 1] },
                }}
                exit={{
                  opacity: 0,
                  scale: 0.988,
                  transition: { duration: 0.08, ease: [0.4, 0, 1, 1] },
                }}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  flex: 1,
                  minHeight: 0,
                  overflow: 'hidden',
                }}
              >
                {(() => {
                  const panelNode = renderPanel();
                  return panelNode ? (
                    <PanelErrorBoundary title={activePanel || 'Sidebar Panel'}>
                      {panelNode}
                    </PanelErrorBoundary>
                  ) : null;
                })()}
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Inside-sidebar BOTTOM horizontal Activity Bar */}
          {insideHorizontalSlots && insideHorizontalSlots.bottom !== 'none' && (
            <div className="activity-bar-horizontal-slot activity-bar-horizontal-slot--bottom activity-bar-horizontal-slot--inside">
              <ActivityBar
                orientation="horizontal"
                slot={insideHorizontalSlots.bottom}
                position={activityBarPosition}
                edge="bottom"
                showHamburger={insideHorizontalSlots.hamburgerSlot === 'bottom'}
                hamburgerSide={insideHamburgerSide}
                reverseSecondary={insideHorizontalSlots.reverseSecondary}
                iconSize={iconSize}
              />
            </div>
          )}
        </div>
      </motion.aside>
    </>
  );
};