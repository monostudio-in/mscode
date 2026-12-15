// src/ui/layouts/MainLayout/components/TopBar/HamburgerMenu.tsx
import React from 'react';
import { motion } from 'framer-motion';
import { haptic } from '@mono/editor';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useSidebarStore, shouldReserveTopBarHamburgerSpace } from '@/store/sidebarStore';
import { useDeviceStore } from '@/features/workbench/deviceStore';

export interface HamburgerMenuProps {
  activityWidth?: number;
  isLargeScreen?: boolean;
  allowSpacerAnim?: boolean;
}

export const HamburgerMenu: React.FC<HamburgerMenuProps> = ({
  activityWidth = 44,
  isLargeScreen,
  allowSpacerAnim = true,
}) => {
  const { state: sidebarState, toggleMenu } = useSidebarStore();
  const viewportSizeClass = useDeviceStore((s) => s.viewportSizeClass);
  const resolvedIsLargeScreen = isLargeScreen ?? viewportSizeClass !== 'compact';
  const isVisible = sidebarState === 'hidden';
  const reserveSpace = shouldReserveTopBarHamburgerSpace(sidebarState, resolvedIsLargeScreen);

  return (
    <motion.div
      className="hamburger-menu"
      aria-hidden={!isVisible}
      data-reserve-space={reserveSpace ? 'true' : 'false'}
      initial={false}
      animate={{ width: reserveSpace ? activityWidth : 0 }}
      transition={allowSpacerAnim ? { type: 'spring', damping: 25, stiffness: 400, mass: 0.5 } : { duration: 0 }}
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
        background: 'transparent',
        color: '#7e7e7e',
        visibility: isVisible ? 'visible' : 'hidden',
        pointerEvents: isVisible ? 'auto' : 'none',
        flexShrink: 0,
        overflow: 'hidden',
      }}
    >
      <Icon name="menu" size={20} />
    </motion.div>
  );
};