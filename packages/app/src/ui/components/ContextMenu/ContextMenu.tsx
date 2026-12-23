// src/ui/components/ContextMenu/ContextMenu.tsx

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { haptic } from '@monostudio/editor';
import './ContextMenu.css';
import { Icon } from '../Icon/IconRegistry';
import {
  useMenuStore,
  type MenuAnchorRect,
  type MenuItem,
  type MenuOrigin,
  rectToMenuAnchor,
} from '@/store/menuStore';
import { useBackButtonStore } from '@/store/backButtonStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { resolveContextMenuMetrics } from '@/core/theme/editorCssVars';
import { spawnClickShield } from '@/ui/utils/clickShield';
import { isRtl, t, useLocale } from '@/core/l10n';
import { getZoomedClientRect, getZoomedViewportSize } from '@/core/display/dpiScale';

/** Maps MenuOrigin → CSS transform-origin value. */
export const menuOriginToCss = (origin: MenuOrigin): string => {
  switch (origin) {
    case 'top-left':     return 'top left';
    case 'top-right':    return 'top right';
    case 'bottom-left':  return 'bottom left';
    case 'bottom-right': return 'bottom right';
    case 'top':          return 'top center';
    case 'bottom':       return 'bottom center';
    case 'left':         return 'center left';
    case 'right':        return 'center right';
    case 'center':       return 'center center';
    default:             return 'top left';
  }
};

export interface RootMenuLayout {
  left: number;
  top: number;
  maxHeight: number;
  effectiveOrigin: MenuOrigin;
}

const VIEWPORT_MARGIN = 8;
const CONTEXT_MENU_BASE_Z = 200500;
const SUBMENU_GHOST_CLICK_GUARD_MS = 420;
let globalLastSubmenuOpenAt = 0;

export function shouldAcceptMenuClick(params: {
  itemId: string;
  suppressedItemId: string | null;
  menuMountedAt: number;
  lastSubmenuOpenAt: number;
  now: number;
  detail: number;
}): boolean {
  if (params.suppressedItemId === params.itemId) return false;
  // Keyboard / assistive activation carries detail === 0 — always allow
  if (params.detail === 0) return true;
  // Ignore synthetic trailing click events fired right after a parent menu item opened this submenu
  if (params.now - params.menuMountedAt < SUBMENU_GHOST_CLICK_GUARD_MS) return false;
  if (params.now - params.lastSubmenuOpenAt < SUBMENU_GHOST_CLICK_GUARD_MS) return false;
  return true;
}

