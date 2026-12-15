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
import { useSidebarStore }        from "@/store/sidebarStore";
import { useActivityBarStore }    from '@/store/activityBarStore';
import { sidebarRegistry }        from '@/core/extensionAPI/registry/sidebarRegistry';
import { SidebarEngine }          from '@/ui/components/SidebarEngine/SidebarEngine';
import { ActivityBar }            from '../ActivityBar/ActivityBar';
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
}

// ─── Component ────────────────────────────────────────────────────────────────

export const Sidebar: React.FC<SidebarProps> = ({ dragControls, isLargeScreen }) => {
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
  const controls    = useAnimation();
  const COLLAPSED_W = useMemo(() => {
    void activeThemeId;
    return readThemeActivityWidth();
  }, [activeThemeId]);
  const resolvedPanelW = resolveRenderedSidebarPanelWidth(
    panelWidth,
    Boolean(isLargeScreen),
    viewportWidth,
    COLLAPSED_W,
  );
  const SIDEBAR_W   = COLLAPSED_W + resolvedPanelW;

  // ── Active item from ActivityBar ───────────────────────────────────────────
  const allItems   = [...topItems, ...bottomItems];
  const activeItem = allItems.find(i => i.id === activePanel && i.openSidebarContent);

  // ── Animation (GPU-composited Android spring) ─────────────────────────────
  const snapTo = (x: number, width: number) =>
    controls.start({ x, width, transition: { type: 'spring', damping: 28, stiffness: 420, mass: 0.45 } });

  const initialW = lastActiveState === 'expanded' ? SIDEBAR_W : COLLAPSED_W;
  const initialPose =
    sidebarState === 'hidden'
      ? { x: -initialW, width: initialW }
      : sidebarState === 'collapsed'
        ? { x: 0, width: COLLAPSED_W }
        : { x: 0, width: SIDEBAR_W };

  const didMountRef = useRef(false);
  const wasInitializedRef = useRef(sidebarInitialized);

  useEffect(() => {
    const w = lastActiveState === 'expanded' ? SIDEBAR_W : COLLAPSED_W;
    const target =
      sidebarState === 'hidden'
        ? { x: -w, width: w }
        : sidebarState === 'collapsed'
          ? { x: 0, width: COLLAPSED_W }
          : { x: 0, width: SIDEBAR_W };

    const justHydrated = !wasInitializedRef.current && sidebarInitialized;
    wasInitializedRef.current = sidebarInitialized;

    if (!didMountRef.current || justHydrated) {
      didMountRef.current = true;
      controls.set(target);
      return;
    }

    snapTo(target.x, target.width);
  }, [sidebarState, panelWidth, lastActiveState, SIDEBAR_W, sidebarInitialized]);

  // ── Back-button (mobile) ───────────────────────────────────────────────────
  useEffect(() => {
    if (sidebarState === 'expanded' && !isLargeScreen) {
      const id = 'sidebar-close-handler';
      useBackButtonStore.getState().push(id, () => { setSidebarState('hidden'); return true; });
      return () => useBackButtonStore.getState().remove(id);
    }
  }, [sidebarState, isLargeScreen, setSidebarState]);

  // ── Swipe to close ────────────────────────────────────────────────────────
  const handleDragEnd = (_e: any, info: any) => {
    const w = lastActiveState === 'expanded' ? SIDEBAR_W : COLLAPSED_W;
    if (info.velocity.x < -500 || info.offset.x < -w / 2) {
      setSidebarState('hidden');
      snapTo(-w, w);
    } else {
      setSidebarState(lastActiveState);
      snapTo(0, w);
    }
  };

  // ── Edge pull (hidden → open) ─────────────────────────────────────────────
  // Android-drawer feel: the sidebar follows the finger from the left edge. Release past ~40 % of
  // its width (or with a quick flick) opens it fully, otherwise it slides back. A plain tap on the
  // edge/gutter does nothing, so it can never open the sidebar by accident.
  const pull = useRef<{ id: number; x0: number; lastX: number; lastT: number; v: number; dx: number } | null>(null);
  const PULL_W = SIDEBAR_W;
  const hiddenW = lastActiveState === 'expanded' ? SIDEBAR_W : COLLAPSED_W;

  const onEdgeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pull.current = { id: e.pointerId, x0: e.clientX, lastX: e.clientX, lastT: e.timeStamp, v: 0, dx: 0 };
  };
  const onEdgeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = pull.current;
    if (!p || p.id !== e.pointerId) return;
    const dt = Math.max(1, e.timeStamp - p.lastT);
    p.v = (e.clientX - p.lastX) / dt; // px/ms
    p.lastX = e.clientX; p.lastT = e.timeStamp;
    p.dx = Math.max(0, Math.min(PULL_W, e.clientX - p.x0));
    if (p.dx > 4) controls.set({ x: -PULL_W + p.dx, width: PULL_W });
  };
  const onEdgeUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = pull.current;
    pull.current = null;
    if (!p || p.id !== e.pointerId) return;
    if (p.dx <= 4) return; // tap → nothing
    if (p.dx > PULL_W * 0.4 || p.v > 0.5) setSidebarState('expanded');
    else snapTo(-hiddenW, hiddenW);
  };
  const onEdgeCancel = () => {
    if (pull.current && pull.current.dx > 4) snapTo(-hiddenW, hiddenW);
    pull.current = null;
  };

  // ── Resize handle ─────────────────────────────────────────────────────────
  const handleResizeDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX     = e.clientX;
    const startWidth = clampSidebarWidth(panelWidth);
    const maxPanelW  = Math.max(220, Math.min(SIDEBAR_MAX_WIDTH, window.innerWidth - COLLAPSED_W - 220));
    let latestWidth  = startWidth;
    const onMove = (ev: PointerEvent) => {
      latestWidth = Math.max(SIDEBAR_MIN_WIDTH, Math.min(maxPanelW, Math.round(startWidth + ev.clientX - startX)));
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
    // 1. Registry panel takes priority (SidebarEngine renders it automatically)
    if (registryPanel) {
      return <SidebarEngine panelDef={registryPanel} />;
    }

    // 2. Direct component from ActivityBar item
    if (activeItem?.content) {
      const Component = activeItem.content;
      return <Component />;
    }

    // 3. Item exists but no content
    if (activeItem) {
      return <DefaultPanelFallback label={activeItem.label} />;
    }

    return null;
  };

  return (
    <>
    {sidebarState === 'hidden' && (
      <div
        onPointerDown={onEdgeDown}
        onPointerMove={onEdgeMove}
        onPointerUp={onEdgeUp}
        onPointerCancel={onEdgeCancel}
        style={{
          position: 'fixed', left: 0, top: 0, bottom: 0, width: '14px',
          zIndex: 100000, background: 'transparent', touchAction: 'none',
        }}
      />
    )}
    <motion.aside
      animate={controls}
      initial={initialPose}
      drag={!isLargeScreen ? 'x' : false}
      dragControls={dragControls}
      dragListener={false}
      dragConstraints={{ left: -(lastActiveState === 'expanded' ? SIDEBAR_W : COLLAPSED_W), right: 0 }}
      dragElastic={0.05}
      dragMomentum={false}
      onDragEnd={handleDragEnd}
      style={{
        position:  'absolute', top: 0, left: 0, bottom: 0, zIndex: 100001,
        display:   'flex', backgroundColor: 'var(--ms-bg-side)',
        touchAction: 'pan-y', overflow: 'hidden',
        willChange: 'transform, width',
        backfaceVisibility: 'hidden',
      }}
    >
      {/* Activity Bar */}
      <div className="sidebar-activity-slot">
        <ActivityBar />
      </div>

      {/* Panel */}
      <div className="sidebar-panel" style={{
        width: `${resolvedPanelW}px`, minWidth: `${resolvedPanelW}px`,
        flexShrink: 0, height: '100%', position: 'relative',
        display: 'flex', flexDirection: 'column',
      }}>
        {/* Resize handle */}
        {isLargeScreen && sidebarState === 'expanded' && (
          <div
            onPointerDown={handleResizeDown}
            onMouseEnter={e => (e.currentTarget.style.backgroundColor = 'var(--ms-accent)')}
            onMouseLeave={e => (e.currentTarget.style.backgroundColor = 'transparent')}
            style={{
              position: 'absolute', right: -2, top: 0, bottom: 0,
              width: '4px', cursor: 'col-resize', zIndex: 10,
              backgroundColor: 'transparent', transition: 'background-color 0.2s',
            }}
          />
        )}

        {/* Dynamic panel content */}
        <div className="sidebar-content" style={{
          display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden',
        }}>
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
      </div>
    </motion.aside>
    </>
  );
};