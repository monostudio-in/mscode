// src/ui/layouts/MainLayout/components/TopBar/TopBar.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { useSidebarStore, shouldReserveTopBarHamburgerSpace } from '@/store/sidebarStore';
import { useDeviceStore } from '@/features/workbench/deviceStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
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
  const hideSettingEnabled = useSettingsStore(
    (s) => s.settings['workbench.topBar.hideControlsOnTabScroll'] ?? true,
  );
  const resolvedIsLargeScreen = isLargeScreen ?? viewportSizeClass !== 'compact';
  const mobileAutoHideEnabled = !resolvedIsLargeScreen && Boolean(hideSettingEnabled);

  const [controlsHidden, setControlsHidden] = useState(false);

  useEffect(() => {
    if (!mobileAutoHideEnabled && controlsHidden) {
      setControlsHidden(false);
    }
  }, [mobileAutoHideEnabled, controlsHidden]);

  const handleTabScrollHideChange = useCallback((hidden: boolean) => {
    setControlsHidden(hidden);
  }, []);

  const effectiveControlsHidden = mobileAutoHideEnabled && controlsHidden;
  const reserveHamburgerSpace =
    !effectiveControlsHidden && shouldReserveTopBarHamburgerSpace(sidebarState, resolvedIsLargeScreen);

  const topBarClassName = [
    'top-bar',
    position === 'bottom' ? 'top-bar--bottom' : '',
    mobileAutoHideEnabled ? 'top-bar--mobile-autohide' : '',
    effectiveControlsHidden ? 'top-bar--controls-hidden' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <header
      className={topBarClassName}
      data-position={position}
      data-hamburger-space={reserveHamburgerSpace ? 'true' : 'false'}
      data-controls-hidden={effectiveControlsHidden ? 'true' : 'false'}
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
        forceHidden={effectiveControlsHidden}
      />
      <Tabs
        autoHideControlsOnScroll={mobileAutoHideEnabled}
        onAutoHideControlsChange={handleTabScrollHideChange}
      />
      <TopTitle />
    </header>
  );
};