export function computeRootMenuLayout(params: {
  cursorX: number;
  cursorY: number;
  anchorRect?: MenuAnchorRect;
  menuWidth: number;
  menuHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  origin: MenuOrigin;
}): RootMenuLayout {
  const {
    cursorX,
    cursorY,
    anchorRect,
    menuWidth,
    menuHeight,
    viewportWidth,
    viewportHeight,
    origin,
  } = params;

  const maxHeight = Math.max(120, viewportHeight - VIEWPORT_MARGIN * 2);
  const clampedW = Math.min(menuWidth, Math.max(120, viewportWidth - VIEWPORT_MARGIN * 2));
  const clampedH = Math.min(menuHeight, maxHeight);
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - clampedW - VIEWPORT_MARGIN);
  const maxTop = Math.max(VIEWPORT_MARGIN, viewportHeight - clampedH - VIEWPORT_MARGIN);

  if (!anchorRect) {
    return {
      left: Math.max(VIEWPORT_MARGIN, Math.min(cursorX, maxLeft)),
      top: Math.max(VIEWPORT_MARGIN, Math.min(cursorY, maxTop)),
      maxHeight,
      effectiveOrigin: origin,
    };
  }

  let effectiveOrigin: MenuOrigin = origin;

  // Horizontal: cover clicked button from matching edge
  let left: number;
  const preferRightEdge = origin.endsWith('right');
  const preferCenterX = origin === 'center' || origin === 'top' || origin === 'bottom';

  if (preferCenterX) {
    left = anchorRect.left + anchorRect.width / 2 - clampedW / 2;
  } else if (preferRightEdge) {
    left = anchorRect.right - clampedW;
    if (left < VIEWPORT_MARGIN && anchorRect.left + clampedW <= viewportWidth - VIEWPORT_MARGIN) {
      left = anchorRect.left;
      effectiveOrigin = effectiveOrigin.replace('right', 'left') as MenuOrigin;
    }
  } else {
    left = anchorRect.left;
    if (left + clampedW > viewportWidth - VIEWPORT_MARGIN && anchorRect.right - clampedW >= VIEWPORT_MARGIN) {
      left = anchorRect.right - clampedW;
      effectiveOrigin = effectiveOrigin.replace('left', 'right') as MenuOrigin;
    }
  }
  left = Math.max(VIEWPORT_MARGIN, Math.min(left, maxLeft));

  // Vertical: cover clicked button directly from matching top/bottom corner
  let top: number;
  const preferBottomEdge = origin.startsWith('bottom');

  if (origin === 'center') {
    top = anchorRect.top + anchorRect.height / 2 - clampedH / 2;
  } else if (preferBottomEdge) {
    top = anchorRect.bottom - clampedH;
    if (top < VIEWPORT_MARGIN) {
      const spaceAbove = anchorRect.bottom - VIEWPORT_MARGIN;
      const spaceBelow = viewportHeight - anchorRect.top - VIEWPORT_MARGIN;
      if (spaceBelow > spaceAbove) {
        top = anchorRect.top;
        effectiveOrigin = effectiveOrigin.replace('bottom', 'top') as MenuOrigin;
      }
    }
  } else {
    top = anchorRect.top;
    if (top + clampedH > viewportHeight - VIEWPORT_MARGIN) {
      const spaceAbove = anchorRect.bottom - VIEWPORT_MARGIN;
      const spaceBelow = viewportHeight - anchorRect.top - VIEWPORT_MARGIN;
      if (spaceAbove > spaceBelow && anchorRect.bottom - clampedH >= VIEWPORT_MARGIN) {
        top = anchorRect.bottom - clampedH;
        effectiveOrigin = effectiveOrigin.startsWith('top')
          ? (effectiveOrigin.replace('top', 'bottom') as MenuOrigin)
          : effectiveOrigin;
      }
    }
  }
  top = Math.max(VIEWPORT_MARGIN, Math.min(top, maxTop));

  return { left, top, maxHeight, effectiveOrigin };
}

export function computeSubmenuLayout(params: {
  parentItemRect: MenuAnchorRect;
  menuWidth: number;
  menuHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  preferredSide: 'right' | 'left';
}): { left: number; top: number; maxHeight: number; resolvedSide: 'right' | 'left' } {
  const {
    parentItemRect,
    menuWidth,
    menuHeight,
    viewportWidth,
    viewportHeight,
    preferredSide,
  } = params;

  const maxHeight = Math.max(120, viewportHeight - VIEWPORT_MARGIN * 2);
  const clampedH = Math.min(menuHeight, maxHeight);
  const minOverlap = menuWidth * 0.1;
  let resolvedSide = preferredSide;
  let left =
    preferredSide === 'right'
      ? parentItemRect.right - 2
      : parentItemRect.left - menuWidth + 2;

  if (preferredSide === 'right' && left + menuWidth > viewportWidth - VIEWPORT_MARGIN) {
    if (parentItemRect.left > viewportWidth - parentItemRect.right) {
      resolvedSide = 'left';
      left = parentItemRect.left - menuWidth + 2;
      if (left < VIEWPORT_MARGIN) {
        left = Math.max(VIEWPORT_MARGIN, parentItemRect.left - menuWidth + minOverlap);
      }
    } else {
      left = Math.min(
        viewportWidth - menuWidth - VIEWPORT_MARGIN,
        Math.max(VIEWPORT_MARGIN, parentItemRect.right - minOverlap),
      );
    }
  } else if (preferredSide === 'left' && left < VIEWPORT_MARGIN) {
    if (viewportWidth - parentItemRect.right > parentItemRect.left) {
      resolvedSide = 'right';
      left = parentItemRect.right - 2;
      if (left + menuWidth > viewportWidth - VIEWPORT_MARGIN) {
        left = viewportWidth - menuWidth - VIEWPORT_MARGIN;
      }
    } else {
      left = VIEWPORT_MARGIN;
    }
  }

  left = Math.max(VIEWPORT_MARGIN, Math.min(left, Math.max(VIEWPORT_MARGIN, viewportWidth - menuWidth - VIEWPORT_MARGIN)));
  const rawTop = parentItemRect.top - 4;
  const maxTop = Math.max(VIEWPORT_MARGIN, viewportHeight - clampedH - VIEWPORT_MARGIN);
  const top = Math.max(VIEWPORT_MARGIN, Math.min(rawTop, maxTop));

  return { left, top, maxHeight, resolvedSide };
}

