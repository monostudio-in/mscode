// src/ui/layouts/MainLayout/components/TopBar/HamburgerMenu.tsx
import React from 'react';
import { motion } from 'framer-motion';
import { haptic } from '@monostudio/editor';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useSidebarStore, shouldReserveTopBarHamburgerSpace } from '@/store/sidebarStore';
import { useDeviceStore } from '@/features/workbench/deviceStore';
import {
  type ActivityBarPosition,
  ACTIVITY_BAR_DEFAULT_ICON_SIZE,
  resolveHamburgerIconSize,
} from '../../ActivityBar/activityBarLayout';

export interface HamburgerMenuProps {
  activityWidth?: number;
  isLargeScreen?: boolean;
  allowSpacerAnim?: boolean;
  forceHidden?: boolean;
  side?: ActivityBarPosition;
  suppressExpandedReserve?: boolean;
  iconSize?: number;
}

export const HamburgerMenu: React.FC<HamburgerMenuProps> = ({
  activityWidth = 44,
  isLargeScreen,
  allowSpacerAnim = true,
  forceHidden = false,
  side = 'left',
  suppressExpandedReserve = false,
  iconSize = ACTIVITY_BAR_DEFAULT_ICON_SIZE,
}) => {
  const { state: sidebarState, toggleMenu } = useSidebarStore();
  const viewportSizeClass = useDeviceStore((s) => s.viewportSizeClass);
  const resolvedIsLargeScreen = isLargeScreen ?? viewportSizeClass !== 'compact';
  const isVisible = sidebarState === 'hidden' && !forceHidden;
  const reserveSpace = shouldReserveTopBarHamburgerSpace(
    sidebarState,
    resolvedIsLargeScreen,
    suppressExpandedReserve,
  );
  const hamburgerIconSize = resolveHamburgerIconSize(iconSize);

  return (
    <motion.div
      className={`hamburger-menu${side === 'right' ? ' hamburger-menu--right' : ''}`}
      aria-hidden={!isVisible}
      data-side={side}
      data-reserve-space={reserveSpace ? 'true' : 'false'}
      initial={false}
      animate={{
        width: reserveSpace ? activityWidth : 0,
        opacity: isVisible ? 1 : 0,
      }}
      transition={
        allowSpacerAnim
          ? forceHidden
            ? { duration: 0.18, ease: [0.22, 1, 0.36, 1] }
            : { type: 'spring', damping: 26, stiffness: 380, mass: 0.55 }
          : { duration: 0 }
      }
      onPointerDown={(e) => {
        if (!isVisible) return;
        e.preventDefault();
      }}
      onClick={() => {
        if (!isVisible) return;
        haptic('light');
        toggleMenu();
      }}
      style={{
        color: '#7e7e7e',
        visibility: sidebarState === 'hidden' ? 'visible' : 'hidden',
        pointerEvents: isVisible ? 'auto' : 'none',
        flexShrink: 0,
        overflow: 'hidden',
      }}
    >
      <motion.span
        initial={false}
        animate={{ scale: forceHidden ? 0.9 : 1 }}
        transition={
          allowSpacerAnim
            ? { duration: 0.18, ease: [0.22, 1, 0.36, 1] }
            : { duration: 0 }
        }
        style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name="menu" size={hamburgerIconSize} />
      </motion.span>
    </motion.div>
  );
};