// src/ui/components/SidebarHeader/SidebarHeader.tsx
import React, { useRef, useState } from 'react';
import { haptic } from '@monostudio/editor';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import './SidebarHeader.css';

export const SidebarAction: React.FC<{ 
  icon: string; 
  title?: string;
  onClick?: (e: React.MouseEvent) => void 
}> = ({ icon, title, onClick }) => {
  useLocale();
  const [popping, setPopping] = useState(false);
  const timerRef = useRef<number | null>(null);

  return (
    <div 
      className={`ms-sidebar-action-icon ms-sidebar-action-btn${popping ? ' ms-icon-pop' : ''}`}
      onClick={(e) => {
        haptic('light');
        setPopping(false);
        requestAnimationFrame(() => setPopping(true));
        if (timerRef.current) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setPopping(false), 240);
        onClick?.(e);
      }}
      title={title ? t(title) : undefined}
    >
      <Icon name={icon as any} size={18} />
    </div>
  );
};

interface SidebarHeaderProps {
  title: string;
  rightActions?: React.ReactNode;
}

export const SidebarHeader: React.FC<SidebarHeaderProps> = ({ title, rightActions }) => {
  useLocale();
  return (
    <div className="ms-sidebar-header">
      <span style={{ fontWeight: '600', letterSpacing: '0.5px' }}>{t(title)}</span>
      {rightActions && (
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          {rightActions}
        </div>
      )}
    </div>
  );
};