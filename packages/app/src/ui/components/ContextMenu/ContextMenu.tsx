// src/ui/components/ContextMenu/ContextMenu.tsx

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { haptic } from '@mono/editor';
import './ContextMenu.css';
import { Icon } from '../Icon/IconRegistry';
import { useMenuStore, type MenuItem, type MenuOrigin } from '@/store/menuStore';
import { useBackButtonStore } from '@/store/backButtonStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { spawnClickShield } from '@/ui/utils/clickShield';
import { isRtl, t, useLocale } from '@/core/l10n';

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

/**
 * Interface definition holding requirements for the ContextMenu context layer.
 */
export interface ContextMenuProps {
  /** Array containing actionable hierarchical options or divider structures. */
  items: MenuItem[];

  /** Initial anchoring vector context (such as pixel mapping coordinates: `left`, `top`). */
  style?: React.CSSProperties;

  /** Flag signaling if the current component instance is spawned as a child sub-menu flyout. */
  isNested?: boolean;

  /** True while the exit animation should play (forwarded from the store's isClosing). */
  isClosing?: boolean;

  /**
   * Scale-animation anchor for this panel.
   * Prefer `origin` over legacy `openSide`.
   * - `top-left` / `top-right` — standard context menus
   * - `bottom-left` / `bottom-right` — activity-bar / bottom chrome
   * - `top` / `bottom` / `left` / `right` / `center` — edge & center
   */
  origin?: MenuOrigin;

  /**
   * @deprecated Use `origin` instead.
   * Legacy submenu side: `'right'` → origin `top-left`, `'left'` → origin `top-right`.
   */
  openSide?: 'right' | 'left';

  /** Preserve active editor/terminal focus and virtual keyboard when interacting with this menu. */
  keepFocus?: boolean;
}

/**
 * Native MS Code Context Menu Engine.
 * Features an intelligent dynamic positioning system with automatic screen-boundary guardrails.
 * * * **Smart Boundary Matrix:** Automatically flips (`left`/`right`) or clamps sub-menus near screen edges while enforcing a minimum 10% overlap connection to ensure layout integrity.
 * * **Hardware Back Button Interceptor:** Mounts a virtual hierarchical lifecycle layer onto the native mobile stack, allowing users to dismiss flyouts level-by-level without exiting the app frame.
 * * @example
 * ```tsx
 * const { ContextMenu } = mscode.ui.components;
 * * // Spawning a standalone root Context Menu
 * <ContextMenu 
 * items={[
 * { id: 'copy', label: 'Copy Text', icon: 'copy', onClick: () => {} },
 * { id: 'sep1', type: 'separator' },
 * { id: 'ref', label: 'Find References...', children: [...] }
 * ]} 
 * style={{ top: 120, left: 45 }} 
 * />
 * ```
 */
// ── Separator guard ───────────────────────────────────────────────────────────
// Removes: leading separators, trailing separators, consecutive separators.
export const trimSeparators = (items: MenuItem[]): MenuItem[] =>
  items
    .reduce<MenuItem[]>((acc, item) => {
      if (item.type === 'separator') {
        if (acc.length === 0) return acc;                          // leading
        if (acc[acc.length - 1]?.type === 'separator') return acc; // consecutive
      }
      acc.push(item);
      return acc;
    }, [])
    .filter((item, idx, arr) =>                                    // trailing
      item.type !== 'separator' || arr.slice(idx + 1).some(r => r.type !== 'separator')
    );

