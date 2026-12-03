// src/ui/components/SidebarEngine/SidebarActions.tsx
//
// Actions = a menu rendered inline.
// - Uses MenuItem[] (same as ContextMenu/menuStore) — zero separate type needed.
// - Separators between visible icons render as a thin | pipe (not counted as overflow).
// - Items beyond maxOverflow go into a ⋮ context menu (with submenu support).
// - External code can inject items via: menuStore.registerMenuItem(menuId, item)
//   The menuId is: "sidebar/<activityBarId>/<sectionId>/actions"
//             or: "sidebar/<activityBarId>/header/actions"

import React, { useRef }    from 'react';
import { Icon }             from '@/ui/components/Icon/IconRegistry';
import { useMenuStore, getResolvedMenu, type MenuItem, type MenuOrigin } from '@/store/menuStore';
import { t, useLocale }     from '@/core/l10n';

// ─── Props ────────────────────────────────────────────────────────────────────

interface SidebarActionsProps {
  /** MenuItem[] — same shape as ContextMenu items */
  actions:      MenuItem[];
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
  /** Icon size in px for inline and overflow icons. Default 16. */
  iconSize?: number;
  /** CSS gap between inline action icons. Default '6px'. */
  iconGap?: string;
  /** CSS padding on each action icon button. Default '2px 3px'. */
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
  ) => void;
}> = ({ item, menuId, menuOrigin = 'top-left', iconSize, buttonPadding, openMenu }) => {
  const btnRef = useRef<HTMLSpanElement>(null);

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (item.disabled) return;

    if (item.children?.length) {
      // Submenu: open as a context menu anchored to this button
      const rect = btnRef.current?.getBoundingClientRect();
      // top-right origin: align menu's top-right corner with the button's right edge
      const MENU_MIN_W = 220;
      const x =
        menuOrigin === 'top-right' || menuOrigin === 'bottom-right'
          ? (rect?.right ?? e.clientX) - MENU_MIN_W
          : (rect?.left ?? e.clientX);
      const y = rect?.bottom ?? e.clientY + 4;
      openMenu(`${menuId}/sub-${item.id}`, x, y, item.children, menuOrigin);
    } else {
      item.onClick?.(item.data);
    }
  };

  const translatedLabel = item.label ? t(item.label) : undefined;

  return (
    <span
      ref={btnRef}
      title={translatedLabel ?? item.id}
      onClick={handleClick}
      style={{
        display:      'flex',
        alignItems:   'center',
        justifyContent: 'center',
        padding:      buttonPadding,
        cursor:       item.disabled ? 'not-allowed' : 'pointer',
        color:        item.disabled ? 'var(--ms-text-faded)' : 'var(--ms-text-faded)',
        borderRadius: '3px',
        opacity:      item.disabled ? 0.4 : 1,
        position:     'relative',
      }}
    >
      {item.icon
        ? <Icon name={item.icon as any} size={iconSize} />
        : <span style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>{translatedLabel}</span>
      }

      {/* Chevron hint for items that have children */}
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

// ─── Main component ───────────────────────────────────────────────────────────

export const SidebarActions: React.FC<SidebarActionsProps> = ({
  actions,
  menuId,
  maxOverflow = 4,
  menuOrigin = 'top-left',
  iconSize = 16,
  iconGap,
  buttonPadding = '2px 3px',
}) => {
  useLocale();
  const { openMenu, openMenuDirect } = useMenuStore();
  const anchorRef    = useRef<HTMLDivElement>(null);

  // Merge external contributions registered via menuStore.registerMenuItem(menuId, …)
  const resolved = normalizeActionSeparators(getResolvedMenu(menuId, actions));
  const actionIconGap: string = iconGap ?? (maxOverflow > 4 ? '4px' : '6px');

  if (!resolved.length) return null;

  // ── Partition ─────────────────────────────────────────────────────────────
  // Separators are always "free" (not counted toward maxOverflow).
  // We fill visible slots with non-separator items up to maxOverflow.

  const rawVisible:  MenuItem[] = [];
  const rawOverflow: MenuItem[] = [];
  let nonSepCount = 0;

  for (const item of resolved) {
    const isSep = item.type === 'separator';
    if (isSep) {
      if (nonSepCount < maxOverflow) {
        rawVisible.push(item);
      } else {
        rawOverflow.push(item);
      }
    } else {
      if (nonSepCount < maxOverflow) {
        rawVisible.push(item);
        nonSepCount++;
      } else {
        rawOverflow.push(item);
      }
    }
  }

  const visibleItems = normalizeActionSeparators(rawVisible);
  const overflowItems = normalizeActionSeparators(rawOverflow);
  const isTopTitle = menuId === 'editor/title';
  const basePadding = isTopTitle && buttonPadding === '2px 3px' ? '2px 4px' : buttonPadding;
  const edgeRightPadding = isTopTitle ? '2px 10px 2px 4px' : basePadding;

  // ── Overflow handler ──────────────────────────────────────────────────────
  const handleOverflow = (e: React.MouseEvent) => {
    e.stopPropagation();
    const rect = anchorRef.current?.getBoundingClientRect();
    // top-right: place so menu's top-right sits under the ⋮ button (grows left+down)
    const MENU_MIN_W = 220;
    const x =
      menuOrigin === 'top-right' || menuOrigin === 'bottom-right'
        ? (rect?.right ?? e.clientX) - MENU_MIN_W
        : (rect?.left ?? e.clientX);
    const y = rect?.bottom ?? e.clientY + 4;
    openMenuDirect(x, y, overflowItems, menuOrigin);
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