export interface ContextMenuProps {
  /** Array containing actionable hierarchical options or divider structures. */
  items: MenuItem[];

  /** Initial anchoring vector context (such as pixel mapping coordinates: `left`, `top`). */
  style?: React.CSSProperties;

  /** Trigger button bounding rect when opened via button / three-dot click. */
  anchorRect?: MenuAnchorRect;

  /** Flag signaling if the current component instance is spawned as a child sub-menu flyout. */
  isNested?: boolean;

  /** Nesting depth (0 for root, 1+ for submenus). */
  depth?: number;

  /** Parent menu item rect used to portal nested submenus cleanly to document.body. */
  parentAnchorRect?: MenuAnchorRect;

  /** True while the exit animation should play (forwarded from the store's isClosing). */
  isClosing?: boolean;

  /**
   * Scale-animation anchor for this panel.
   */
  origin?: MenuOrigin;

  /**
   * @deprecated Use `origin` instead.
   */
  openSide?: 'right' | 'left';

  /** Preserve active editor/terminal focus and virtual keyboard when interacting with this menu. */
  keepFocus?: boolean;
}

// ── Separator guard ───────────────────────────────────────────────────────────
// Removes: leading separators, trailing separators, consecutive separators.
export const trimSeparators = (items: MenuItem[]): MenuItem[] =>
  items
    .reduce<MenuItem[]>((acc, item) => {
      if (item.type === 'separator') {
        if (acc.length === 0) return acc;
        if (acc[acc.length - 1]?.type === 'separator') return acc;
      }
      acc.push(item);
      return acc;
    }, [])
    .filter((item, idx, arr) =>
      item.type !== 'separator' || arr.slice(idx + 1).some((r) => r.type !== 'separator'),
    );

