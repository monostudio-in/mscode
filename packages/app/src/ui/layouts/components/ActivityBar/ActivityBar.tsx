// src/ui/layouts/MainLayout/components/ActivityBar/ActivityBar.tsx

import React, { useEffect, useRef, useState } from 'react';
import { haptic } from '@monostudio/editor';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useSidebarStore } from '@/store/sidebarStore';
import { useSecondarySidebarStore } from '@/store/secondarySidebarStore';
import { useActivityBarStore } from '@/store/activityBarStore';
import { useExtensionStore } from '@/features/extensions/store/extensionStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import type { ActivityBarItem } from '@/core/extensionAPI/registry/activityBarRegistry';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { t, useLocale } from '@/core/l10n';
import {
  type ActivityBarHorizontalSlot,
  type ActivityBarPosition,
  normalizeHamburgerOnOpen,
  normalizeSidebarPosition,
  resolveActivityBarIconSize,
  resolveHamburgerIconSize,
  resolveHamburgerSide,
  shouldShowActivityBarHamburger,
} from './activityBarLayout';

let extensionsInitTriggered = false;

export interface ActivityBarProps {
  orientation?: 'vertical' | 'horizontal';
  slot?: ActivityBarHorizontalSlot | 'full';
  position?: ActivityBarPosition;
  edge?: 'left' | 'right' | 'top' | 'bottom';
  showHamburger?: boolean;
  hamburgerSide?: ActivityBarPosition;
  reverseSecondary?: boolean;
  iconSize?: number;
}

// ─── Single Icon Button ───────────────────────────────────────────────────────

const ActivityIcon: React.FC<{
  item: ActivityBarItem;
  isActive: boolean;
  isPopping: boolean;
  iconSize: number;
  onPress: (
    item: ActivityBarItem,
    e: React.MouseEvent<HTMLDivElement>,
  ) => void;
}> = ({ item, isActive, isPopping, iconSize, onPress }) => (
  <div
    className={`action-icon${isActive ? ' active' : ''}${isPopping ? ' ms-icon-pop' : ''}`}
    data-activity-id={item.id}
    title={item.label ? t(item.label) : undefined}
    onClick={(e) => {
      e.stopPropagation();
      onPress(item, e);
    }}
  >
    <Icon name={item.icon as any} size={iconSize} />
  </div>
);

// ─── Main Component ───────────────────────────────────────────────────────────

