// src/features/statusbar/StatusBar.tsx
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStatusBarStore, type StatusBarItem } from './store/statusBarStore';
import { useStatusBarSync } from './hooks/useStatusBarSync';
import { useStatusHubStore } from './store/statusHubStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { rectToMenuAnchor, useMenuStore, type MenuItem, type MenuOrigin } from '@/store/menuStore';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { useTabStore } from '@/store/tabStore';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import {
  computeOverflowSplit,
  filterVisibleStatusBarItems,
  normalizeStatusBarPosition,
  normalizeStatusBarSplit,
  partitionStatusBarItems,
  resolveCustomStatusBarItems,
  resolveStatusBarHeight,
  type StatusBarPosition,
} from './utils/statusBarLayout';
import './StatusBar.css';

const keepVirtualKeyboardOpen = (e: React.SyntheticEvent) => {
  e.preventDefault();
};

const MORE_BTN_FOOTPRINT_PX = 40;

const renderItemInner = (item: StatusBarItem) => {
  if (item.segments && item.segments.length > 0) {
    return (
      <>
        {item.segments.map((seg, idx) => (
          <span
            key={idx}
            className={`ms-statusbar-segment ${seg.className || ''}`}
            style={seg.color ? { color: seg.color } : undefined}
          >
            {seg.icon && <Icon name={seg.icon as any} size={13} color={seg.color} />}
            {seg.label !== undefined && seg.label !== '' && (
              <span className="ms-statusbar-label">{seg.label}</span>
            )}
          </span>
        ))}
      </>
    );
  }
  return (
    <>
      {item.icon && (
        <Icon
          name={item.icon as any}
          size={13}
          className={item.spin ? 'ms-spin' : ''}
          color={item.color}
        />
      )}
      {item.label && <span className="ms-statusbar-label">{item.label}</span>}
    </>
  );
};

const StatusBarButton: React.FC<{
  item: StatusBarItem;
  isVertical: boolean;
  clickAction: 'panel' | 'buttons';
}> = ({ item, isVertical, clickAction }) => {
  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (clickAction === 'panel') {
      e.preventDefault();
      useStatusHubStore.getState().open(item.id);
      return;
    }
    if (item.onClick) {
      item.onClick();
    } else if (item.command) {
      void commands.executeCommand(item.command);
    }
  };

  return (
    <button
      type="button"
      className={`ms-statusbar-item${isVertical ? ' ms-statusbar-item--vertical' : ''} ${item.className || ''}`}
      data-status-item-id={item.id}
      onMouseDown={keepVirtualKeyboardOpen}
      onPointerDown={keepVirtualKeyboardOpen}
      onClick={handleClick}
      title={item.tooltip}
      style={{
        color: item.color,
        backgroundColor: item.backgroundColor,
        ...item.style,
      }}
    >
      {renderItemInner(item)}
    </button>
  );
};

interface SideGroupProps {
  items: StatusBarItem[];
  align: 'left' | 'right' | 'center';
  overflowMode: 'scroll' | 'more';
  edge: StatusBarPosition;
  isVertical: boolean;
  clickAction: 'panel' | 'buttons';
  isSole?: boolean;
}