export const ContextMenu: React.FC<ContextMenuProps> = ({
  items,
  style,
  anchorRect,
  isNested = false,
  depth = 0,
  parentAnchorRect,
  isClosing,
  origin,
  openSide,
  keepFocus = false,
}) => {
  const closeMenu = useMenuStore((s) => s.closeMenu);
  const settings = useSettingsStore((s) => s.settings);
  const userOverrides = useSettingsStore((s) => s.userOverrides);
  const workspaceOverrides = useSettingsStore((s) => s.workspaceOverrides);

  const overriddenKeys = useMemo(
    () => new Set([...Object.keys(userOverrides), ...Object.keys(workspaceOverrides)]),
    [userOverrides, workspaceOverrides],
  );
  const menuMetrics = useMemo(
    () => resolveContextMenuMetrics(settings, overriddenKeys),
    [settings, overriddenKeys],
  );
  const menuAnimation = String(settings['workbench.contextMenu.animation'] ?? 'spring');
  const menuIconSize = menuMetrics.iconSize;

  useLocale();
  const rtl = isRtl();

  const menuRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const initialOrigin: MenuOrigin =
    origin ??
    (openSide === 'left' ? 'top-right' : openSide === 'right' ? 'top-left' : 'top-left');

  const [resolvedOrigin, setResolvedOrigin] = useState<MenuOrigin>(initialOrigin);
  const [scrollMaxHeight, setScrollMaxHeight] = useState<number | undefined>(undefined);
  const [adjustedStyle, setAdjustedStyle] = useState<React.CSSProperties>(() => ({
    position: 'fixed',
    zIndex: CONTEXT_MENU_BASE_Z + depth * 4,
    left: style?.left ?? 0,
    top: style?.top ?? 0,
  }));

  const [activeSub, setActiveSub] = useState<{
    id: string;
    rect: MenuAnchorRect;
    side: 'right' | 'left';
  } | null>(null);

  const overlayArmedRef = useRef(false);
  const mountedAtRef = useRef(typeof performance !== 'undefined' ? performance.now() : Date.now());
  const pointerDownRef = useRef<{
    id: string;
    pointerId: number;
    x: number;
    y: number;
  } | null>(null);
  const suppressClickRef = useRef<string | null>(null);

  // Reset submenu & refresh mount timestamp when root items change
  useEffect(() => {
    mountedAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
    setActiveSub(null);
  }, [items]);

  // ─── 0. INSTANT-CLOSE SAFEGUARD (root menu only) ────────────────────────
  useLayoutEffect(() => {
    if (isNested || !isClosing) return;
    const el = panelRef.current;
    if (!el) return;
    const computed = getComputedStyle(el);
    const hasNoExitAnimation =
      computed.animationName === 'none' ||
      computed.animationDuration.split(',').every((d) => parseFloat(d) === 0);
    if (hasNoExitAnimation) {
      useMenuStore.getState().finalizeClose();
    }
  }, [isClosing, isNested]);

  // ─── 1. BOUNDARY LOGIC, AUTO-HEIGHT & ANCHOR POSITIONING ────────────────
  const recalculatePosition = useCallback(() => {
    const shell = menuRef.current;
    const panel = panelRef.current;
    if (!shell) return;

    const rect = getZoomedClientRect(shell);
    const measuredW = rect.width || menuMetrics.minWidth;
    const scrollEl = panel?.querySelector('.ms-context-menu-scroll') as HTMLElement | null;
    const contentH = scrollEl
      ? scrollEl.scrollHeight + menuMetrics.containerPadding * 2
      : rect.height;
    const measuredH = Math.max(rect.height, contentH);
    const viewport = getZoomedViewportSize();

    if (!isNested) {
      const layout = computeRootMenuLayout({
        cursorX: Number(style?.left) || 0,
        cursorY: Number(style?.top) || 0,
        anchorRect,
        menuWidth: measuredW,
        menuHeight: measuredH,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        origin: initialOrigin,
      });

      setResolvedOrigin(layout.effectiveOrigin);
      setScrollMaxHeight(Math.max(96, layout.maxHeight - menuMetrics.containerPadding * 2));
      setAdjustedStyle({
        position: 'fixed',
        zIndex: CONTEXT_MENU_BASE_Z,
        left: layout.left,
        top: layout.top,
        maxHeight: layout.maxHeight,
      });
    } else if (parentAnchorRect) {
      const preferredSide = openSide ?? (initialOrigin.endsWith('right') ? 'left' : 'right');
      const subLayout = computeSubmenuLayout({
        parentItemRect: parentAnchorRect,
        menuWidth: measuredW,
        menuHeight: measuredH,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        preferredSide,
      });

      setResolvedOrigin(subLayout.resolvedSide === 'right' ? 'top-left' : 'top-right');
      setScrollMaxHeight(Math.max(96, subLayout.maxHeight - menuMetrics.containerPadding * 2));
      setAdjustedStyle({
        position: 'fixed',
        zIndex: CONTEXT_MENU_BASE_Z + depth * 4,
        left: subLayout.left,
        top: subLayout.top,
        maxHeight: subLayout.maxHeight,
      });
    }
  }, [
    anchorRect,
    depth,
    initialOrigin,
    isNested,
    menuMetrics.containerPadding,
    menuMetrics.minWidth,
    openSide,
    parentAnchorRect,
    style?.left,
    style?.top,
  ]);

  useLayoutEffect(() => {
    recalculatePosition();
  }, [recalculatePosition, items]);

  useEffect(() => {
    window.addEventListener('resize', recalculatePosition);
    return () => window.removeEventListener('resize', recalculatePosition);
  }, [recalculatePosition]);

  // ─── 1b. ARM OVERLAY (root only) ─────────────────────────────────────────
  useEffect(() => {
    if (isNested) return;
    overlayArmedRef.current = false;
    let cancelled = false;
    let raf2 = 0;
    let timer = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        timer = window.setTimeout(() => {
          if (!cancelled) overlayArmedRef.current = true;
        }, 40);
      });
    });
    return () => {
      cancelled = true;
      overlayArmedRef.current = false;
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      if (timer) window.clearTimeout(timer);
    };
  }, [isNested, items]);

  // ─── 1c. OUTSIDE-INTERACTION CLOSE (root menu only) ─────────────────────
  useEffect(() => {
    if (isNested) return;

    const isInside = (target: EventTarget | null) =>
      target instanceof Element && !!target.closest('.ms-context-menu-shell');

    const handleOutsideMouseDown = (e: MouseEvent) => {
      if (!isInside(e.target)) {
        if (!overlayArmedRef.current) return;
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        spawnClickShield();
      }
    };

    const handleOutsideContextMenu = (e: MouseEvent) => {
      if (!isInside(e.target)) {
        if (!overlayArmedRef.current) return;
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        spawnClickShield();
      }
    };

    document.addEventListener('mousedown', handleOutsideMouseDown, true);
    document.addEventListener('contextmenu', handleOutsideContextMenu, true);

    return () => {
      document.removeEventListener('mousedown', handleOutsideMouseDown, true);
      document.removeEventListener('contextmenu', handleOutsideContextMenu, true);
    };
  }, [isNested, closeMenu]);

  // ─── 2. MAIN MENU BACK BUTTON HANDLE ───────────────────────────────────────
  useEffect(() => {
    if (!isNested && items.length > 0) {
      haptic('selection');
      const handlerId = 'global-context-menu-handler';

      useBackButtonStore.getState().push(handlerId, () => {
        closeMenu();
        return true;
      });

      return () => {
        useBackButtonStore.getState().remove(handlerId);
      };
    }
  }, [isNested, items.length, closeMenu]);

  // ─── 3. SUB-MENU HIERARCHICAL BACK BUTTON HANDLE ───────────────────────────
  useEffect(() => {
    if (activeSub?.id) {
      const handlerId = `context-menu-sub-${depth}-${activeSub.id}`;

      useBackButtonStore.getState().push(handlerId, () => {
        setActiveSub(null);
        return true;
      });

      return () => {
        useBackButtonStore.getState().remove(handlerId);
      };
    }
  }, [activeSub?.id, depth]);

  const computeSubSide = useCallback(
    (rect: { left: number; right: number }): 'right' | 'left' => {
      const vw = getZoomedViewportSize().width;
      if (rtl) {
        if (rect.left - 220 < 0 && rect.right + 220 < vw) return 'right';
        return 'left';
      }
      if (rect.right + 220 > vw && rect.left - 220 > 0) return 'left';
      return 'right';
    },
    [rtl],
  );

  const activateItem = useCallback(
    (item: MenuItem, el: HTMLElement | null) => {
      if (item.disabled) return;
      const hasChildren = !!item.children?.length;
      if (hasChildren) {
        if (activeSub?.id === item.id) {
          setActiveSub(null);
          return;
        }
        const rect = el ? getZoomedClientRect(el) : undefined;
        const anchor = rectToMenuAnchor(rect);
        if (anchor && rect) {
          globalLastSubmenuOpenAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
          setActiveSub({
            id: item.id,
            rect: anchor,
            side: computeSubSide(rect),
          });
        }
        return;
      }
      if (item.onClick) item.onClick(item.data);
      closeMenu();
    },
    [activeSub?.id, closeMenu, computeSubSide],
  );

  if (items.length === 0 && !isNested) return null;

  const transformOrigin = menuOriginToCss(resolvedOrigin);
  const visibleItems = trimSeparators(items);
  const activeChildItem = activeSub
    ? visibleItems.find((it) => it.id === activeSub.id && it.children?.length)
    : undefined;

  const menuShell = (
    <div
      ref={menuRef}
      className="ms-context-menu-shell"
      style={adjustedStyle}
      data-mono-keep-focus={keepFocus ? 'true' : undefined}
      onMouseDown={keepFocus ? (e) => e.preventDefault() : undefined}
      onPointerDown={
        keepFocus
          ? (e) => {
              if (e.pointerType !== 'touch') e.preventDefault();
            }
          : undefined
      }
    >
      <div
        ref={panelRef}
        data-menu-anim={menuAnimation}
        data-menu-style={menuMetrics.style}
        className={`ms-context-menu${isClosing ? ' ms-context-menu--closing' : ''}`}
        style={{ transformOrigin }}
        onAnimationEnd={() => {
          if (!isNested && isClosing) {
            useMenuStore.getState().finalizeClose();
          }
        }}
      >
        <div
          className="ms-context-menu-scroll"
          style={scrollMaxHeight ? { maxHeight: `${scrollMaxHeight}px` } : undefined}
        >
          {visibleItems.map((item, index) => {
            if (item.type === 'separator') {
              return <div key={`sep-${item.id}-${index}`} className="ms-menu-separator" />;
            }

            const hasChildren = !!item.children?.length;
            const isSubOpen = activeSub?.id === item.id;

            return (
              <div
                key={item.id}
                role="menuitem"
                aria-disabled={item.disabled || undefined}
                aria-haspopup={hasChildren || undefined}
                aria-expanded={hasChildren ? isSubOpen : undefined}
                className={`ms-context-menu-item ms-touch-item ${item.disabled ? 'disabled' : ''} ${isSubOpen ? 'active-sub' : ''}`}
                onPointerEnter={(e) => {
                  if (e.pointerType !== 'mouse') return;
                  if (hasChildren) {
                    const rect = getZoomedClientRect(e.currentTarget);
                    const anchor = rectToMenuAnchor(rect);
                    if (anchor) {
                      setActiveSub({
                        id: item.id,
                        rect: anchor,
                        side: computeSubSide(rect),
                      });
                    }
                  } else if (activeSub) {
                    setActiveSub(null);
                  }
                }}
                onPointerDown={(e) => {
                  if (e.pointerType === 'mouse' && e.button !== 0) return;
                  if (keepFocus && e.pointerType !== 'touch') e.preventDefault();
                  pointerDownRef.current = {
                    id: item.id,
                    pointerId: e.pointerId,
                    x: e.clientX,
                    y: e.clientY,
                  };
                }}
                onPointerUp={(e) => {
                  const down = pointerDownRef.current;
                  if (!down || down.id !== item.id || down.pointerId !== e.pointerId) return;
                  pointerDownRef.current = null;
                  const dist = Math.hypot(e.clientX - down.x, e.clientY - down.y);
                  if (dist > 8) return;

                  suppressClickRef.current = item.id;
                  if (hasChildren) {
                    globalLastSubmenuOpenAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
                  }
                  window.setTimeout(() => {
                    if (suppressClickRef.current === item.id) {
                      suppressClickRef.current = null;
                    }
                  }, SUBMENU_GHOST_CLICK_GUARD_MS);

                  e.preventDefault();
                  e.stopPropagation();
                  activateItem(item, e.currentTarget);
                }}
                onPointerCancel={() => {
                  pointerDownRef.current = null;
                }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
                  const allowed = shouldAcceptMenuClick({
                    itemId: item.id,
                    suppressedItemId: suppressClickRef.current,
                    menuMountedAt: mountedAtRef.current,
                    lastSubmenuOpenAt: globalLastSubmenuOpenAt,
                    now,
                    detail: e.detail,
                  });
                  if (suppressClickRef.current === item.id) {
                    suppressClickRef.current = null;
                  }
                  if (!allowed) return;
                  activateItem(item, e.currentTarget);
                }}
              >
                <div
                  className="ms-menu-icon-slot"
                  style={{ width: `${Math.max(20, menuIconSize + 4)}px`, flexShrink: 0 }}
                >
                  {item.checked ? (
                    <Icon name="check" size={menuIconSize} />
                  ) : item.icon ? (
                    <Icon name={item.icon as any} size={menuIconSize} />
                  ) : null}
                </div>

                <div className="ms-menu-label">{item.label ? t(item.label) : ''}</div>
                {item.shortcut && <div className="ms-menu-shortcut">{item.shortcut}</div>}

                {hasChildren && (
                  <div className="ms-menu-icon-slot" style={{ width: '16px', marginInlineStart: '10px' }}>
                    <Icon name={rtl ? 'chevron-left' : 'chevron-right'} size={menuIconSize} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );

  const subPortal =
    activeSub && activeChildItem?.children?.length && typeof document !== 'undefined'
      ? createPortal(
          <ContextMenu
            items={trimSeparators(activeChildItem.children)}
            isNested={true}
            depth={depth + 1}
            parentAnchorRect={activeSub.rect}
            isClosing={isClosing}
            keepFocus={keepFocus}
            openSide={activeSub.side}
            origin={activeSub.side === 'right' ? 'top-left' : 'top-right'}
          />,
          document.body,
        )
      : null;

  if (isNested) {
    return (
      <>
        {menuShell}
        {subPortal}
      </>
    );
  }

  return (
    <>
      <div
        className="ms-context-menu-overlay"
        aria-hidden="true"
        data-mono-keep-focus={keepFocus ? 'true' : undefined}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!overlayArmedRef.current) return;
          closeMenu();
          spawnClickShield();
        }}
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!overlayArmedRef.current) return;
          closeMenu();
          spawnClickShield();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!overlayArmedRef.current) return;
          closeMenu();
          spawnClickShield();
        }}
        onTouchStart={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!overlayArmedRef.current) return;
          closeMenu();
          spawnClickShield();
        }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!overlayArmedRef.current) return;
          closeMenu();
          spawnClickShield();
        }}
      />
      {menuShell}
      {subPortal}
    </>
  );
};