export const ActivityBar: React.FC<ActivityBarProps> = ({
  orientation = 'vertical',
  slot = 'full',
  position = 'left',
  edge,
  showHamburger = true,
  hamburgerSide: hamburgerSideProp,
  reverseSecondary = false,
  iconSize: iconSizeProp,
}) => {
  useLocale();
  const {
    state: sidebarState,
    activePanel,
    setState: setSidebarState,
    toggleMenu,
    clickActivityIcon,
  } = useSidebarStore();
  const secondaryIsOpen = useSecondarySidebarStore((s) => s.isOpen);
  const secondaryActivePanel = useSecondarySidebarStore((s) => s.activePanel);
  const secondaryLocations = useSecondarySidebarStore((s) => s.locations);
  const toggleSecondaryPanel = useSecondarySidebarStore((s) => s.togglePanel);

  const rawIconSize = useSettingsStore((s) => s.settings['workbench.activityBar.iconSize']);
  const rawHamburgerOnOpen = useSettingsStore((s) => s.settings['workbench.sidebar.hamburgerOnOpen']);
  const rawTopBarPosition = useSettingsStore((s) => s.settings['workbench.topBar.position']);
  const rawSidebarPosition = useSettingsStore((s) => s.settings['workbench.sidebar.position']);
  const openSidebarOnBlankClick =
    useSettingsStore((s) => s.settings['workbench.activityBar.openSidebarOnBlankClick']) !== false;
  const topBarPosition: 'top' | 'bottom' = rawTopBarPosition === 'bottom' ? 'bottom' : 'top';
  const effectiveHamburgerSide =
    hamburgerSideProp ??
    resolveHamburgerSide(normalizeSidebarPosition(rawSidebarPosition), position, topBarPosition);
  const isHamburgerRight = effectiveHamburgerSide === 'right';
  const resolvedIconSize = iconSizeProp ?? resolveActivityBarIconSize(rawIconSize);
  const resolvedHamburgerIconSize = resolveHamburgerIconSize(resolvedIconSize);
  const hamburgerOnOpen = normalizeHamburgerOnOpen(rawHamburgerOnOpen);
  const renderHamburger =
    showHamburger && shouldShowActivityBarHamburger(sidebarState, hamburgerOnOpen);

  const {
    topItems,
    bottomItems,
    refreshItems,
  } = useActivityBarStore();

  const [popKey, setPopKey] = useState<string | null>(null);
  const popTimerRef = useRef<number | null>(null);

  const triggerPop = (key: string) => {
    setPopKey(null);
    requestAnimationFrame(() => setPopKey(key));
    if (popTimerRef.current) window.clearTimeout(popTimerRef.current);
    popTimerRef.current = window.setTimeout(() => {
      setPopKey(null);
      popTimerRef.current = null;
    }, 240);
  };

  useEffect(() => {
    return () => {
      if (popTimerRef.current) window.clearTimeout(popTimerRef.current);
    };
  }, []);

  useEffect(() => {
    refreshItems();

    // One-time extension bootstrap even when split horizontal bars mount twice
    if (!extensionsInitTriggered) {
      extensionsInitTriggered = true;
      useExtensionStore.getState().initExtensions();
    }
  }, [refreshItems]);

  const handlePress = (
    item: ActivityBarItem,
    e: React.MouseEvent<HTMLDivElement>,
  ) => {
    haptic('light');
    triggerPop(item.id);
    // Fire item's own action
    item.onClick?.(e.nativeEvent);

    // Toggle sidebar panel if supported
    if (item.openSidebarContent) {
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('ms-trigger-activation', { detail: `onView:${item.id}` }));
      }
      if (secondaryLocations[item.id] === 'right') {
        toggleSecondaryPanel(item.id);
      } else {
        clickActivityIcon(item.id);
      }
    }
  };

  const isActive = (item: ActivityBarItem) => {
    if (item.openSidebarContent !== true) return false;
    if (secondaryLocations[item.id] === 'right') {
      return secondaryIsOpen && secondaryActivePanel === item.id;
    }
    return activePanel === item.id && sidebarState === 'expanded';
  };

  const handleBlankAreaClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!openSidebarOnBlankClick) return;
    if (sidebarState === 'expanded') return;
    e.stopPropagation();
    haptic('light');
    setSidebarState('expanded');
  };

  const visibleTopItems = topItems.filter((item) => contextKeyService.evaluate(item.when));
  const rawBottomItems = bottomItems.filter((item) => contextKeyService.evaluate(item.when));
  const visibleBottomItems = reverseSecondary ? [...rawBottomItems].reverse() : rawBottomItems;

  const hamburgerButton = renderHamburger ? (
    <div
      className={`hamburger-menu${popKey === '__menu__' ? ' ms-icon-pop' : ''}`}
      title={t('Toggle Sidebar')}
      onClick={(e) => {
        e.stopPropagation();
        haptic('light');
        triggerPop('__menu__');
        toggleMenu();
      }}
      style={{ flexShrink: 0 }}
    >
      <Icon name="menu" size={resolvedHamburgerIconSize} />
    </div>
  ) : null;

  if (orientation === 'horizontal') {
    const isRight = position === 'right';
    const isSecondaryOnly = slot === 'secondary';
    const isPrimaryOnly = slot === 'primary';
    const effectiveEdge = edge ?? 'top';

    const primaryNodes = visibleTopItems.map((item) => (
      <ActivityIcon
        key={item.id}
        item={item}
        isActive={isActive(item)}
        isPopping={popKey === item.id}
        iconSize={resolvedIconSize}
        onPress={handlePress}
      />
    ));

    const secondaryNodes = visibleBottomItems.map((item) => (
      <ActivityIcon
        key={item.id}
        item={item}
        isActive={isActive(item)}
        isPopping={popKey === item.id}
        iconSize={resolvedIconSize}
        onPress={handlePress}
      />
    ));

    if (isSecondaryOnly) {
      return (
        <div
          className={`activity-bar activity-bar--horizontal activity-bar--${effectiveEdge} activity-bar--secondary`}
          data-position={position}
          data-edge={effectiveEdge}
          style={{ userSelect: 'none' }}
          onClick={handleBlankAreaClick}
        >
          {!isHamburgerRight && hamburgerButton}

          <div className="activity-bar-h-scroll activity-bar-h-scroll--align-end">
            <div className="activity-bar-h-inner">
              {secondaryNodes}
            </div>
          </div>

          {isHamburgerRight && hamburgerButton}
        </div>
      );
    }

    return (
      <div
        className={`activity-bar activity-bar--horizontal activity-bar--${effectiveEdge}`}
        data-position={position}
        data-edge={effectiveEdge}
        style={{ userSelect: 'none' }}
        onClick={handleBlankAreaClick}
      >
        {!isHamburgerRight && hamburgerButton}

        <div
          className={`activity-bar-middle activity-bar-middle--horizontal${isRight && isPrimaryOnly ? ' activity-bar-h-scroll--align-end' : ''}`}
          style={{
            flex: 1,
            minWidth: 0,
            overflowX: 'auto',
            overflowY: 'hidden',
            scrollbarWidth: 'none',
          }}
        >
          {isPrimaryOnly ? (
            <div className="activity-bar-h-inner">{primaryNodes}</div>
          ) : (
            <>
              <div className="activity-bar-h-group">{primaryNodes}</div>
              <div className="activity-bar-h-spacer" />
              <div className="activity-bar-h-group activity-bar-h-group--secondary">
                {secondaryNodes}
              </div>
            </>
          )}
        </div>

        {isHamburgerRight && hamburgerButton}
      </div>
    );
  }

  return (
    <div
      className="activity-bar"
      data-position={position}
      data-edge={edge ?? position}
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        userSelect: 'none',
      }}
      onClick={handleBlankAreaClick}
    >
      {/* Hamburger (top when top bar is at top) */}
      {topBarPosition === 'top' && hamburgerButton}

      {/* TOP items */}
      <div
        className="activity-bar-middle"
        style={{
          flex: 1,
          overflowY: 'auto',
          overflowX: 'hidden',
          scrollbarWidth: 'none',
        }}
      >
        {visibleTopItems.map((item) => (
          <ActivityIcon
            key={item.id}
            item={item}
            isActive={isActive(item)}
            isPopping={popKey === item.id}
            iconSize={resolvedIconSize}
            onPress={handlePress}
          />
        ))}
      </div>

      {/* BOTTOM items */}
      <div
        className="activity-bar-bottom"
        style={{
          flexShrink: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
        }}
      >
        {visibleBottomItems.map((item) => (
          <ActivityIcon
            key={item.id}
            item={item}
            isActive={isActive(item)}
            isPopping={popKey === item.id}
            iconSize={resolvedIconSize}
            onPress={handlePress}
          />
        ))}
      </div>

      {/* Hamburger (shifted to bottom when top bar is at bottom) */}
      {topBarPosition === 'bottom' && hamburgerButton}
    </div>
  );
};