export const ContextMenu: React.FC<ContextMenuProps> = ({
  items,
  style,
  isNested,
  isClosing,
  origin,
  openSide,
  keepFocus = false,
}) => {
  // Selector (not the whole store) so this component only re-renders when
  // closeMenu itself changes identity — not on every unrelated store mutation
  // (e.g. registerMenuItem calls happening anywhere else in the app).
  const closeMenu = useMenuStore((s) => s.closeMenu);
  const menuAnimation = useSettingsStore(
    (s) => String(s.settings['workbench.contextMenu.animation'] ?? 'scale'),
  );
  const menuFontSize = useSettingsStore(
    (s) => Number(s.settings['workbench.contextMenu.fontSize'] ?? 13) || 13,
  );
  const menuIconSize = Math.max(12, Math.min(20, Math.round(menuFontSize * 1.08)));
  useLocale();
  const rtl = isRtl();
  
  const menuRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [adjustedStyle, setAdjustedStyle] = useState<React.CSSProperties>(
    isNested ? (style || {}) : { position: 'fixed', ...style }
  );
  
  const [activeSubId, setActiveSubId] = useState<string | null>(null);
  const [subPosition, setSubPosition] = useState<'right' | 'left'>(rtl ? 'left' : 'right');
  // Overlay starts with pointer-events:none so the opening contextmenu event
  // is not retargeted onto it (would close the menu immediately). After the
  // opening gesture finishes, we arm it so it blocks the app underneath and
  // swallows further contextmenu/mousedown — otherwise the overlay is a no-op
  // and "disable while menu open" never works.
  const overlayArmedRef = useRef(false);

  // Resolve animation origin:
  // 1) explicit `origin` prop  2) legacy openSide  3) default top-left
  const resolvedOrigin: MenuOrigin =
    origin ??
    (openSide === 'left' ? 'top-right' : openSide === 'right' ? 'top-left' : 'top-left');
  const transformOrigin = menuOriginToCss(resolvedOrigin);

  // ─── 0. INSTANT-CLOSE SAFEGUARD (root menu only) ────────────────────────
  // If the exit animation is effectively zero-length (duration 0, or no
  // animation at all), don't wait on `animationend` -- some browsers are
  // inconsistent about firing that event for a 0s animation. Checking the
  // computed style here, synchronously before paint, guarantees the close
  // is genuinely instant with zero perceptible lag whenever the stylesheet
  // says it should be, and still defers to the animationend handler below
  // for any real (>0s) exit animation.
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

  // ─── 1. BOUNDARY LOGIC & SMART OVERLAP ───────────────────────────────────
  // useLayoutEffect fires synchronously after DOM mutations and before the
  // browser paints, so the corrected position is applied in the same frame as
  // the initial render — eliminating the jump/blink caused by useEffect.
  useLayoutEffect(() => {
    if (menuRef.current) {
      const rect = menuRef.current.getBoundingClientRect();

      if (!isNested && style) {
        // ── Main Menu: Absolute Constraints ──
        let newLeft = Number(style.left) || 0;
        let newTop = Number(style.top) || 0;

        if (newLeft + rect.width > window.innerWidth) newLeft = window.innerWidth - rect.width - 10;
        if (newLeft < 0) newLeft = 10; // Left Side Protection

        if (newTop + rect.height > window.innerHeight) newTop = window.innerHeight - rect.height - 10;
        if (newTop < 0) newTop = 10; // Top Side Protection

        setAdjustedStyle({ position: 'fixed', ...style, left: newLeft, top: newTop });
      } else if (isNested) {
        // ── Sub-Menu: Transform Shift Constraints ──
        let xOffset = 0;
        let yOffset = 0;

        // Vertical Check
        if (rect.bottom > window.innerHeight) yOffset = window.innerHeight - rect.bottom - 10;
        if (rect.top + yOffset < 0) yOffset = -rect.top + 10;

        // Horizontal Check with Smart Overlap (Minimum 10% touch, no blind centering)
        const parentItem = menuRef.current.parentElement?.closest('.ms-context-menu-item');
        const parentMenu = parentItem?.closest('.ms-context-menu-shell');

        if (parentItem && parentMenu) {
          const parentItemRect = parentItem.getBoundingClientRect();
          const parentMenuRect = parentMenu.getBoundingClientRect();
          
          // Current absolute position without xOffset
          const currentLeft = subPosition === 'right' ? parentItemRect.right : parentItemRect.left - rect.width;
          const currentRight = currentLeft + rect.width;

          let targetLeft = currentLeft;
          const minOverlap = rect.width * 0.1; // 10% minimum touch connection

          if (subPosition === 'right') {
            if (currentRight > window.innerWidth) {
              // If there's more space on the left side of the screen, flip it completely
              if (parentItemRect.left > (window.innerWidth - parentItemRect.right)) {
                targetLeft = parentItemRect.left - rect.width;
                if (targetLeft < 10) {
                  targetLeft = 10;
                  // Ensure minimum 10% overlap touch with parent menu left boundary
                  const minRight = parentMenuRect.left + minOverlap;
                  if (targetLeft + rect.width < minRight) targetLeft = minRight - rect.width;
                }
              } else {
                // Stay on right but clamp to screen edge
                targetLeft = window.innerWidth - rect.width - 10;
                // Keep at least 10% touch connection with parent menu right edge
                const maxLeft = parentMenuRect.right - minOverlap;
                if (targetLeft > maxLeft) targetLeft = maxLeft;
              }
            }
          } else {
            // subPosition === 'left'
            if (currentLeft < 0) {
              // If there's more space on the right side of the screen, flip it completely
              if ((window.innerWidth - parentItemRect.right) > parentItemRect.left) {
                targetLeft = parentItemRect.right;
                if (targetLeft + rect.width > window.innerWidth - 10) {
                  targetLeft = window.innerWidth - rect.width - 10;
                  // Keep at least 10% touch connection with parent menu right side
                  const minLeft = parentMenuRect.right - minOverlap;
                  if (targetLeft < minLeft) targetLeft = minLeft;
                }
              } else {
                // Stay on left but clamp to screen edge
                targetLeft = 10;
                // Ensure minimum 10% overlap touch with parent menu left side
                const minRight = parentMenuRect.left + minOverlap;
                if (targetLeft + rect.width < minRight) targetLeft = minRight - rect.width;
              }
            }
          }

          const naturalLeft = subPosition === 'right' ? parentItemRect.right : parentItemRect.left - rect.width;
          xOffset = targetLeft - naturalLeft;
        } else {
          // Fallback if DOM hierarchy fails
          if (rect.right > window.innerWidth) xOffset = window.innerWidth - rect.right - 10;
          if (rect.left < 0) xOffset = -rect.left + 10;
        }

        setAdjustedStyle({ ...style, transform: `translate(${xOffset}px, ${yOffset}px)` });
      }
    }
  }, [style, isNested, items, subPosition]);
  
  // ─── 1b. ARM OVERLAY (root only) ─────────────────────────────────────────
  // Mount with pointer-events:none; arm only after the opening gesture has
  // fully dispatched so we never close on the same contextmenu that opened us.
  useEffect(() => {
    if (isNested) return;
    overlayArmedRef.current = false;
    let cancelled = false;
    let raf2 = 0;
    let timer = 0;
    // Double-rAF: after layout + paint, then a short delay for WebView
    // long-press → contextmenu ordering quirks.
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        timer = window.setTimeout(() => {
          if (!cancelled) overlayArmedRef.current = true;
        }, 50);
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
  // Document capture listeners close the menu on outside mousedown/contextmenu.
  // Overlay (when armed) also blocks the app and swallows those events.
  useEffect(() => {
    if (isNested) return; // only the root menu owns this; submenus render inside its DOM subtree

    const isInside = (target: EventTarget | null) =>
      !!menuRef.current && target instanceof Node && menuRef.current.contains(target);

    const handleOutsideMouseDown = (e: MouseEvent) => {
      if (!isInside(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        spawnClickShield();
      }
    };

    const handleOutsideContextMenu = (e: MouseEvent) => {
      if (!isInside(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        spawnClickShield();
      }
    };

    // Capture phase: runs before the event can bubble anywhere else,
    // including through the overlay.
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
        return true; // prevent from app exit
      });

      return () => {
        useBackButtonStore.getState().remove(handlerId);
      };
    }
  }, [isNested, items.length, closeMenu]);

  // ─── 3. SUB-MENU HIERARCHICAL BACK BUTTON HANDLE ───────────────────────────
  useEffect(() => {
    if (activeSubId) {
      const handlerId = `context-menu-sub-${activeSubId}`;

      // Push sub-menu closer to stack layer
      useBackButtonStore.getState().push(handlerId, () => {
        setActiveSubId(null); // Just close the sub menu layer first
        return true;          // Consume event
      });

      return () => {
        useBackButtonStore.getState().remove(handlerId);
      };
    }
  }, [activeSubId]);

  if (items.length === 0 && !isNested) return null;

  return (
    <>
      {!isNested && (
        // Blocks interaction with the underlying app whenever the menu is open.
        // Always intercepts events so underlying controls cannot be touched;
        // waits until overlayArmed before dismissing so opening long-press doesn't close it.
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
      )}

      <div
        ref={menuRef}
        className="ms-context-menu-shell"
        style={adjustedStyle}
        data-mono-keep-focus={keepFocus ? 'true' : undefined}
        onMouseDown={keepFocus ? (e) => { e.preventDefault(); } : undefined}
        onPointerDown={keepFocus ? (e) => { if (e.pointerType !== 'touch') e.preventDefault(); } : undefined}
      >
      <div
        ref={panelRef}
        data-menu-anim={menuAnimation}
        className={`ms-context-menu${isClosing ? ' ms-context-menu--closing' : ''}`}
        style={{ overflow: 'visible', transformOrigin }}
        onAnimationEnd={() => {
          // Only the root menu owns the store's isOpen/isClosing lifecycle;
          // a nested submenu's own animationend (e.g. its opening animation)
          // must never tear down the whole menu tree.
          if (!isNested && isClosing) {
            useMenuStore.getState().finalizeClose();
          }
        }}
      >
        {trimSeparators(items).map((item, index) => {
          if (item.type === 'separator') return <div key={`sep-${item.id}-${index}`} className="ms-menu-separator" />;

          const hasChildren = !!item.children?.length;

          return (
            <div 
              key={item.id} 
              className={`ms-context-menu-item ms-touch-item ${item.disabled ? 'disabled' : ''} ${activeSubId === item.id ? 'active-sub' : ''}`} 
              style={{ position: 'relative' }} 
              onMouseEnter={(e) => {
                if (hasChildren) {
                  setActiveSubId(item.id);
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (rtl) {
                    if (rect.left - 220 < 0 && rect.right + 220 < window.innerWidth) {
                      setSubPosition('right');
                    } else {
                      setSubPosition('left');
                    }
                  } else if (rect.right + 220 > window.innerWidth && rect.left - 220 > 0) {
                    setSubPosition('left');
                  } else {
                    setSubPosition('right');
                  }
                }
              }}
              onMouseLeave={() => hasChildren && setActiveSubId(null)}
              onClick={(e) => {
                e.preventDefault(); e.stopPropagation();
                if (item.disabled) return; 
                if (hasChildren) {
                  setActiveSubId(activeSubId === item.id ? null : item.id);
                  return;
                }
                if (item.onClick) item.onClick(item.data);
                closeMenu(); 
              }}
            >
             <div className="ms-menu-icon-slot" style={{ width: '24px', flexShrink: 0 }}>
               {item.checked ? <Icon name="check" size={menuIconSize} /> : item.icon ? <Icon name={item.icon as any} size={menuIconSize} /> : null}
             </div>

              <div className="ms-menu-label">{item.label ? t(item.label) : ''}</div>
              {item.shortcut && <div className="ms-menu-shortcut">{item.shortcut}</div>}

              {hasChildren && (
                <div className="ms-menu-icon-slot" style={{ width: '16px', marginInlineStart: '10px' }}>
                  <Icon name={rtl ? 'chevron-left' : 'chevron-right'} size={menuIconSize} />
                </div>
              )}

              {hasChildren && activeSubId === item.id && item.children && (
                <div style={{
                    position: 'absolute',
                    top: '-4px',
                    left: subPosition === 'right' ? '100%' : 'auto',
                    right: subPosition === 'left' ? '100%' : 'auto',
                    padding: subPosition === 'right' ? '0 0 0 4px' : '0 4px 0 0',
                    zIndex: 1000
                }}>
                  <ContextMenu
                    items={trimSeparators(item.children)}
                    isNested={true}
                    isClosing={isClosing}
                    keepFocus={keepFocus}
                    style={{ position: 'relative', left: 'auto', top: 'auto' }}
                    // Sub-menu to the right grows from top-left; to the left from top-right
                    origin={subPosition === 'right' ? 'top-left' : 'top-right'}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
      </div>
    </>
  );
};