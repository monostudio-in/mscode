// src/features/workbench/components/EditorGroupTabBar.tsx
import React, { useMemo, useRef } from 'react';
import { haptic } from '@monostudio/editor';
import type { Tab } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useDecorationStore } from '@/features/explorer/store/decorationStore';
import { useProblemsStore } from '@/features/termis/components/problems/store/problemsStore';
import { buildErrorFileKeySet, resolveTabLabelColor } from '../tabErrorUtils';
import { rectToMenuAnchor, useMenuStore, type MenuItem } from '@/store/menuStore';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { useEditorPartStore } from '../editorPartStore';
import { t, useLocale } from '@/core/l10n';
import type { EditorGroup, GroupId } from '../types';

export interface DraggingTabPayload {
  tabId: string;
  title: string;
  sourceGroupId: GroupId;
  clientX: number;
  clientY: number;
}

interface EditorGroupTabBarProps {
  group: EditorGroup;
  groupIndex: number;
  totalGroups: number;
  isActiveGroup: boolean;
  isCollapsedStrip?: boolean;
  onExpandFromStrip?: () => void;
  onStartTabDrag?: (payload: DraggingTabPayload) => void;
}

function getDisambiguator(tab: Tab, duplicates: Set<string>): string | null {
  if (!duplicates.has(tab.title)) return null;
  const raw = tab.filePath || '';
  if (!raw) return null;
  const parts = raw.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  return parts[parts.length - 2] ?? null;
}

