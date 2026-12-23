// src/ui/components/Collapsible/Collapsible.tsx

/**
 * @file Collapsible.tsx
 * @description A highly flexible and reusable Collapsible/Accordion component.
 * * ─── API DOCUMENTATION & EXAMPLES ─────────────────────────────────────────────
 * * @example
 * // 1. Standard Usage (Uncontrolled)
 * <Collapsible title="My Section">
 * <div>Content goes here...</div>
 * </Collapsible>
 * * @example
 * // 2. Controlled State (Managed by parent)
 * <Collapsible 
 * title="Controlled" 
 * expanded={isOpen} 
 * onToggle={(state) => setIsOpen(state)}
 * >
 * ...
 * </Collapsible>
 * * @example
 * // 3. Non-Collapsible (Static Header)
 * // Chevron icon will be automatically hidden, and clicking won't toggle.
 * <Collapsible title="Fixed Section" isCollapsible={false}>
 * ...
 * </Collapsible>
 * * @example
 * // 4. Custom Icons
 * <Collapsible 
 * title="Custom Icons" 
 * iconExpanded="folder-opened" 
 * iconCollapsed="folder"
 * >
 * ...
 * </Collapsible>
 * * @example
 * // 5. Integrated Actions (Auto renders SidebarActions)
 * <Collapsible 
 * title="With Actions" 
 * actions={[{ id: 'add', icon: 'plus', onClick: () => {} }]}
 * >
 * ...
 * </Collapsible>
 * ──────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useRef, useState } from 'react';
import { haptic } from '@monostudio/editor';
import './Collapsible.css';
import { Icon } from '../Icon/IconRegistry';
import { SidebarActions } from '../SidebarEngine/SidebarActions';
import type { MenuItem } from '@/store/menuStore';

export interface CollapsibleProps {
  /** The text or custom element to display in the header */
  title: string | React.ReactNode;
  
  /** Initial expansion state if uncontrolled. Default: true */
  defaultExpanded?: boolean;
  /** Forces the expansion state (Controlled mode) */
  expanded?: boolean; 
  /** Callback fired when the header is clicked and isCollapsible is true */
  onToggle?: (expanded: boolean) => void; 
  
  /** If false, clicking the header will NOT toggle the content. Default: true */
  isCollapsible?: boolean;
  
  /** Custom icon when expanded. Default: 'chevron-down' */
  iconExpanded?: string | React.ReactNode;
  /** Custom icon when collapsed. Default: 'chevron-right' */
  iconCollapsed?: string | React.ReactNode;
  /** Hides the left expand/collapse chevron icon even while remaining collapsible */
  hideIcon?: boolean;

  /** Allows the content area to consume remaining flex space */
  fillHeight?: boolean; 
  /** Constrains the content area so it can shrink inside a flex container and scroll internally */
  constrainHeight?: boolean;
  /** Shows a vertical line on the left side of the content */
  showGuideLine?: boolean; 
  
  // ── Sticky Header Props ──
  makeSticky?: boolean;
  stickyTop?: number;
  stickyZIndex?: number;
  stickyLeft?: number | string; 
  
  // ── Styling ──
  style?: React.CSSProperties; 
  headerStyle?: React.CSSProperties;
  titleStyle?: React.CSSProperties; 
  
  children: React.ReactNode;
  
  // ── Actions ──
  /** Dynamic MS Code MenuItems (or factory) to render on the right side */
  actions?: MenuItem[] | (() => MenuItem[]);
  /** Custom ID for the action menu registration */
  actionMenuId?: string;
  /** Max inline actions before grouping into a dropdown */
  maxOverflow?: number;
  /** Icon size for action buttons in header */
  actionIconSize?: number;
  /** Gap between header action icons */
  actionIconGap?: string;
  /** Tap padding on header action icons */
  actionButtonPadding?: string;
  /** Context-menu scale origin for overflow / submenu (e.g. `'top-right'`). */
  menuOrigin?: import('@/store/menuStore').MenuOrigin;
  /** Legacy support for arbitrary ReactNode actions */
  rightActions?: React.ReactNode;
  
  // ── Events ──
  /** If false, clicking the header text won't toggle expand/collapse (only clicking the chevron icon toggles). Default: true */
  toggleOnHeaderClick?: boolean;
  headerClassName?: string;
  headerDraggable?: boolean;
  headerDataAttrs?: Record<string, string>;
  onHeaderClick?: (e: React.MouseEvent) => void;
  onHeaderContextMenu?: (e: React.MouseEvent) => void;
  onHeaderDragStart?: (e: React.DragEvent) => void;
  onHeaderDragOver?: (e: React.DragEvent) => void;
  onHeaderDragLeave?: (e: React.DragEvent) => void;
  onHeaderDrop?: (e: React.DragEvent) => void;
  onHeaderDragEnd?: (e: React.DragEvent) => void;
  onHeaderTouchStart?: (e: React.TouchEvent) => void;
  onHeaderTouchMove?: (e: React.TouchEvent) => void;
  onHeaderTouchEnd?: (e: React.TouchEvent) => void;
  onHeaderTouchCancel?: (e: React.TouchEvent) => void;
  /** Enables dragging the section header vertically to resize the adjacent section */
  onHeaderDragResize?: (deltaY: number) => void;
}

