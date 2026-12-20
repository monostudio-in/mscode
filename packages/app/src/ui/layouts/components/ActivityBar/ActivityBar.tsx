// src/ui/layouts/MainLayout/components/ActivityBar/ActivityBar.tsx

import React, { useEffect, useRef, useState } from 'react';
import { haptic } from '@mono/editor';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useSidebarStore }   from "@/store/sidebarStore";
import { useSecondarySidebarStore } from "@/store/secondarySidebarStore";
import { useActivityBarStore } from '@/store/activityBarStore';
import { useExtensionStore } from '@/features/extensions/store/extensionStore';
import type { ActivityBarItem } from '@/core/extensionAPI/registry/activityBarRegistry';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { t, useLocale } from '@/core/l10n';
// import { useTabStore } from '@/store/tabStore';

// ─── Single Icon Button ───────────────────────────────────────────────────────

const ActivityIcon: React.FC<{
  item: ActivityBarItem;
  isActive: boolean;
  isPopping: boolean;
  onPress: (
    item: ActivityBarItem,
    e: React.MouseEvent<HTMLDivElement>
  ) => void;
}> = ({ item, isActive, isPopping, onPress }) => (
  <div
    className={`action-icon${isActive ? ' active' : ''}${isPopping ? ' ms-icon-pop' : ''}`}
    title={item.label ? t(item.label) : undefined}
    onClick={(e) => {
      e.stopPropagation();
      onPress(item, e);
    }}
  >
    <Icon name={item.icon as any} />
  </div>
);

// ─── Main Component ───────────────────────────────────────────────────────────

export const ActivityBar: React.FC = () => {
  useLocale();
  const {
    state: sidebarState,
    activePanel,
    toggleMenu,
    clickActivityIcon,
  } = useSidebarStore();
  const secondaryIsOpen = useSecondarySidebarStore((s) => s.isOpen);
  const secondaryActivePanel = useSecondarySidebarStore((s) => s.activePanel);
  const secondaryLocations = useSecondarySidebarStore((s) => s.locations);
  const toggleSecondaryPanel = useSecondarySidebarStore((s) => s.togglePanel);
  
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

    // One time extension bootstrap
    useExtensionStore.getState().initExtensions();
  }, [refreshItems]);

  const handlePress = (
    item: ActivityBarItem,
    e: React.MouseEvent<HTMLDivElement>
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

  const visibleTopItems = topItems.filter(item => contextKeyService.evaluate(item.when));
  const visibleBottomItems = bottomItems.filter(item => contextKeyService.evaluate(item.when));

  return (
    <div
      className="activity-bar"
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        userSelect: 'none',
      }}
    >
      {/* Hamburger */}
      <div
        className={`hamburger-menu${popKey === '__menu__' ? ' ms-icon-pop' : ''}`}
        title={t('Toggle Sidebar')}
        onClick={() => {
          haptic('light');
          triggerPop('__menu__');
          toggleMenu();
        }}
        style={{ flexShrink: 0 }}
      >
        <Icon name="menu" size={20} />
      </div>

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
            onPress={handlePress}
          />
        ))}
      </div>
    </div>
  );
};