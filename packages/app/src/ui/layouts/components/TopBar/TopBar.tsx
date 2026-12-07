// src/ui/layouts/MainLayout/components/TopBar/TopBar.tsx
import React from 'react';
import { HamburgerMenu } from './components/HamburgerMenu';
import { Tabs } from './components/Tabs';
import { TopTitle } from './components/TopTitle';
import './TopBar.css';

export interface TopBarProps {
  position?: 'top' | 'bottom';
}

export const TopBar: React.FC<TopBarProps> = ({ position = 'top' }) => {
  return (
    <header className={`top-bar${position === 'bottom' ? ' top-bar--bottom' : ''}`} data-position={position}>
      <HamburgerMenu />
      <Tabs />
      <TopTitle />
    </header>
  );
};