export const Collapsible: React.FC<CollapsibleProps> = ({ 
  title, 
  defaultExpanded = true, 
  expanded, 
  onToggle, 
  isCollapsible = true,
  iconExpanded = 'chevron-down',
  iconCollapsed = 'chevron-right',
  hideIcon = false,
  fillHeight = false,
  constrainHeight = false,
  showGuideLine = false, 
  makeSticky = false, 
  stickyTop = 0, 
  stickyZIndex = 10,
  stickyLeft, 
  style, 
  headerStyle,
  children, 
  actions, 
  actionMenuId, 
  maxOverflow,
  actionIconSize,
  actionIconGap,
  actionButtonPadding,
  menuOrigin,
  rightActions,
  toggleOnHeaderClick = true,
  headerClassName = '',
  headerDraggable,
  headerDataAttrs,
  onHeaderClick, 
  onHeaderContextMenu,
  onHeaderDragStart,
  onHeaderDragOver,
  onHeaderDragLeave,
  onHeaderDrop,
  onHeaderDragEnd,
  onHeaderTouchStart,
  onHeaderTouchMove,
  onHeaderTouchEnd,
  onHeaderTouchCancel,
  onHeaderDragResize,
  titleStyle 
}) => {
  const [internalExpanded, setInternalExpanded] = useState(defaultExpanded);
  const isExpanded = expanded !== undefined ? expanded : internalExpanded;
  const [isTouchActive, setIsTouchActive] = useState(false);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const didDragRef = useRef(false);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredAtRef = useRef<number>(0);
  const onHeaderDragResizeRef = useRef(onHeaderDragResize);
  onHeaderDragResizeRef.current = onHeaderDragResize;
  const onHeaderContextMenuRef = useRef(onHeaderContextMenu);
  onHeaderContextMenuRef.current = onHeaderContextMenu;
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const clearHeaderLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      clearHeaderLongPress();
    };
  }, []);

  const startHeaderResizeTrack = (startY: number, isTouch: boolean) => {
    if (!onHeaderDragResizeRef.current) return;
    dragCleanupRef.current?.();

    let lastY = startY;
    let dragging = false;

    const getY = (ev: MouseEvent | TouchEvent): number | null => {
      if ('touches' in ev) {
        return ev.touches[0]?.clientY ?? null;
      }
      return ev.clientY;
    };

    const onMove = (ev: MouseEvent | TouchEvent) => {
      const y = getY(ev);
      if (y === null) return;
      if (!dragging) {
        if (Math.abs(y - startY) < 5) return;
        dragging = true;
        didDragRef.current = true;
        document.body.style.cursor = 'ns-resize';
      }
      if ('touches' in ev && ev.cancelable) {
        ev.preventDefault();
      }
      const delta = y - lastY;
      lastY = y;
      if (delta !== 0) {
        onHeaderDragResizeRef.current?.(delta);
      }
    };

    const cleanup = () => {
      if (isTouch) {
        window.removeEventListener('touchmove', onMove);
        window.removeEventListener('touchend', onEnd);
        window.removeEventListener('touchcancel', onEnd);
      } else {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onEnd);
      }
      if (dragCleanupRef.current === cleanup) {
        dragCleanupRef.current = null;
      }
    };

    const onEnd = () => {
      cleanup();
      if (dragging) {
        document.body.style.cursor = '';
        window.setTimeout(() => {
          didDragRef.current = false;
        }, 80);
      }
    };

    dragCleanupRef.current = cleanup;
    if (isTouch) {
      window.addEventListener('touchmove', onMove, { passive: false });
      window.addEventListener('touchend', onEnd);
      window.addEventListener('touchcancel', onEnd);
    } else {
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onEnd);
    }
  };

  const handleToggle = () => {
    if (!isCollapsible) return; // Block toggling if not collapsible
    haptic('soft');
    if (onToggle) onToggle(!isExpanded);
    else setInternalExpanded(!isExpanded);
  };

  // Smart Icon Resolver
  const renderIcon = () => {
    if (hideIcon) {
      return null;
    }
    // If not collapsible and using default chevrons, hide the icon completely
    if (!isCollapsible && iconExpanded === 'chevron-down' && iconCollapsed === 'chevron-right') {
      return null; 
    }
    
    const currentIcon = isExpanded ? iconExpanded : iconCollapsed;
    
    if (typeof currentIcon === 'string') {
      return <Icon name={currentIcon as any} size={16} />;
    }
    return currentIcon; // In case user passes a raw <svg> or custom ReactNode
  };

  const iconContent = renderIcon();

  return (
    <div
      className={`ms-collapsible-container ${fillHeight ? 'fill-height' : ''} ${constrainHeight ? 'constrain-height' : ''}`}
      style={style}
    >
      <div 
        className={`ms-collapsible-header ${isCollapsible && !headerClassName.includes('ms-sidebar-section-header') ? 'ms-touch-item' : ''} ${makeSticky ? 'is-sticky' : ''} ${!isCollapsible ? 'not-collapsible' : ''} ${isTouchActive ? 'ms-touch-active' : ''} ${headerClassName}`} 
        draggable={headerDraggable}
        {...headerDataAttrs}
        onMouseDown={(e) => {
          if (e.button !== 0 || !onHeaderDragResizeRef.current) return;
          if ((e.target as HTMLElement | null)?.closest('.ms-collapsible-actions')) return;
          didDragRef.current = false;
          startHeaderResizeTrack(e.clientY, false);
        }}
        onClick={(e) => {
          if (didDragRef.current || Date.now() - longPressFiredAtRef.current < 450) {
            didDragRef.current = false;
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (toggleOnHeaderClick) handleToggle();
          if (onHeaderClick) onHeaderClick(e);
        }}
        onContextMenu={(e) => {
          if (Date.now() - longPressFiredAtRef.current < 500) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (onHeaderContextMenu) onHeaderContextMenu(e);
        }}
        onDragStart={onHeaderDragStart}
        onDragOver={onHeaderDragOver}
        onDragLeave={onHeaderDragLeave}
        onDrop={onHeaderDrop}
        onDragEnd={onHeaderDragEnd}
        onTouchStart={(e) => {
          clearHeaderLongPress();
          if (e.touches.length === 1) {
            const pt = e.touches[0]!;
            touchStartPosRef.current = { x: pt.clientX, y: pt.clientY };
            setIsTouchActive(true);
            const targetEl = e.target as HTMLElement | null;
            if (onHeaderContextMenuRef.current && !targetEl?.closest('.ms-collapsible-actions')) {
              const clientX = pt.clientX;
              const clientY = pt.clientY;
              const currentTarget = e.currentTarget;
              longPressTimerRef.current = window.setTimeout(() => {
                longPressTimerRef.current = null;
                longPressFiredAtRef.current = Date.now();
                setIsTouchActive(false);
                haptic('medium');
                const synthetic = {
                  clientX,
                  clientY,
                  currentTarget,
                  target: targetEl ?? currentTarget,
                  preventDefault: () => {},
                  stopPropagation: () => {},
                } as unknown as React.MouseEvent;
                onHeaderContextMenuRef.current?.(synthetic);
              }, 460);
            }
          }
          if (onHeaderTouchStart) onHeaderTouchStart(e);
          if (!onHeaderDragResizeRef.current || e.touches.length !== 1) return;
          if ((e.target as HTMLElement | null)?.closest('.ms-collapsible-actions')) return;
          didDragRef.current = false;
          startHeaderResizeTrack(e.touches[0].clientY, true);
        }}
        onTouchMove={(e) => {
          if (touchStartPosRef.current && e.touches.length === 1) {
            const pt = e.touches[0]!;
            if (Math.hypot(pt.clientX - touchStartPosRef.current.x, pt.clientY - touchStartPosRef.current.y) > 8) {
              clearHeaderLongPress();
              touchStartPosRef.current = null;
              setIsTouchActive(false);
            }
          }
          if (onHeaderTouchMove) onHeaderTouchMove(e);
        }}
        onTouchEnd={(e) => {
          clearHeaderLongPress();
          touchStartPosRef.current = null;
          setIsTouchActive(false);
          if (onHeaderTouchEnd) onHeaderTouchEnd(e);
        }}
        onTouchCancel={(e) => {
          clearHeaderLongPress();
          touchStartPosRef.current = null;
          setIsTouchActive(false);
          if (onHeaderTouchCancel) onHeaderTouchCancel(e);
        }}
        tabIndex={isCollapsible ? 0 : -1} // Only focusable if it's actionable
        style={{
          cursor: isCollapsible ? 'pointer' : 'default', // Change cursor dynamically
          touchAction: onHeaderDragResize ? 'none' : undefined,
          ...(makeSticky ? { 
            top: stickyTop, 
            zIndex: stickyZIndex, 
            left: stickyLeft !== undefined ? stickyLeft : undefined 
          } : {}),
          ...headerStyle
        }}
      >
        {/* Render Icon only if applicable */}
        {iconContent && (
          <div
            className="ms-collapsible-icon"
            onClick={(e) => {
              if (!toggleOnHeaderClick && isCollapsible) {
                e.stopPropagation();
                handleToggle();
              }
            }}
          >
            {iconContent}
          </div>
        )}
        
        {/* Auto-adjust padding if icon is hidden */}
        <div 
          className="ms-collapsible-title" 
          style={{ 
            paddingLeft: iconContent ? '0' : '8px', 
            ...titleStyle 
          }}
        >
          {title}
        </div>
        
        {/* Unified Actions Rendering */}
        {(typeof actions === 'function' || Boolean(actions?.length) || rightActions) ? (
          <div className="ms-collapsible-actions" onClick={(e) => e.stopPropagation()}>
            {(typeof actions === 'function' || Boolean(actions?.length)) ? (
              <SidebarActions
                actions={actions}
                menuId={actionMenuId || `collapsible-${title?.toString().replace(/\s+/g, '-').toLowerCase() || 'actions'}`}
                maxOverflow={maxOverflow}
                menuOrigin={menuOrigin}
                iconSize={actionIconSize}
                iconGap={actionIconGap}
                buttonPadding={actionButtonPadding}
              />
            ) : null}
            {rightActions}
          </div>
        ) : null}
      </div>

      {/* Content Rendering */}
      {isExpanded && (
        <div
          className={`ms-collapsible-content ${showGuideLine ? 'with-guide-line' : ''}`}
          style={(fillHeight || constrainHeight) ? { flex: 1, minHeight: 0, overflow: 'hidden' } : {}}
        >
          {children}
        </div>
      )}
    </div>
  );
};