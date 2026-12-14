// src/ui/layouts/MainLayout/components/TopBar/HamburgerMenu.tsx
import React from 'react';
import { haptic }              from '@mono/editor';
import { Icon }              from '@/ui/components/Icon/IconRegistry';
import { useSidebarStore }   from "@/store/sidebarStore";

export const HamburgerMenu: React.FC = () => {
  const { state: sidebarState, toggleMenu } = useSidebarStore();
  const isVisible = sidebarState === 'hidden';

  return (
    <div
      className="hamburger-menu"
      aria-hidden={!isVisible}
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
      }}
    >
      <Icon name="menu" size={20} />
    </div>
  );
};