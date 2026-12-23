// src/ui/layouts/components/SideBar/SecondarySidebar.tsx
// Reusable Right / Secondary Sidebar container (slide-over drawer on phones, docked resizable on wide screens).

import React, { useCallback, useEffect, useSyncExternalStore } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useSecondarySidebarStore } from '@/store/secondarySidebarStore';
import { sidebarRegistry } from '@/core/extensionAPI/registry/sidebarRegistry';
import { SidebarEngine } from '@/ui/components/SidebarEngine/SidebarEngine';
import { PanelErrorBoundary } from '@/ui/components/ErrorBoundary/ErrorBoundary';
import { useBackButtonStore } from '@/store/backButtonStore';
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, clampSidebarWidth } from '@/store/sidebarWidth';
import { t, useLocale } from '@/core/l10n';

interface SecondarySidebarProps {
  isLargeScreen?: boolean;
  side?: 'left' | 'right';
}

export const SecondarySidebar: React.FC<SecondarySidebarProps> = ({ isLargeScreen, side = 'right' }) => {
  useLocale();
  const isOpen = useSecondarySidebarStore((s) => s.isOpen);
  const activePanel = useSecondarySidebarStore((s) => s.activePanel);
  const width = useSecondarySidebarStore((s) => s.width);
  const close = useSecondarySidebarStore((s) => s.close);
  const setWidth = useSecondarySidebarStore((s) => s.setWidth);
  const isLeft = side === 'left';

  const subscribe = useCallback((cb: () => void) => sidebarRegistry.subscribe(cb), []);
  const getSnapshot = useCallback(
    () => (activePanel ? sidebarRegistry.getPanel(activePanel) : undefined),
    [activePanel],
  );
  const panelDef = useSyncExternalStore(subscribe, getSnapshot);

  useEffect(() => {
    if (!isOpen || isLargeScreen) return;
    const id = 'secondary-sidebar-close-handler';
    useBackButtonStore.getState().push(id, () => {
      close();
      return true;
    });
    return () => useBackButtonStore.getState().remove(id);
  }, [isOpen, isLargeScreen, close]);

  const handleResizeDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = clampSidebarWidth(width);
    const maxW = Math.max(240, Math.min(SIDEBAR_MAX_WIDTH, window.innerWidth - 180));
    let latestW = startW;
    const onMove = (ev: PointerEvent) => {
      const delta = isLeft ? ev.clientX - startX : startX - ev.clientX;
      latestW = Math.max(SIDEBAR_MIN_WIDTH, Math.min(maxW, Math.round(startW + delta)));
      setWidth(latestW);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = 'default';
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    document.body.style.cursor = 'col-resize';
  };

  const renderedWidth = isLargeScreen
    ? clampSidebarWidth(width)
    : Math.min(clampSidebarWidth(width), typeof window !== 'undefined' ? Math.max(280, Math.round(window.innerWidth * 0.92)) : 340);

  const mobileOffX = isLeft ? -renderedWidth : renderedWidth;
  const borderStyle = isLeft
    ? { borderRight: '1px solid var(--ms-border, rgba(255,255,255,0.08))' }
    : { borderLeft: '1px solid var(--ms-border, rgba(255,255,255,0.08))' };

  return (
    <AnimatePresence>
      {isOpen && panelDef && (
        <>
          {!isLargeScreen && (
            <motion.div
              key="secondary-sidebar-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={close}
              style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(0,0,0,0.28)',
                zIndex: 100000,
              }}
            />
          )}
          <motion.aside
            key="secondary-sidebar-pane"
            initial={isLargeScreen ? { width: 0, opacity: 0.85 } : { x: mobileOffX }}
            animate={isLargeScreen ? { width: renderedWidth, opacity: 1 } : { x: 0 }}
            exit={isLargeScreen ? { width: 0, opacity: 0.85 } : { x: mobileOffX }}
            transition={{ type: 'spring', damping: 30, stiffness: 420, mass: 0.5 }}
            aria-label={panelDef.header?.title || activePanel || t('Secondary Sidebar')}
            style={
              isLargeScreen
                ? {
                    position: 'relative',
                    height: '100%',
                    flexShrink: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    backgroundColor: 'var(--ms-bg-side)',
                    ...borderStyle,
                    overflow: 'hidden',
                    zIndex: 5,
                  }
                : {
                    position: 'fixed',
                    top: 0,
                    ...(isLeft ? { left: 0 } : { right: 0 }),
                    bottom: 0,
                    width: `${renderedWidth}px`,
                    maxWidth: '94vw',
                    display: 'flex',
                    flexDirection: 'column',
                    backgroundColor: 'var(--ms-bg-side)',
                    ...borderStyle,
                    overflow: 'hidden',
                    zIndex: 100002,
                  }
            }
          >
            {isLargeScreen && (
              <div
                onPointerDown={handleResizeDown}
                style={{
                  position: 'absolute',
                  ...(isLeft ? { right: -2 } : { left: -2 }),
                  top: 0,
                  bottom: 0,
                  width: '4px',
                  cursor: 'col-resize',
                  zIndex: 10,
                }}
              />
            )}
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
              <PanelErrorBoundary title={panelDef.header?.title || activePanel || t('Secondary Panel')}>
                <SidebarEngine panelDef={panelDef} />
              </PanelErrorBoundary>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
};
