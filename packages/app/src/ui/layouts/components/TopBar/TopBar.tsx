// src/ui/layouts/MainLayout/components/TopBar/TopBar.tsx
import React from 'react';
import { useSidebarStore, shouldReserveTopBarHamburgerSpace } from '@/store/sidebarStore';
import { useDeviceStore } from '@/features/workbench/deviceStore';
import { HamburgerMenu } from './components/HamburgerMenu';
import { Tabs } from './components/Tabs';
import { TopTitle } from './components/TopTitle';
import './TopBar.css';

export interface TopBarProps {
  position?: 'top' | 'bottom';
  activityWidth?: number;
  isLargeScreen?: boolean;
  allowSpacerAnim?: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({
  position = 'top',
  activityWidth = 44,
  isLargeScreen,
  allowSpacerAnim = true,
}) => {
  const sidebarState = useSidebarStore((s) => s.state);
  const viewportSizeClass = useDeviceStore((s) => s.viewportSizeClass);
  const resolvedIsLargeScreen = isLargeScreen ?? viewportSizeClass !== 'compact';
  const reserveHamburgerSpace = shouldReserveTopBarHamburgerSpace(sidebarState, resolvedIsLargeScreen);

  return (
    <header
      className={`top-bar${position === 'bottom' ? ' top-bar--bottom' : ''}`}
      data-position={position}
      data-hamburger-space={reserveHamburgerSpace ? 'true' : 'false'}
      style={
        {
          '--ms-topbar-leading-inset': reserveHamburgerSpace ? `${activityWidth}px` : '0px',
        } as React.CSSProperties
      }
    >
      <HamburgerMenu
        activityWidth={activityWidth}
        isLargeScreen={resolvedIsLargeScreen}
        allowSpacerAnim={allowSpacerAnim}
      />
      <Tabs />
      <TopTitle />
    </header>
  );
};