const SideGroup: React.FC<SideGroupProps> = ({
  items,
  align,
  overflowMode,
  edge,
  isVertical,
  clickAction,
  isSole = false,
}) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef<HTMLDivElement>(null);
  const openMenu = useMenuStore((s) => s.openMenu);

  const { regularItems, pinnedItems } = useMemo(() => {
    const regular: StatusBarItem[] = [];
    const pinned: StatusBarItem[] = [];
    for (const item of items) {
      if (item.pinned) pinned.push(item);
      else regular.push(item);
    }
    return { regularItems: regular, pinnedItems: pinned };
  }, [items]);

  const [split, setSplit] = useState<{
    visibleIndices: number[];
    overflowIndices: number[];
  }>(() => ({
    visibleIndices: regularItems.map((_, i) => i),
    overflowIndices: [],
  }));

  const recalcOverflow = useCallback(() => {
    if (overflowMode !== 'more' || regularItems.length === 0) {
      setSplit((prev) => {
        const allVisible = regularItems.map((_, i) => i);
        if (
          prev.overflowIndices.length === 0 &&
          prev.visibleIndices.length === allVisible.length
        ) {
          return prev;
        }
        return { visibleIndices: allVisible, overflowIndices: [] };
      });
      return;
    }

    const wrapper = wrapperRef.current;
    const mirror = measureRef.current;
    if (!wrapper || !mirror) return;

    // For align-left (flex: 0 1 auto; max-width: 48%), compute budget from the parent bar
    // rather than wrapper.clientWidth to avoid a shrink-feedback loop after hiding items.
    let available = isVertical ? wrapper.clientHeight : wrapper.clientWidth;
    if (align === 'left' && !isSole && wrapper.parentElement) {
      const parentSize = isVertical
        ? wrapper.parentElement.clientHeight - 8
        : wrapper.parentElement.clientWidth - 8;
      if (parentSize > 0) {
        available = Math.floor(parentSize * 0.48);
      }
    }

    const pinnedEl = pinnedRef.current;
    const pinnedSize = pinnedEl
      ? (isVertical ? pinnedEl.getBoundingClientRect().height : pinnedEl.getBoundingClientRect().width)
      : 0;
    const regularAvailable = Math.max(0, available - pinnedSize);

    if (regularAvailable <= 0) return;

    const children = Array.from(mirror.children) as HTMLElement[];
    const sizes = children.map((el) => {
      const rect = el.getBoundingClientRect();
      return isVertical ? rect.height : rect.width;
    });

    const next = computeOverflowSplit(sizes, regularAvailable, MORE_BTN_FOOTPRINT_PX, undefined, 0);

    setSplit((prev) => {
      if (
        prev.visibleIndices.length === next.visibleIndices.length &&
        prev.overflowIndices.length === next.overflowIndices.length &&
        prev.visibleIndices.every((v, idx) => v === next.visibleIndices[idx]) &&
        prev.overflowIndices.every((v, idx) => v === next.overflowIndices[idx])
      ) {
        return prev;
      }
      return next;
    });
  }, [regularItems, overflowMode, isVertical, align, isSole]);

  useLayoutEffect(() => {
    recalcOverflow();
  }, [recalcOverflow]);

  useEffect(() => {
    if (overflowMode !== 'more') return;
    const wrapper = wrapperRef.current;
    if (!wrapper || typeof ResizeObserver === 'undefined') return;

    const ro = new ResizeObserver(() => {
      recalcOverflow();
    });
    ro.observe(wrapper);
    if (wrapper.parentElement) ro.observe(wrapper.parentElement);
    return () => ro.disconnect();
  }, [overflowMode, recalcOverflow]);

  const visibleItems = useMemo(() => {
    if (overflowMode !== 'more') return regularItems;
    return split.visibleIndices
      .map((i) => regularItems[i])
      .filter((it): it is StatusBarItem => Boolean(it));
  }, [regularItems, overflowMode, split.visibleIndices]);

  const overflowItems = useMemo(() => {
    if (overflowMode !== 'more') return [];
    return split.overflowIndices
      .map((i) => regularItems[i])
      .filter((it): it is StatusBarItem => Boolean(it));
  }, [regularItems, overflowMode, split.overflowIndices]);

  const handleOpenMoreMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const targetItems = overflowItems.length > 0 ? overflowItems : regularItems;
    const menuItems: MenuItem[] = targetItems.map((item) => ({
      id: `sb-overflow-${item.id}`,
      label:
        item.label ||
        (item.segments?.map((s) => s.label ?? '').filter(Boolean).join(' ') || '') ||
        item.tooltip ||
        item.id,
      icon: item.icon || item.segments?.find((s) => s.icon)?.icon,
      onClick: () => {
        if (clickAction === 'panel') {
          useStatusHubStore.getState().open(item.id);
          return;
        }
        if (item.onClick) item.onClick();
        else if (item.command) void commands.executeCommand(item.command);
      },
    }));

    const rect = e.currentTarget.getBoundingClientRect();
    let x = rect.left;
    let y = rect.bottom + 4;
    let origin: MenuOrigin = 'top-left';

    if (edge === 'bottom') {
      y = Math.max(8, rect.top - 8);
      x = align === 'right' ? Math.max(8, rect.right - 220) : rect.left;
      origin = align === 'right' ? 'bottom-right' : 'bottom-left';
    } else if (edge === 'top') {
      y = rect.bottom + 4;
      x = align === 'right' ? Math.max(8, rect.right - 220) : rect.left;
      origin = align === 'right' ? 'top-right' : 'top-left';
    } else if (edge === 'left') {
      x = rect.right + 6;
      y = rect.top;
      origin = 'top-left';
    } else if (edge === 'right') {
      x = Math.max(8, rect.left - 226);
      y = rect.top;
      origin = 'top-right';
    }

    openMenu(`statusbar/overflow/${align}`, x, y, menuItems, origin, {
      keepFocus: true,
      anchorRect: rectToMenuAnchor(rect),
    });
  };

  const moreButton =
    overflowMode === 'more' && overflowItems.length > 0 ? (
      <button
        type="button"
        className={`ms-statusbar-more-btn${isVertical ? ' ms-statusbar-more-btn--vertical' : ''}`}
        onMouseDown={keepVirtualKeyboardOpen}
        onPointerDown={keepVirtualKeyboardOpen}
        onClick={handleOpenMoreMenu}
        aria-label={t('More Status Items ({0})', overflowItems.length)}
        title={t('More Status Items ({0})', overflowItems.length)}
      >
        <Icon name={isVertical ? 'more-vertical' : 'more'} size={14} />
      </button>
    ) : null;

  const pinnedGroup =
    pinnedItems.length > 0 ? (
      <div
        ref={pinnedRef}
        className={`ms-statusbar-pinned-group${isVertical ? ' is-vertical' : ''}`}
        data-pinned-group={align}
      >
        {pinnedItems.map((item) => (
          <StatusBarButton
            key={item.id}
            item={item}
            isVertical={isVertical}
            clickAction={clickAction}
          />
        ))}
      </div>
    ) : null;

  return (
    <div
      ref={wrapperRef}
      className={[
        'ms-statusbar-side-wrapper',
        `align-${align}`,
        `mode-${overflowMode}`,
        isVertical ? 'is-vertical' : 'is-horizontal',
        isSole ? 'is-sole' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {/* Hidden mirror for exact natural item sizing even while items are hidden */}
      {overflowMode === 'more' && (
        <div
          ref={measureRef}
          aria-hidden="true"
          className={`ms-statusbar-measure-strip${isVertical ? ' is-vertical' : ''}`}
        >
          {regularItems.map((item) => (
            <div
              key={item.id}
              className={`ms-statusbar-item${isVertical ? ' ms-statusbar-item--vertical' : ''} ${item.className || ''}`}
              style={item.style}
            >
              {renderItemInner(item)}
            </div>
          ))}
        </div>
      )}

      {align === 'left' && pinnedGroup}
      {align === 'right' && moreButton}

      {regularItems.length > 0 && (
        <div className={`ms-statusbar-group${isVertical ? ' is-vertical' : ''}`}>
          {visibleItems.map((item) => (
            <StatusBarButton
              key={item.id}
              item={item}
              isVertical={isVertical}
              clickAction={clickAction}
            />
          ))}
        </div>
      )}

      {align !== 'right' && moreButton}
      {align !== 'left' && pinnedGroup}
    </div>
  );
};

/**
 * Headless controller mounted once in MainLayout so status bar items stay live
 * even when the visual StatusBar is hidden (feeding the Status Hub modal) and
 * never duplicate listeners when Split Status Bar renders two bars.
 */
export const StatusBarController: React.FC = () => {
  const activeEditor = useActiveEditorStore((s) => s.activeEditor);
  const activeTabId = useTabStore((s) => s.activeTabId);
  useStatusBarSync(activeEditor, activeTabId);
  return null;
};

export interface StatusBarProps {
  role?: 'primary' | 'split';
  edge?: StatusBarPosition;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  role = 'primary',
  edge,
}) => {
  const itemsRecord = useStatusBarStore((s) => s.items);
  const settings = useSettingsStore((s) => s.settings);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const tabs = useTabStore((s) => s.tabs);
  const localeKey = useLocale();

  const visible = settings['workbench.statusBar.visible'] !== false;
  const clickAction: 'panel' | 'buttons' =
    settings['workbench.statusBar.clickAction'] === 'buttons' ? 'buttons' : 'panel';
  const overflowMode =
    settings['workbench.statusBar.overflow'] === 'more' ? 'more' : 'scroll';
  const panelTapRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const suppressClickOpenRef = useRef(false);
  const splitMode = normalizeStatusBarSplit(settings['workbench.statusBar.split']);
  const position: StatusBarPosition =
    edge ??
    (role === 'split'
      ? (splitMode === 'noSplit' ? 'top' : splitMode)
      : normalizeStatusBarPosition(settings['workbench.statusBar.position']));

  const isVertical = position === 'left' || position === 'right';
  const thickness = resolveStatusBarHeight(settings['workbench.statusBar.height']);
  const verticalThickness = Math.max(26, thickness);

  const bgMode = settings['workbench.statusBar.backgroundMode'] === 'custom' ? 'custom' : 'auto';
  const customBg = String(settings['workbench.statusBar.customBackgroundColor'] ?? '').trim();
  const fgMode = settings['workbench.statusBar.foregroundMode'] === 'custom' ? 'custom' : 'auto';
  const customFg = String(settings['workbench.statusBar.customForegroundColor'] ?? '').trim();

  const partitioned = useMemo(() => {
    void localeKey;
    void activeTabId;
    void tabs;

    const customItems = resolveCustomStatusBarItems(
      settings['workbench.statusBar.customItems'],
      (cmd) => {
        void commands.executeCommand(cmd);
      },
    );

    const combined = [...Object.values(itemsRecord), ...customItems];
    const filtered = filterVisibleStatusBarItems(
      combined,
      settings as Record<string, unknown>,
      (whenExpr) => contextKeyService.evaluate(whenExpr),
    );
    return partitionStatusBarItems(filtered, splitMode);
  }, [itemsRecord, settings, splitMode, activeTabId, tabs, localeKey]);

  if (!visible) return null;
  if (role === 'split' && (splitMode === 'noSplit' || partitioned.splitItems.length === 0)) {
    return null;
  }

  const barStyle: React.CSSProperties = {
    ...(isVertical
      ? { width: `${verticalThickness}px`, minWidth: `${verticalThickness}px` }
      : { height: `${thickness}px`, minHeight: `${thickness}px` }),
    ...(bgMode === 'custom' && customBg ? { backgroundColor: customBg } : {}),
    ...(fgMode === 'custom' && customFg ? { color: customFg } : {}),
  };

  const hasLeft = partitioned.primaryLeft.length > 0;
  const hasRight = partitioned.primaryRight.length > 0;

  return (
    <div
      className={[
        'ms-statusbar',
        `ms-statusbar--${position}`,
        `ms-statusbar--role-${role}`,
        isVertical ? 'ms-statusbar--vertical' : 'ms-statusbar--horizontal',
      ].join(' ')}
      style={barStyle}
      data-role={role}
      data-position={position}
      data-click-action={clickAction}
      data-mono-keep-focus="true"
      onMouseDown={keepVirtualKeyboardOpen}
      onPointerDown={(e) => {
        keepVirtualKeyboardOpen(e);
        if (clickAction !== 'panel') return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if ((e.target as Element | null)?.closest('button')) return;
        panelTapRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
      }}
      onPointerUp={(e) => {
        const down = panelTapRef.current;
        if (!down || down.pointerId !== e.pointerId) return;
        panelTapRef.current = null;
        if (clickAction !== 'panel') return;
        if ((e.target as Element | null)?.closest('button')) return;
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) return;
        suppressClickOpenRef.current = true;
        window.setTimeout(() => {
          suppressClickOpenRef.current = false;
        }, 320);
        useStatusHubStore.getState().open();
      }}
      onPointerCancel={() => {
        panelTapRef.current = null;
      }}
      onClick={(e) => {
        if (clickAction !== 'panel') return;
        if ((e.target as Element | null)?.closest('button')) return;
        if (suppressClickOpenRef.current) {
          suppressClickOpenRef.current = false;
          return;
        }
        useStatusHubStore.getState().open();
      }}
    >
      {role === 'split' ? (
        <SideGroup
          items={partitioned.splitItems}
          align="center"
          overflowMode={overflowMode}
          edge={position}
          isVertical={isVertical}
          clickAction={clickAction}
          isSole={true}
        />
      ) : (
        <>
          {hasLeft && (
            <SideGroup
              items={partitioned.primaryLeft}
              align="left"
              overflowMode={overflowMode}
              edge={position}
              isVertical={isVertical}
              clickAction={clickAction}
              isSole={!hasRight}
            />
          )}
          {hasRight && (
            <SideGroup
              items={partitioned.primaryRight}
              align="right"
              overflowMode={overflowMode}
              edge={position}
              isVertical={isVertical}
              clickAction={clickAction}
              isSole={!hasLeft}
            />
          )}
        </>
      )}
    </div>
  );
};