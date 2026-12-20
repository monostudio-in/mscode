// src/ui/layouts/MainLayout/components/TopBar/TopBar.tsx
import React, { useState, useLayoutEffect, useCallback, useRef } from 'react';
import { useSidebarStore, shouldReserveTopBarHamburgerSpace } from '@/store/sidebarStore';
import { useDeviceStore } from '@/features/workbench/deviceStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { HamburgerMenu } from './components/HamburgerMenu';
import { Tabs } from './components/Tabs';
import { TopTitle } from './components/TopTitle';
import type { TabControlOverlap } from './tabScrollAutoHide';
import type { ActivityBarPosition } from '../ActivityBar/activityBarLayout';
import './TopBar.css';

export interface TopBarProps {
  position?: 'top' | 'bottom';
  activityWidth?: number;
  isLargeScreen?: boolean;
  allowSpacerAnim?: boolean;
  hamburgerSide?: ActivityBarPosition;
  suppressExpandedHamburgerReserve?: boolean;
  iconSize?: number;
}

export const TopBar: React.FC<TopBarProps> = ({
  position = 'top',
  activityWidth = 44,
  isLargeScreen,
  allowSpacerAnim = true,
  hamburgerSide = 'left',
  suppressExpandedHamburgerReserve = false,
  iconSize,
}) => {
  const sidebarState = useSidebarStore((s) => s.state);
  const viewportSizeClass = useDeviceStore((s) => s.viewportSizeClass);
  const hideSettingEnabled = useSettingsStore(
    (s) => s.settings['workbench.topBar.hideControlsOnTabScroll'] ?? true,
  );
  const resolvedIsLargeScreen = isLargeScreen ?? viewportSizeClass !== 'compact';
  const mobileAutoHideEnabled = !resolvedIsLargeScreen && Boolean(hideSettingEnabled);
  const isHamburgerRight = hamburgerSide === 'right';

  const [hiddenControls, setHiddenControls] = useState<TabControlOverlap>({
    leading: false,
    trailing: false,
  });
  const headerRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;

    if (!mobileAutoHideEnabled) {
      header.style.setProperty('--ms-topbar-trailing-inset', '0px');
      return;
    }

    const titleEl = header.querySelector('.toptitle-container') as HTMLElement | null;
    if (!titleEl) {
      header.style.setProperty('--ms-topbar-trailing-inset', '0px');
      return;
    }

    const measure = () => {
      const rectWidth = titleEl.getBoundingClientRect().width;
      const nextWidth = Math.ceil(rectWidth > 0 ? rectWidth : titleEl.offsetWidth);
      header.style.setProperty('--ms-topbar-trailing-inset', `${nextWidth}px`);
    };

    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(titleEl);
    return () => ro.disconnect();
  }, [mobileAutoHideEnabled]);

  const handleTabScrollHideChange = useCallback((next: TabControlOverlap) => {
    setHiddenControls((prev) =>
      prev.leading === next.leading && prev.trailing === next.trailing ? prev : next,
    );
  }, []);

  const effectiveLeadingHidden = mobileAutoHideEnabled && hiddenControls.leading;
  const effectiveTrailingHidden = mobileAutoHideEnabled && hiddenControls.trailing;
  const effectiveControlsHidden = effectiveLeadingHidden || effectiveTrailingHidden;
  const reserveHamburgerSpace = shouldReserveTopBarHamburgerSpace(
    sidebarState,
    resolvedIsLargeScreen,
    suppressExpandedHamburgerReserve,
  );

  const topBarClassName = [
    'top-bar',
    position === 'bottom' ? 'top-bar--bottom' : '',
    isHamburgerRight ? 'top-bar--hamburger-right' : '',
    mobileAutoHideEnabled ? 'top-bar--mobile-autohide' : '',
    effectiveControlsHidden ? 'top-bar--controls-hidden' : '',
    effectiveLeadingHidden ? 'top-bar--leading-hidden' : '',
    effectiveTrailingHidden ? 'top-bar--trailing-hidden' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const hamburgerNode = (
    <HamburgerMenu
      activityWidth={activityWidth}
      isLargeScreen={resolvedIsLargeScreen}
      allowSpacerAnim={allowSpacerAnim}
      forceHidden={isHamburgerRight ? effectiveTrailingHidden : effectiveLeadingHidden}
      side={hamburgerSide}
      suppressExpandedReserve={suppressExpandedHamburgerReserve}
      iconSize={iconSize}
    />
  );

  return (
    <header
      ref={headerRef}
      className={topBarClassName}
      data-position={position}
      data-hamburger-side={hamburgerSide}
      data-hamburger-space={reserveHamburgerSpace ? 'true' : 'false'}
      data-controls-hidden={effectiveControlsHidden ? 'true' : 'false'}
      data-leading-hidden={effectiveLeadingHidden ? 'true' : 'false'}
      data-trailing-hidden={effectiveTrailingHidden ? 'true' : 'false'}
      style={
        {
          '--ms-topbar-leading-inset':
            !isHamburgerRight && reserveHamburgerSpace ? `${activityWidth}px` : '0px',
          '--ms-topbar-hamburger-end-inset':
            isHamburgerRight && reserveHamburgerSpace ? `${activityWidth}px` : '0px',
        } as React.CSSProperties
      }
    >
      {!isHamburgerRight && hamburgerNode}
      <Tabs
        autoHideControlsOnScroll={mobileAutoHideEnabled}
        onAutoHideControlsChange={handleTabScrollHideChange}
      />
      <TopTitle />
      {isHamburgerRight && hamburgerNode}
    </header>
  );
};