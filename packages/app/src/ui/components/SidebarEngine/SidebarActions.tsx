// src/ui/components/SidebarEngine/SidebarActions.tsx
//
// Actions = a menu rendered inline.
// - Uses MenuItem[] (same as ContextMenu/menuStore) — zero separate type needed.
// - Separators between visible icons render as a thin | pipe (not counted as overflow).
// - Items beyond maxOverflow go into a ⋮ context menu (with submenu support).
// - External code can inject items via: menuStore.registerMenuItem(menuId, item)
//   The menuId is: "sidebar/<activityBarId>/<sectionId>/actions"
//             or: "sidebar/<activityBarId>/header/actions"

import React, { useRef, useState } from 'react';
import { haptic } from '@monostudio/editor';
import { Icon }             from '@/ui/components/Icon/IconRegistry';
import {
  getResolvedMenu,
  rectToMenuAnchor,
  useMenuStore,
  type MenuItem,
  type MenuOpenOptions,
  type MenuOrigin,
} from '@/store/menuStore';
import { t, useLocale }     from '@/core/l10n';

// ─── Props ────────────────────────────────────────────────────────────────────

interface SidebarActionsProps {
  /** MenuItem[] or dynamic factory returning latest MenuItem[] */
  actions:      MenuItem[] | (() => MenuItem[]);
  /**
   * Stable ID used for:
   *   1. The overflow context menu  (openMenu(menuId, …))
   *   2. External registration      (registerMenuItem(menuId, item))
   *
   * Convention: "sidebar/<activityBarId>/<sectionId>/actions"
   *          or "sidebar/<activityBarId>/header/actions"
   */
  menuId:       string;
  /** Max non-separator icons before collapsing into ⋮. Default 3. */
  maxOverflow?: number;
  /**
   * Scale-animation origin for overflow / submenu context menus.
   * TopTitle (top-right chrome) should pass `'top-right'`.
   * Default: `'top-left'`.
   */
  menuOrigin?: MenuOrigin;
  /** Icon size in px for inline and overflow icons. Default 18. */
  iconSize?: number;
  /** CSS gap between inline action icons. Default '8px'. */
  iconGap?: string;
  /** CSS padding on each action icon button. Default '4px'. */
  buttonPadding?: string;
}

// ─── Inline separator ─────────────────────────────────────────────────────────

const InlineSeparator: React.FC = () => (
  <span style={{
    display:    'inline-flex',
    alignItems: 'center',
    padding:    '0 2px',
    color:      'var(--ms-separator, #444)',
    fontSize:   '12px',
    userSelect: 'none',
    opacity:    0.5,
  }}>
    |
  </span>
);

// ─── Single inline action button ──────────────────────────────────────────────

const ActionButton: React.FC<{
  item:    MenuItem;
  menuId:  string;
  menuOrigin?: MenuOrigin;
  iconSize: number;
  buttonPadding: string;
  openMenu: (
    menuId: string,
    x: number,
    y: number,
    defaultItems?: any[],
    origin?: MenuOrigin,
    options?: MenuOpenOptions,
  ) => void;
}> = ({ item, menuId, menuOrigin = 'top-left', iconSize, buttonPadding, openMenu }) => {
  const btnRef = useRef<HTMLSpanElement>(null);
  const [popping, setPopping] = useState(false);
  const timerRef = useRef<number | null>(null);

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (item.disabled) return;

    haptic('light');
    setPopping(false);
    requestAnimationFrame(() => setPopping(true));
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setPopping(false), 240);

    if (item.children?.length) {
      const rect = btnRef.current?.getBoundingClientRect();
      const MENU_MIN_W = 220;
      const x =
        menuOrigin === 'top-right' || menuOrigin === 'bottom-right'
          ? (rect?.right ?? e.clientX) - MENU_MIN_W
          : (rect?.left ?? e.clientX);
      const y = rect?.top ?? e.clientY;
      openMenu(`${menuId}/sub-${item.id}`, x, y, item.children, menuOrigin, {
        anchorRect: rectToMenuAnchor(rect),
      });
    } else {
      item.onClick?.(item.data);
    }
  };

  const translatedLabel = item.label ? t(item.label) : undefined;
  const isSpinning = Boolean(item.spin || item.icon === 'loading');

  return (
    <span
      ref={btnRef}
      title={translatedLabel ?? item.id}
      aria-disabled={item.disabled || undefined}
      aria-busy={isSpinning || undefined}
      className={`ms-sidebar-action-btn${popping ? ' ms-icon-pop' : ''}`}
      onClick={handleClick}
      style={{
        display:      'flex',
        alignItems:   'center',
        justifyContent: 'center',
        padding:      buttonPadding,
        cursor:       item.disabled ? (isSpinning ? 'progress' : 'not-allowed') : 'pointer',
        color:        item.disabled ? 'var(--ms-text-faded)' : 'var(--ms-text-faded)',
        borderRadius: '3px',
        opacity:      item.disabled && !isSpinning ? 0.4 : 1,
        position:     'relative',
      }}
    >
      {item.icon
        ? <Icon name={item.icon as any} size={iconSize} className={isSpinning ? 'spin-animation' : ''} />
        : <span style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>{translatedLabel}</span>
      }

      {item.children?.length ? (
        <Icon name="chevron-down" size={10} style={{ marginLeft: '1px', opacity: 0.6 }} />
      ) : null}
    </span>
  );
};

