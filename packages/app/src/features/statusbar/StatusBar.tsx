// src/ui/layouts/components/StatusBar.tsx

import React, { useEffect, useRef, useState } from 'react';
import { useStatusBarStore, type StatusBarItem } from './store/statusBarStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useMenuStore } from '@/store/menuStore';
import { useTabStore } from '@/store/tabStore';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { haptic } from '@mono/editor';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { useStatusBarSync } from '@/features/statusbar/hooks/useStatusBarSync';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import './StatusBar.css';

interface SideWrapperProps {
  items: StatusBarItem[];
  alignment: 'left' | 'right';
  overflowMode: string;
  position: string;
}

const BRACED_LABEL_RE = /^\{(.+)\}$/;

const renderStatusBarLabel = (item: StatusBarItem) => {
  if (!item.label) return null;
  const match = item.id === 'lsp-status' ? item.label.match(BRACED_LABEL_RE) : null;
  if (match) {
    return (
      <span className="ms-statusbar-label ms-statusbar-braced">
        <span className="ms-statusbar-lsp-brace">{'{'}</span>
        <span className="ms-statusbar-lsp-lang">{match[1]}</span>
        <span className="ms-statusbar-lsp-brace">{'}'}</span>
      </span>
    );
  }
  return <span className="ms-statusbar-label">{item.label}</span>;
};

const StatusBarItemView: React.FC<{ item: StatusBarItem }> = ({ item }) => (
  <div
    className={`ms-statusbar-item ${item.onClick ? 'clickable' : ''} ${item.className || ''}`}
    onClick={item.onClick}
    onMouseDown={(e) => {
      e.preventDefault();
    }}
    onPointerDown={(e) => {
      if (e.pointerType !== 'touch') e.preventDefault();
      if (item.onClick) haptic('soft');
    }}
    title={item.tooltip}
    style={{ color: item.color, ...item.style }}
  >
    {item.icon && (
      <span className={`ms-statusbar-icon ${item.spin ? 'spin-animation' : ''}`}>
        <Icon name={item.icon as any} size={14} />
      </span>
    )}
    {renderStatusBarLabel(item)}
  </div>
);

/**
 * Side container partition layout acting as a visual cluster wrapper for structural elements.
 * Employs resize triggers to optionally show ellipsis anchors when content overflows boundary edges.
 */
const SideWrapper: React.FC<SideWrapperProps> = ({ items, alignment, overflowMode, position }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hasOverflow, setHasOverflow] = useState(false);

  useEffect(() => {
    if (overflowMode !== 'more' || !containerRef.current) return;
    
    const checkOverflow = () => {
      const el = containerRef.current;
      if (el) {
        setHasOverflow(el.scrollWidth > el.clientWidth);
      }
    };
    
    checkOverflow();
    const observer = new ResizeObserver(checkOverflow);
    observer.observe(containerRef.current);
    
    return () => observer.disconnect();
  }, [items, overflowMode]);

  const handleMoreClick = (e: React.MouseEvent) => {
    const menuItems = items.map(item => ({
      id: item.id,
      label: item.label || item.tooltip || 'Item',
      icon: item.icon as any,
      onClick: item.onClick ? () => (item.onClick as any)(e) : undefined, 
    }));
    
    const yPos = position === 'bottom' ? e.clientY - 20 : e.clientY + 20;
    useMenuStore.getState().openMenu('statusbar/context', e.clientX, yPos, menuItems);
  };

  return (
    <div ref={containerRef} className={`ms-statusbar-side alignment-${alignment} mode-${overflowMode}`}>
      <div className="ms-statusbar-group">
        {items.map(item => (
          <StatusBarItemView key={item.id} item={item} />
        ))}
      </div>
      {overflowMode === 'more' && hasOverflow && (
        <div
          className="ms-statusbar-item clickable"
          onClick={handleMoreClick}
          onMouseDown={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (e.pointerType !== 'touch') e.preventDefault();
            haptic('soft');
          }}
        >
          <Icon name="more-vertical" size={16} />
        </div>
      )}
    </div>
  );
};

/**
 * Universal layout application status bar positioned cleanly on boundary fringes.
 * Reads runtime layouts directly from core parameter stores to compute visibility and stack maps.
 */
export const StatusBar: React.FC = () => {
  const itemsObj = useStatusBarStore((state) => state.items);
  const settings = useSettingsStore((state) => state.settings);
  const { activeTabId, tabs } = useTabStore(); 
  const editorsByTab = useActiveEditorStore((s) => s.editorsByTab);
  const fallbackActiveEditor = useActiveEditorStore((s) => s.activeEditor);

  const activeTab = tabs.find(t => t.id === activeTabId);
  const activeEditor = (activeTabId ? editorsByTab[activeTabId] : null) ?? fallbackActiveEditor;

  useEffect(() => {
    const resolvedType = activeTab?.type === 'fallback_text' ? 'code' : (activeTab?.type ?? null);
    contextKeyService.setContext('activeTabType', resolvedType);
  }, [activeTab?.type]);

  useStatusBarSync(activeEditor, activeTabId);

  //  Default to SHOWING the status bar on all pages, 
  // UNLESS the developer explicitly passed `showStatusBar: false` when opening the tab.
  const shouldShowStatusBar = activeTab?.showStatusBar !== false;
  
  if (!(settings['workbench.statusBar.visible'] ?? true) || !shouldShowStatusBar) {
    return null; 
  }

  //  Filter items dynamically using 'when' clause evaluations
  const visibleItems = Object.values(itemsObj).filter(item => {
    if (item.hidden) return false;
    
    // If the item has a 'when' clause, evaluate it dynamically based on current context
    if (item.when) {
      if (typeof item.when === 'boolean') return item.when;
      return contextKeyService.evaluate(item.when);
    }
    
    // If no 'when' clause is defined, the item is globally visible (like Notifications)
    return true;
  });

  const leftItems = visibleItems.filter(i => i.alignment === 'left').sort((a, b) => b.priority - a.priority);
  const allRightItems = visibleItems.filter(i => i.alignment === 'right').sort((a, b) => b.priority - a.priority);
  const pinnedRightItems = allRightItems.filter(i => i.pinned || i.id === 'notif-bell');
  const scrollableRightItems = allRightItems.filter(i => !(i.pinned || i.id === 'notif-bell'));
  
  const overflowMode = settings['workbench.statusBar.overflow'] || 'scroll';
  const position = settings['workbench.statusBar.position'] || 'bottom';

  return (
    <div
      className={`ms-statusbar-container position-${position}`}
      data-mono-keep-focus="true"
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        if (e.pointerType !== 'touch') {
          e.preventDefault();
        }
      }}
    >
      <SideWrapper items={leftItems} alignment="left" overflowMode={overflowMode} position={position} />
      <div className="ms-statusbar-partition" />
      <SideWrapper items={[...scrollableRightItems].reverse()} alignment="right" overflowMode={overflowMode} position={position} />
      {pinnedRightItems.length > 0 && (
        <div className="ms-statusbar-pinned-right">
          {[...pinnedRightItems].reverse().map(item => (
            <StatusBarItemView key={item.id} item={item} />
          ))}
        </div>
      )}
    </div>
  );
};