export const EditorGroupTabBar: React.FC<EditorGroupTabBarProps> = ({
  group,
  groupIndex,
  totalGroups,
  isActiveGroup,
  isCollapsedStrip = false,
  onExpandFromStrip,
  onStartTabDrag,
}) => {
  useLocale();
  const viewStates = useEditorViewStateStore((s) => s.viewStates);
  const settings = useSettingsStore((s) => s.settings);
  const decorations = useDecorationStore((s) => s.decorations);
  const problemMarkers = useProblemsStore((s) => s.markers);
  const errorFileKeys = useMemo(() => buildErrorFileKeySet(problemMarkers), [problemMarkers]);
  const closedCount = useEditorPartStore((s) => s.closedEditorStack.length);

  const showTabsIcon = settings['workbench.editor.showTabsIcon'] ?? true;
  const highlightModified = settings['workbench.editor.highlightModifiedTabs'] ?? false;
  const tabHeightSetting = settings['workbench.editor.tabHeight'] ?? 'normal';
  const wrapTabs = settings['workbench.editor.wrapTabs'] ?? false;

  const pointerStartRef = useRef<{
    pointerId: number;
    pointerType: string;
    tabId: string;
    title: string;
    x: number;
    y: number;
    canScrollX: boolean;
    cancelled: boolean;
    started: boolean;
    longPressFired: boolean;
    menuOpenedByLongPress: boolean;
  } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const movedOrScrollingRef = useRef(false);
  const suppressClickRef = useRef(false);
  const resetFlagsTimerRef = useRef<number | null>(null);

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current != null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const scheduleResetTouchFlags = () => {
    if (resetFlagsTimerRef.current != null) {
      window.clearTimeout(resetFlagsTimerRef.current);
    }
    resetFlagsTimerRef.current = window.setTimeout(() => {
      resetFlagsTimerRef.current = null;
      movedOrScrollingRef.current = false;
      suppressClickRef.current = false;
    }, 180);
  };

  const duplicateTitles = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ed of group.editors) {
      counts.set(ed.title, (counts.get(ed.title) ?? 0) + 1);
    }
    const dups = new Set<string>();
    counts.forEach((c, k) => {
      if (c > 1) dups.add(k);
    });
    return dups;
  }, [group.editors]);

  const activeEditor = group.editors.find((e) => e.id === group.activeEditorId);

  const openTabMenu = (e: React.MouseEvent | { clientX: number; clientY: number }, tab: Tab) => {
    if ('preventDefault' in e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const store = useEditorPartStore.getState();
    const isPinned = group.pinnedIds.includes(tab.id);
    const isPreview = group.previewEditorId === tab.id;

    const items: any[] = [
      {
        id: 'grp-tab-close',
        label: t('Close'),
        onClick: () => store.closeEditor(tab.id, group.id),
      },
      {
        id: 'grp-tab-close-others',
        label: t('Close Others'),
        onClick: () => store.closeOtherEditors(tab.id, group.id),
      },
      {
        id: 'grp-tab-close-right',
        label: t('Close to the Right'),
        onClick: () => store.closeEditorsToRight(tab.id, group.id),
      },
      {
        id: 'grp-tab-close-left',
        label: t('Close to the Left'),
        onClick: () => store.closeEditorsToLeft(tab.id, group.id),
      },
      {
        id: 'grp-tab-close-saved',
        label: t('Close Saved in Group'),
        onClick: () => store.closeUnmodifiedEditors(group.id),
      },
      ...(closedCount > 0
        ? [
            {
              id: 'grp-tab-reopen',
              label: t('Reopen Closed Editor'),
              onClick: () => store.reopenClosedEditor(),
            },
          ]
        : []),
      { id: 'grp-tab-sep-pin', type: 'separator', label: '' },
      {
        id: 'grp-tab-pin',
        label: isPinned ? t('Unpin Tab') : t('Pin Tab'),
        icon: 'pin',
        onClick: () => store.togglePinEditor(tab.id, group.id),
      },
      ...(isPreview
        ? [
            {
              id: 'grp-tab-keep',
              label: t('Keep Open'),
              onClick: () => store.keepEditor(tab.id, group.id),
            },
          ]
        : []),
      { id: 'grp-tab-sep-split', type: 'separator', label: '' },
      {
        id: 'grp-tab-split-right',
        label: t('Split Right'),
        onClick: () => store.splitEditor('right', group.id, tab.id),
      },
      {
        id: 'grp-tab-split-down',
        label: t('Split Down'),
        onClick: () => store.splitEditor('down', group.id, tab.id),
      },
      {
        id: 'grp-tab-split-left',
        label: t('Split Left'),
        onClick: () => store.splitEditor('left', group.id, tab.id),
      },
      {
        id: 'grp-tab-split-up',
        label: t('Split Up'),
        onClick: () => store.splitEditor('up', group.id, tab.id),
      },
      ...(totalGroups > 1
        ? [
            { id: 'grp-tab-sep-move', type: 'separator', label: '' },
            {
              id: 'grp-tab-move-next',
              label: t('Move into Next Group'),
              onClick: () => store.moveEditor(tab.id, group.id, 'next'),
            },
            {
              id: 'grp-tab-move-prev',
              label: t('Move into Previous Group'),
              onClick: () => store.moveEditor(tab.id, group.id, 'previous'),
            },
          ]
        : []),
    ];

    useMenuStore.getState().openMenu('editor-group-tab/context', e.clientX, e.clientY, items);
  };

  const openGroupMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const store = useEditorPartStore.getState();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();

    const items: any[] = [
      {
        id: 'grp-split-right',
        label: t('Split Editor Right'),
        onClick: () => store.splitEditor('right', group.id),
      },
      {
        id: 'grp-split-down',
        label: t('Split Editor Down'),
        onClick: () => store.splitEditor('down', group.id),
      },
      { id: 'grp-sep-1', type: 'separator', label: '' },
      {
        id: 'grp-maximize',
        label: group.maximized ? t('Restore Group Size') : t('Maximize Editor Group'),
        onClick: () => store.toggleMaximizeGroup(group.id),
      },
      {
        id: 'grp-lock',
        label: group.locked ? t('Unlock Editor Group') : t('Lock Editor Group'),
        icon: group.locked ? 'unlock' : 'lock',
        onClick: () => store.toggleGroupLocked(group.id),
      },
      {
        id: 'grp-even',
        label: t('Reset Editor Group Sizes'),
        onClick: () => store.evenGroupSizes(),
      },
      {
        id: 'grp-flip',
        label: t('Flip Layout Orientation'),
        onClick: () => store.toggleGroupOrientation(),
      },
      { id: 'grp-sep-2', type: 'separator', label: '' },
      {
        id: 'grp-join-all',
        label: t('Join All Groups'),
        onClick: () => store.joinAllGroups(),
      },
      {
        id: 'grp-close-all-in-group',
        label: t('Close All in Group'),
        onClick: () => store.closeEditorsInGroup(group.id),
      },
      ...(totalGroups > 1
        ? [
            {
              id: 'grp-close-group',
              label: t('Close Group'),
              onClick: () => store.closeGroup(group.id),
            },
          ]
        : []),
    ];

    useMenuStore
      .getState()
      .openMenu('editor-group/actions', rect.right - 220, rect.top, items, 'top-right', {
        anchorRect: rectToMenuAnchor(rect),
      });
  };

  if (isCollapsedStrip) {
    return (
      <div
        className={`ms-group-collapsed-strip${isActiveGroup ? ' is-active' : ''}`}
        onClick={() => {
          useEditorPartStore.getState().focusGroup(group.id);
          onExpandFromStrip?.();
        }}
        role="button"
        tabIndex={0}
      >
        <span className="ms-group-badge">G{groupIndex}</span>
        {activeEditor && showTabsIcon && (
          activeEditor.icon
            ? <Icon name={activeEditor.icon as any} size={13} />
            : <FileIcon name={activeEditor.title} isDir={false} />
        )}
        <span className="ms-group-collapsed-title">
          {activeEditor ? activeEditor.title : t('Empty Group {0}', groupIndex)}
        </span>
        <span className="ms-group-collapsed-hint">{t('Tap to focus')}</span>
      </div>
    );
  }

  return (
    <div
      className={`ms-group-header${isActiveGroup ? ' is-active' : ''}${tabHeightSetting === 'compact' ? ' is-compact-height' : ''}${wrapTabs ? ' is-wrapped' : ''}`}
      data-group-id={group.id}
      data-mono-keep-focus="true"
      onPointerDown={() => {
        if (!isActiveGroup) {
          useEditorPartStore.getState().focusGroup(group.id);
        }
      }}
    >
      <div className="ms-group-tab-strip" role="tablist">
        {group.editors.length === 0 ? (
          <div className="ms-group-empty-label">{t('Group {0}', groupIndex)}</div>
        ) : (
          group.editors.map((tab) => {
            const isTabActive = group.activeEditorId === tab.id;
            const isPinned = group.pinnedIds.includes(tab.id);
            const isPreview = group.previewEditorId === tab.id;
            const dirty = Boolean(viewStates[tab.id]?.isDirty);
            const decoration = tab.filePath ? decorations[tab.filePath] : null;
            const titleColor = resolveTabLabelColor(tab.filePath, decoration?.color, errorFileKeys);
            const disambig = getDisambiguator(tab, duplicateTitles);

            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isTabActive}
                className={`ms-group-tab${isTabActive ? ' is-active' : ''}${isPinned ? ' is-pinned' : ''}${isPreview ? ' is-preview' : ''}${dirty && highlightModified ? ' is-dirty-highlight' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (suppressClickRef.current) {
                    suppressClickRef.current = false;
                    return;
                  }
                  haptic('light');
                  useEditorPartStore.getState().setActiveEditor(tab.id, group.id);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (isPreview) {
                    useEditorPartStore.getState().keepEditor(tab.id, group.id);
                  }
                }}
                onContextMenu={(e) => {
                  if (movedOrScrollingRef.current || pointerStartRef.current?.started || pointerStartRef.current?.menuOpenedByLongPress) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                  }
                  openTabMenu(e, tab);
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0 && e.pointerType === 'mouse') return;
                  if ((e.target as HTMLElement).closest('.ms-group-tab-close')) return;
                  if (resetFlagsTimerRef.current != null) {
                    window.clearTimeout(resetFlagsTimerRef.current);
                    resetFlagsTimerRef.current = null;
                  }
                  clearLongPressTimer();
                  movedOrScrollingRef.current = false;
                  suppressClickRef.current = false;
                  const strip = (e.currentTarget as HTMLElement).closest('.ms-group-tab-strip');
                  const canScrollX = Boolean(strip && strip.scrollWidth > strip.clientWidth + 2);
                  const startState = {
                    pointerId: e.pointerId,
                    pointerType: e.pointerType,
                    tabId: tab.id,
                    title: tab.title,
                    x: e.clientX,
                    y: e.clientY,
                    canScrollX,
                    cancelled: false,
                    started: false,
                    longPressFired: false,
                    menuOpenedByLongPress: false,
                  };
                  pointerStartRef.current = startState;

                  const delay = e.pointerType === 'mouse' ? 240 : 380;
                  longPressTimerRef.current = window.setTimeout(() => {
                    const p = pointerStartRef.current;
                    if (!p || p !== startState || p.cancelled || p.started) return;
                    p.longPressFired = true;
                    suppressClickRef.current = true;
                    if (p.pointerType === 'mouse') {
                      // Mouse long-click triggers drag directly; right-click opens context menu
                      if (onStartTabDrag) {
                        p.started = true;
                        haptic('selection');
                        onStartTabDrag({
                          tabId: p.tabId,
                          title: p.title,
                          sourceGroupId: group.id,
                          clientX: p.x,
                          clientY: p.y,
                        });
                      }
                    } else {
                      // Touch long-press opens context menu AND arms seamless drag handoff on move
                      p.menuOpenedByLongPress = true;
                      haptic('selection');
                      openTabMenu({ clientX: p.x, clientY: p.y }, tab);
                    }
                  }, delay);
                }}
                onPointerMove={(e) => {
                  const p = pointerStartRef.current;
                  if (!p || p.pointerId !== e.pointerId || p.cancelled || p.started) return;
                  const dx = e.clientX - p.x;
                  const dy = e.clientY - p.y;
                  const dist = Math.hypot(dx, dy);

                  // Before long-press fires: normal pull/swipe NEVER triggers drag (just scrolls strip)
                  if (!p.longPressFired) {
                    if (dist > 8) {
                      clearLongPressTimer();
                      movedOrScrollingRef.current = true;
                      p.cancelled = true;
                    }
                    return;
                  }

                  // After touch long-press opened the menu: moving >8px closes the menu and continues the SAME drag!
                  if (p.menuOpenedByLongPress && dist > 8 && onStartTabDrag) {
                    useMenuStore.getState().closeMenu();
                    p.menuOpenedByLongPress = false;
                    p.started = true;
                    suppressClickRef.current = true;
                    onStartTabDrag({
                      tabId: p.tabId,
                      title: p.title,
                      sourceGroupId: group.id,
                      clientX: e.clientX,
                      clientY: e.clientY,
                    });
                  }
                }}
                onPointerUp={(e) => {
                  clearLongPressTimer();
                  if (pointerStartRef.current?.pointerId === e.pointerId) {
                    const hadMoved =
                      movedOrScrollingRef.current ||
                      pointerStartRef.current.started ||
                      pointerStartRef.current.longPressFired;
                    pointerStartRef.current = null;
                    if (hadMoved) scheduleResetTouchFlags();
                  }
                }}
                onPointerCancel={(e) => {
                  clearLongPressTimer();
                  if (pointerStartRef.current?.pointerId === e.pointerId) {
                    pointerStartRef.current = null;
                    movedOrScrollingRef.current = true;
                    suppressClickRef.current = true;
                    scheduleResetTouchFlags();
                  }
                }}
                title={tab.filePath || tab.title}
              >
                {isPinned && (
                  <span className="ms-group-tab-pin" title={t('Pinned')}>
                    <Icon name="pin" size={11} />
                  </span>
                )}
                {showTabsIcon && (
                  tab.icon
                    ? <Icon name={tab.icon as any} size={13} style={{ opacity: 0.85, flexShrink: 0 }} />
                    : <FileIcon name={tab.title} isDir={false} />
                )}
                <span
                  className="ms-group-tab-title"
                  style={{
                    fontStyle: isPreview || dirty ? 'italic' : 'normal',
                    color: titleColor,
                  }}
                >
                  {tab.title}
                </span>
                {disambig && (
                  <span className="ms-group-tab-disambig">{disambig}</span>
                )}
                <button
                  type="button"
                  className="ms-group-tab-close"
                  aria-label={isPinned ? t('Unpin {0}', tab.title) : t('Close {0}', tab.title)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isPinned) {
                      useEditorPartStore.getState().unpinEditor(tab.id, group.id);
                    } else {
                      useEditorPartStore.getState().closeEditor(tab.id, group.id);
                    }
                  }}
                >
                  {dirty ? (
                    <span className="ms-group-tab-dirty-dot" />
                  ) : (
                    <Icon name="close" size={12} />
                  )}
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="ms-group-actions">
        {group.locked && (
          <button
            type="button"
            className="ms-group-action-btn is-toggled"
            title={t('Group Locked (click to unlock)')}
            onClick={(e) => {
              e.stopPropagation();
              useEditorPartStore.getState().toggleGroupLocked(group.id);
            }}
          >
            <Icon name="lock" size={13} />
          </button>
        )}
        {group.maximized && (
          <button
            type="button"
            className="ms-group-action-btn is-toggled"
            title={t('Restore Group Size')}
            onClick={(e) => {
              e.stopPropagation();
              useEditorPartStore.getState().restoreGroup();
            }}
          >
            <Icon name="minimize" size={13} />
          </button>
        )}
        <button
          type="button"
          className="ms-group-action-btn"
          title={t('Split Editor Right')}
          onClick={(e) => {
            e.stopPropagation();
            haptic('light');
            useEditorPartStore.getState().splitEditor('right', group.id);
          }}
        >
          <Icon name="split-horizontal" size={14} />
        </button>
        <button
          type="button"
          className="ms-group-action-btn"
          title={t('More Editor Group Actions')}
          onClick={openGroupMenu}
        >
          <Icon name="more" size={14} />
        </button>
      </div>
    </div>
  );
};