/** Strip leading, trailing, and consecutive separators so `| |` never appears. */
export function normalizeActionSeparators(items: readonly MenuItem[]): MenuItem[] {
  const out: MenuItem[] = [];
  for (const item of items) {
    if (item.type === 'separator') {
      if (out.length === 0 || out[out.length - 1]!.type === 'separator') continue;
    }
    out.push(item);
  }
  while (out.length > 0 && out[out.length - 1]!.type === 'separator') {
    out.pop();
  }
  return out;
}

function partitionMenuActions(items: MenuItem[], maxOverflow: number) {
  const rawVisible: MenuItem[] = [];
  const rawOverflow: MenuItem[] = [];
  let nonSepCount = 0;

  for (const item of items) {
    const isSep = item.type === 'separator';
    if (isSep) {
      if (nonSepCount < maxOverflow) rawVisible.push(item);
      else rawOverflow.push(item);
    } else {
      if (nonSepCount < maxOverflow) {
        rawVisible.push(item);
        nonSepCount++;
      } else {
        rawOverflow.push(item);
      }
    }
  }

  return {
    visibleItems: normalizeActionSeparators(rawVisible),
    overflowItems: normalizeActionSeparators(rawOverflow),
  };
}

// ─── Main component ───────────────────────────────────────────────────────────

export const SidebarActions: React.FC<SidebarActionsProps> = ({
  actions,
  menuId,
  maxOverflow = 4,
  menuOrigin = 'top-left',
  iconSize = 18,
  iconGap,
  buttonPadding = '4px',
}) => {
  useLocale();
  const { openMenu, openMenuDirect } = useMenuStore();
  const anchorRef = useRef<HTMLDivElement>(null);
  const [overflowPopping, setOverflowPopping] = useState(false);
  const overflowTimerRef = useRef<number | null>(null);

  const computeResolved = () => {
    const rawList = typeof actions === 'function' ? actions() : actions;
    return normalizeActionSeparators(getResolvedMenu(menuId, rawList));
  };

  const resolved = computeResolved();
  const actionIconGap: string = iconGap ?? '8px';

  if (!resolved.length) return null;

  const { visibleItems, overflowItems } = partitionMenuActions(resolved, maxOverflow);
  const isTopTitle = menuId === 'editor/title';
  const basePadding = isTopTitle && buttonPadding === '4px' ? '2px 5px' : buttonPadding;
  const edgeRightPadding = isTopTitle ? '2px 10px 2px 5px' : basePadding;

  // ── Overflow handler (re-evaluates dynamic factory on click so disabled state is never stale) ──
  const handleOverflow = (e: React.MouseEvent) => {
    e.stopPropagation();
    haptic('light');
    setOverflowPopping(false);
    requestAnimationFrame(() => setOverflowPopping(true));
    if (overflowTimerRef.current) window.clearTimeout(overflowTimerRef.current);
    overflowTimerRef.current = window.setTimeout(() => setOverflowPopping(false), 240);

    const fresh = partitionMenuActions(computeResolved(), maxOverflow).overflowItems;
    const triggerRect =
      (e.currentTarget instanceof Element ? e.currentTarget.getBoundingClientRect() : undefined) ??
      anchorRef.current?.getBoundingClientRect();
    const MENU_MIN_W = 220;
    const x =
      menuOrigin === 'top-right' || menuOrigin === 'bottom-right'
        ? (triggerRect?.right ?? e.clientX) - MENU_MIN_W
        : (triggerRect?.left ?? e.clientX);
    const y = triggerRect?.top ?? e.clientY;
    openMenuDirect(x, y, fresh, menuOrigin, { anchorRect: rectToMenuAnchor(triggerRect) });
  };

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div
      ref={anchorRef}
      style={{ display: 'flex', alignItems: 'center', gap: actionIconGap }}
      onClick={e => e.stopPropagation()}
    >
      {visibleItems.map((item, idx) =>
        item.type === 'separator' ? (
          isTopTitle ? null : <InlineSeparator key={`sep-${idx}`} />
        ) : (
          <ActionButton
            key={item.id}
            item={item}
            menuId={menuId}
            menuOrigin={menuOrigin}
            iconSize={iconSize}
            buttonPadding={
              overflowItems.length === 0 && idx === visibleItems.length - 1
                ? edgeRightPadding
                : basePadding
            }
            openMenu={openMenu}
          />
        )
      )}

      {overflowItems.length > 0 && (
        <>
          {/* Separator before ⋮ when visible items exist (suppressed in compact TopTitle) */}
          {!isTopTitle && visibleItems.length > 0 && visibleItems[visibleItems.length - 1].type !== 'separator' && (
            <InlineSeparator />
          )}
          <span
            title={t('More Actions…')}
            className={`ms-sidebar-action-btn${overflowPopping ? ' ms-icon-pop' : ''}`}
            onClick={handleOverflow}
            style={{
              display:     'flex',
              alignItems:  'center',
              justifyContent: 'center',
              padding:     edgeRightPadding,
              cursor:      'pointer',
              color:       'var(--ms-text-faded)',
              borderRadius:'3px',
            }}
          >
            <Icon name="more" size={iconSize} />
          </span>
        </>
      )}
    </div>
  );
};