// src/features/workbench/components/EditorWorkbenchStage.tsx
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { haptic } from '@monostudio/editor';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import {
  getActiveMediaTabId,
  subscribeMediaRegistry,
} from '@/core/media/playerRegistry';
import { PanelErrorBoundary } from '@/ui/components/ErrorBoundary/ErrorBoundary';
import { StartPage } from '@/ui/layouts/components/StartPage/StartPage';
import { useDeviceStore } from '../deviceStore';
import { maybeAutoCollapseFloatingTermisOnEditorTap } from '@/features/termis/store/termisStore';
import { useEditorPartStore } from '../editorPartStore';
import { getLeafGroupIds } from '../gridUtils';
import {
  makeViewKey,
  type GridNode,
  type GroupBounds,
  type GroupId,
  type SplitDirection,
} from '../types';
import { EditorGroupTabBar, type DraggingTabPayload } from './EditorGroupTabBar';
import { EditorViewResolver } from './EditorViewResolver';
import { readEffectiveElementScale } from '@/core/display/dpiScale';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { t, useLocale } from '@/core/l10n';
import './EditorWorkbenchStage.css';

interface SplitterOverlayRect {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
  orientation: 'h' | 'v';
  branchTotalPx: number;
}

interface SplitterMeta {
  path: number[];
  orientation: 'h' | 'v';
  childIndex: number;
  sizes: number[];
}

type DropZone = 'center' | 'left' | 'right' | 'top' | 'bottom';

const SNAP_TARGETS = [0.25, 0.3333, 0.5, 0.6667, 0.75];
const SNAP_THRESHOLD = 0.025;

function computeDropZone(rect: DOMRect, x: number, y: number): DropZone {
  const rx = (x - rect.left) / Math.max(1, rect.width);
  const ry = (y - rect.top) / Math.max(1, rect.height);
  if (rx < 0.25) return 'left';
  if (rx > 0.75) return 'right';
  if (ry < 0.25) return 'top';
  if (ry > 0.75) return 'bottom';
  return 'center';
}

function getDropOverlayStyle(zone: DropZone): React.CSSProperties {
  switch (zone) {
    case 'left':
      return { left: 0, top: 0, width: '50%', height: '100%' };
    case 'right':
      return { left: '50%', top: 0, width: '50%', height: '100%' };
    case 'top':
      return { left: 0, top: 0, width: '100%', height: '50%' };
    case 'bottom':
      return { left: 0, top: '50%', width: '100%', height: '50%' };
    case 'center':
    default:
      return { left: 0, top: 0, width: '100%', height: '100%' };
  }
}

export const EditorWorkbenchStage: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  useLocale();
  const grid = useEditorPartStore((s) => s.grid);
  const groups = useEditorPartStore((s) => s.groups);
  const activeGroupId = useEditorPartStore((s) => s.activeGroupId);
  const groupBounds = useEditorPartStore((s) => s.groupBounds);
  const compactPagedGroupId = useEditorPartStore((s) => s.compactPagedGroupId);
  const setGroupBounds = useEditorPartStore((s) => s.setGroupBounds);
  const setBranchSizes = useEditorPartStore((s) => s.setBranchSizes);
  const evenGroupSizes = useEditorPartStore((s) => s.evenGroupSizes);
  const toggleMaximizeGroup = useEditorPartStore((s) => s.toggleMaximizeGroup);
  const setCompactPagedGroupId = useEditorPartStore((s) => s.setCompactPagedGroupId);

  const sizeClass = useDeviceStore((s) => s.sizeClass);
  const keyboardVisible = useDeviceStore((s) => s.keyboard.visible);
  const updateStageSize = useDeviceStore((s) => s.updateStageSize);

  const settings = useSettingsStore((s) => s.settings);
  const maxCachedTabs = Number(settings['workbench.editor.maxCachedTabs'] ?? 10);
  const showTabsMode = settings['workbench.editor.showTabs'] ?? 'multiple';
  const compactSplitMode: 'stacked' | 'paged' =
    settings['workbench.editor.mobile.compactSplitMode'] === 'paged' ? 'paged' : 'stacked';
  const keyboardFocusMode: 'auto' | 'always' | 'off' =
    settings['workbench.editor.mobile.keyboardFocusMode'] ?? 'auto';

  const stageRef = useRef<HTMLDivElement>(null);
  const [splitterOverlays, setSplitterOverlays] = useState<SplitterOverlayRect[]>([]);

  const activeGroupEditorId = groups[activeGroupId]?.activeEditorId ?? null;
  // Keep activeEditorStore and DOM focus aligned with the focused split group
  // (prevents an unfocused group's textarea from staying focused and stealing activeGroupId).
  useEffect(() => {
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement) {
      const slotEl = activeEl.closest<HTMLElement>('.ms-editor-host-slot[data-group-id]');
      const elGroupId = slotEl?.getAttribute('data-group-id');
      if (elGroupId && elGroupId !== activeGroupId) {
        activeEl.blur();
      }
    }

    const activeStore = useActiveEditorStore.getState();
    const targetEditor = activeGroupEditorId
      ? activeStore.getEditorForView(activeGroupId, activeGroupEditorId)
      : null;

    if (
      activeStore.activeGroupId !== activeGroupId ||
      activeStore.activeTabId !== activeGroupEditorId ||
      activeStore.activeEditor !== targetEditor
    ) {
      activeStore.setActiveEditor(targetEditor, activeGroupEditorId, activeGroupId);
      commands.setActiveEditor?.((targetEditor ?? null) as any);
      (window as any).__monoEditor = targetEditor ?? null;
    }
  }, [activeGroupId, activeGroupEditorId]);

  // Pin active background media tab so LRU cannot unmount it
  const [pinnedMediaTabId, setPinnedMediaTabId] = useState<string | null>(() =>
    getActiveMediaTabId(),
  );
  useEffect(
    () => subscribeMediaRegistry(() => setPinnedMediaTabId(getActiveMediaTabId())),
    [],
  );

  // ── Drag-to-split state ────────────────────────────────────────────────
  const [dragTab, setDragTab] = useState<DraggingTabPayload | null>(null);
  const [dropTarget, setDropTarget] = useState<{ groupId: GroupId; zone: DropZone } | null>(null);
  const dropTargetRef = useRef<{ groupId: GroupId; zone: DropZone } | null>(null);
  const dragTabRef = useRef<DraggingTabPayload | null>(null);

  useEffect(() => {
    dragTabRef.current = dragTab;
  }, [dragTab]);

  useEffect(() => {
    if (!dragTab) return;

    const handleMove = (e: PointerEvent) => {
      setDragTab((prev) => (prev ? { ...prev, clientX: e.clientX, clientY: e.clientY } : null));
      const stage = stageRef.current;
      if (!stage) return;
      const slots = stage.querySelectorAll<HTMLElement>('[data-group-slot]');
      let found: { groupId: GroupId; zone: DropZone } | null = null;
      slots.forEach((slot) => {
        const rect = slot.getBoundingClientRect();
        if (
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
        ) {
          const gid = slot.getAttribute('data-group-slot');
          if (gid) {
            found = { groupId: gid, zone: computeDropZone(rect, e.clientX, e.clientY) };
          }
        }
      });
      dropTargetRef.current = found;
      setDropTarget(found);
    };

    const handleUp = () => {
      const payload = dragTabRef.current;
      const target = dropTargetRef.current;
      setDragTab(null);
      setDropTarget(null);
      dropTargetRef.current = null;

      if (!payload || !target) return;
      const store = useEditorPartStore.getState();

      if (target.zone === 'center') {
        if (target.groupId !== payload.sourceGroupId) {
          store.moveEditor(payload.tabId, payload.sourceGroupId, target.groupId);
        }
        return;
      }

      const dirMap: Record<Exclude<DropZone, 'center'>, SplitDirection> = {
        left: 'left',
        right: 'right',
        top: 'up',
        bottom: 'down',
      };
      const newGroupId = store.splitEditor(dirMap[target.zone], target.groupId, payload.tabId);
      if (newGroupId && payload.sourceGroupId !== newGroupId) {
        const src = useEditorPartStore.getState().groups[payload.sourceGroupId];
        if (src && src.editors.length > 1) {
          store.closeEditor(payload.tabId, payload.sourceGroupId);
        }
      }
    };

    window.addEventListener('pointermove', handleMove, { passive: true });
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [Boolean(dragTab)]);

  // ── Ordered groups & active layout mode ────────────────────────────────
  const orderedGroupIds = useMemo(() => getLeafGroupIds(grid), [grid]);
  const groupCount = orderedGroupIds.length;
  const maximizedGroupId = useMemo(
    () => orderedGroupIds.find((gid) => groups[gid]?.maximized) ?? null,
    [orderedGroupIds, groups],
  );

  const isCompactPaged =
    groupCount > 1 && sizeClass === 'compact' && compactSplitMode === 'paged' && !maximizedGroupId;
  const isKeyboardFocusCollapsed =
    groupCount > 1 &&
    sizeClass === 'compact' &&
    !isCompactPaged &&
    !maximizedGroupId &&
    keyboardVisible &&
    keyboardFocusMode !== 'off';

  const visibleGroupIds = useMemo(() => {
    if (maximizedGroupId) return new Set<GroupId>([maximizedGroupId]);
    if (isCompactPaged) {
      const target =
        compactPagedGroupId && groups[compactPagedGroupId] ? compactPagedGroupId : activeGroupId;
      return new Set<GroupId>([target]);
    }
    if (isKeyboardFocusCollapsed) {
      return new Set<GroupId>([activeGroupId]);
    }
    return new Set<GroupId>(orderedGroupIds);
  }, [
    maximizedGroupId,
    isCompactPaged,
    compactPagedGroupId,
    groups,
    activeGroupId,
    isKeyboardFocusCollapsed,
    orderedGroupIds,
  ]);

  const totalOpenEditors = useMemo(() => {
    let n = 0;
    for (const gid of orderedGroupIds) {
      n += groups[gid]?.editors.length ?? 0;
    }
    return n;
  }, [orderedGroupIds, groups]);

  // ── Measure stage size + every [data-group-slot] & [data-splitter-key] ──
  const measureSlots = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    const scale = readEffectiveElementScale(stage);
    const localStageW = stageRect.width / scale;
    const localStageH = stageRect.height / scale;
    if (localStageW > 0 && localStageH > 0) {
      updateStageSize(localStageW, localStageH);
    }

    const nextBounds: Record<GroupId, GroupBounds> = {};
    const slots = stage.querySelectorAll<HTMLElement>('[data-group-slot]');
    slots.forEach((slot) => {
      const gid = slot.getAttribute('data-group-slot');
      if (!gid) return;
      const r = slot.getBoundingClientRect();
      nextBounds[gid] = {
        x: Math.round((r.left - stageRect.left) / scale),
        y: Math.round((r.top - stageRect.top) / scale),
        width: Math.max(0, Math.round(r.width / scale)),
        height: Math.max(0, Math.round(r.height / scale)),
      };
    });

    setGroupBounds(nextBounds);

    const nextSplitters: SplitterOverlayRect[] = [];
    const splitterEls = stage.querySelectorAll<HTMLElement>('[data-splitter-key]');
    splitterEls.forEach((el) => {
      const key = el.getAttribute('data-splitter-key');
      const ori = el.getAttribute('data-splitter-orientation') === 'v' ? 'v' : 'h';
      if (!key) return;
      const r = el.getBoundingClientRect();
      const parentRect = el.parentElement?.getBoundingClientRect();
      const branchTotalPx = parentRect
        ? (ori === 'h' ? parentRect.width : parentRect.height) / scale
        : 0;
      nextSplitters.push({
        key,
        x: (r.left - stageRect.left) / scale,
        y: (r.top - stageRect.top) / scale,
        width: Math.max(1, r.width / scale),
        height: Math.max(1, r.height / scale),
        orientation: ori,
        branchTotalPx,
      });
    });
    setSplitterOverlays(nextSplitters);
  }, [setGroupBounds, updateStageSize]);

  useLayoutEffect(() => {
    measureSlots();
  }, [
    measureSlots,
    grid,
    groupCount,
    maximizedGroupId,
    isCompactPaged,
    isKeyboardFocusCollapsed,
    compactPagedGroupId,
    activeGroupId,
    totalOpenEditors,
    showTabsMode,
  ]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') return;
    let rafId: number | null = null;
    const schedule = () => {
      if (rafId != null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        measureSlots();
      });
    };
    const ro = new ResizeObserver(schedule);
    ro.observe(stage);
    window.addEventListener('resize', schedule);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', schedule);
      if (rafId != null) cancelAnimationFrame(rafId);
    };
  }, [measureSlots]);

  // ── Fixed, append-only mount order for Editor Host Layer ───────────────
  // NEVER reorder mounted views: moving a Mono/Monaco DOM node disposes it.
  const activeViewEntries = useMemo(() => {
    const map = new Map<string, { groupId: GroupId; tab: (typeof groups)[string]['editors'][number] }>();
    for (const gid of orderedGroupIds) {
      const g = groups[gid];
      if (!g) continue;
      for (const tab of g.editors) {
        map.set(makeViewKey(gid, tab.id), { groupId: gid, tab });
      }
    }
    return map;
  }, [orderedGroupIds, groups]);

  const [persistedMountOrder, setPersistedMountOrder] = useState<string[]>([]);
  const effectiveMountOrder = useMemo(() => {
    const next = persistedMountOrder.filter((vk) => activeViewEntries.has(vk));
    const seen = new Set(next);
    activeViewEntries.forEach((_val, vk) => {
      if (!seen.has(vk)) {
        next.push(vk);
      }
    });
    return next;
  }, [persistedMountOrder, activeViewEntries]);

  useEffect(() => {
    if (
      effectiveMountOrder.length !== persistedMountOrder.length ||
      effectiveMountOrder.some((vk, i) => persistedMountOrder[i] !== vk)
    ) {
      setPersistedMountOrder(effectiveMountOrder);
    }
  }, [effectiveMountOrder, persistedMountOrder]);

  // Determine which viewKeys stay mounted (visible active editors NEVER evicted!)
  const mountedViewKeys = useMemo(() => {
    const set = new Set<string>();
    // 1. Every visible group's active editor MUST be mounted
    for (const gid of orderedGroupIds) {
      const g = groups[gid];
      if (!g || !g.activeEditorId) continue;
      if (visibleGroupIds.has(gid)) {
        set.add(makeViewKey(gid, g.activeEditorId));
      }
    }
    // 2. Pinned media tab stays mounted in whichever group owns it
    if (pinnedMediaTabId) {
      for (const gid of orderedGroupIds) {
        if (groups[gid]?.editors.some((e) => e.id === pinnedMediaTabId)) {
          set.add(makeViewKey(gid, pinnedMediaTabId));
        }
      }
    }
    // 3. Fill remaining LRU budget from group MRU lists (active group first)
    const cap = Math.max(set.size, Number.isFinite(maxCachedTabs) ? maxCachedTabs : 10);
    const groupOrder = [
      activeGroupId,
      ...orderedGroupIds.filter((gid) => gid !== activeGroupId),
    ];
    for (const gid of groupOrder) {
      const g = groups[gid];
      if (!g) continue;
      for (const tabId of g.mru) {
        if (set.size >= cap) break;
        const vk = makeViewKey(gid, tabId);
        if (activeViewEntries.has(vk)) set.add(vk);
      }
    }
    return set;
  }, [
    orderedGroupIds,
    groups,
    visibleGroupIds,
    pinnedMediaTabId,
    maxCachedTabs,
    activeGroupId,
    activeViewEntries,
  ]);

  // ── Splitter Drag Logic ────────────────────────────────────────────────
  const [draggingSplitterKey, setDraggingSplitterKey] = useState<string | null>(null);
  const lastSplitterTapRef = useRef<{ key: string; ts: number } | null>(null);

  const handleSplitterPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    path: number[],
    orientation: 'h' | 'v',
    childIndex: number,
    sizes: number[],
    branchTotalPx: number,
  ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const splitterKey = `${path.join('.')}:${childIndex}`;
    const now = e.timeStamp;
    const prevTap = lastSplitterTapRef.current;
    if (prevTap && prevTap.key === splitterKey && now - prevTap.ts <= 320) {
      lastSplitterTapRef.current = null;
      evenGroupSizes();
      haptic('light');
      return;
    }
    lastSplitterTapRef.current = { key: splitterKey, ts: now };

    const handleEl = e.currentTarget;
    const activePointerId = e.pointerId;
    const scale = readEffectiveElementScale(stageRef.current);
    const totalPx = branchTotalPx;
    if (totalPx <= 0) return;

    try {
      handleEl.setPointerCapture?.(activePointerId);
    } catch {
      /* ignore unsupported pointer capture */
    }

    const startCoord = orientation === 'h' ? e.clientX : e.clientY;
    const initialSizes = [...sizes];
    const pairTotal = (initialSizes[childIndex] ?? 0.5) + (initialSizes[childIndex + 1] ?? 0.5);
    const minFraction = Math.min(0.2, 160 / totalPx);
    let lastSnapped: number | null = null;
    let moved = false;

    const longPressTimer = setTimeout(() => {
      if (!moved) {
        toggleMaximizeGroup(activeGroupId);
        haptic('medium');
      }
    }, 520);

    setDraggingSplitterKey(splitterKey);

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== activePointerId) return;
      if (ev.cancelable) ev.preventDefault();
      const coord = orientation === 'h' ? ev.clientX : ev.clientY;
      const deltaPx = (coord - startCoord) / scale;
      if (Math.abs(deltaPx) > 4) {
        moved = true;
        clearTimeout(longPressTimer);
      }

      let nextA = (initialSizes[childIndex] ?? 0.5) + deltaPx / totalPx;
      nextA = Math.max(minFraction, Math.min(pairTotal - minFraction, nextA));

      // Magnetic snap to common fractions (25%, 33%, 50%, 67%, 75%)
      let snappedTo: number | null = null;
      for (const snap of SNAP_TARGETS) {
        if (Math.abs(nextA - snap) <= SNAP_THRESHOLD && snap >= minFraction && snap <= pairTotal - minFraction) {
          nextA = snap;
          snappedTo = snap;
          break;
        }
      }
      if (snappedTo !== null && snappedTo !== lastSnapped) {
        haptic('selection');
      }
      lastSnapped = snappedTo;

      const nextSizes = [...initialSizes];
      nextSizes[childIndex] = nextA;
      nextSizes[childIndex + 1] = pairTotal - nextA;
      setBranchSizes(path, nextSizes);
    };

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== activePointerId) return;
      clearTimeout(longPressTimer);
      try {
        handleEl.releasePointerCapture?.(activePointerId);
      } catch {
        /* ignore */
      }
      setDraggingSplitterKey(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // ── Recursive Chrome Renderer ──────────────────────────────────────────
  const showPerGroupHeader = groupCount > 1 && showTabsMode !== 'none';

  const renderGroupPane = (groupId: GroupId) => {
    const group = groups[groupId];
    if (!group) return null;
    const idx = orderedGroupIds.indexOf(groupId) + 1;
    const isActive = groupId === activeGroupId;
    const isGroupEmpty = group.editors.length === 0;
    const showSingleEmptyStartPage = groupCount === 1 && isGroupEmpty;
    const isDropHere = dropTarget?.groupId === groupId;

    return (
      <div
        key={groupId}
        className={`ms-editor-group-pane${isActive ? ' is-active' : ''}`}
        onPointerDown={() => {
          if (!isActive) {
            useEditorPartStore.getState().focusGroup(groupId);
          }
        }}
      >
        {showPerGroupHeader && (
          <EditorGroupTabBar
            group={group}
            groupIndex={idx}
            totalGroups={groupCount}
            isActiveGroup={isActive}
            onStartTabDrag={(payload) => setDragTab(payload)}
          />
        )}

        <div className="ms-editor-group-slot" data-group-slot={groupId}>
          {showSingleEmptyStartPage ? (
            <StartPage />
          ) : isGroupEmpty ? (
            <div className="ms-group-empty-surface">
              <span>{t('Empty Editor Group {0}', idx)}</span>
              <div className="ms-group-empty-actions">
                <button
                  type="button"
                  className="ms-group-empty-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    useEditorPartStore.getState().closeGroup(groupId);
                  }}
                >
                  {t('Close Group')}
                </button>
              </div>
            </div>
          ) : null}

          {isDropHere && dropTarget && (
            <div className="ms-drop-overlay">
              <div
                className="ms-drop-zone-preview"
                style={getDropOverlayStyle(dropTarget.zone)}
              />
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderGridNode = (node: GridNode, path: number[]): React.ReactNode => {
    if (node.kind === 'leaf') {
      return renderGroupPane(node.groupId);
    }

    const orientation = node.orientation;
    const sizes = node.sizes;

    return (
      <div
        key={`branch-${path.join('-') || 'root'}`}
        className={`ms-grid-branch ms-grid-branch--${orientation}`}
      >
        {node.children.map((child, idx) => {
          const weight = sizes[idx] ?? 1 / node.children.length;
          const splitterKey = `${path.join('.')}:${idx}`;
          return (
            <React.Fragment key={child.kind === 'leaf' ? child.groupId : `b-${path.join('-')}-${idx}`}>
              <div
                className="ms-grid-child"
                style={{ flex: `${Math.max(0.05, weight)} 1 0%` }}
              >
                {renderGridNode(child, [...path, idx])}
              </div>
              {idx < node.children.length - 1 && (
                <div
                  className={`ms-grid-splitter ms-grid-splitter--${orientation}${draggingSplitterKey === splitterKey ? ' is-dragging' : ''}`}
                  data-splitter-key={splitterKey}
                  data-splitter-orientation={orientation}
                  aria-hidden="true"
                />
              )}
            </React.Fragment>
          );
        })}
      </div>
    );
  };

  // Keep latest splitter tree metadata in sync for Layer C overlay hit targets
  const splitterMeta = useMemo(() => {
    const map = new Map<string, SplitterMeta>();
    const walk = (node: GridNode, path: number[]) => {
      if (node.kind === 'leaf') return;
      for (let i = 0; i < node.children.length; i++) {
        if (i < node.children.length - 1) {
          map.set(`${path.join('.')}:${i}`, {
            path,
            orientation: node.orientation,
            childIndex: i,
            sizes: node.sizes,
          });
        }
        walk(node.children[i], [...path, i]);
      }
    };
    walk(grid, []);
    return map;
  }, [grid]);

  const renderChromeLayer = () => {
    // Maximized group takes over full stage
    if (maximizedGroupId && groups[maximizedGroupId]) {
      return renderGroupPane(maximizedGroupId);
    }

    // Compact Paged mode: pill pager + single visible group
    if (isCompactPaged) {
      const currentPagedId =
        compactPagedGroupId && groups[compactPagedGroupId] ? compactPagedGroupId : activeGroupId;
      return (
        <>
          <div className="ms-compact-pager-bar" data-mono-keep-focus="true">
            {orderedGroupIds.map((gid, idx) => {
              const g = groups[gid];
              const act = g?.editors.find((e) => e.id === g.activeEditorId);
              const isSelected = gid === currentPagedId;
              return (
                <button
                  key={gid}
                  type="button"
                  className={`ms-compact-pager-item${isSelected ? ' is-active' : ''}`}
                  onClick={() => {
                    haptic('light');
                    setCompactPagedGroupId(gid);
                    useEditorPartStore.getState().focusGroup(gid);
                  }}
                >
                  <span>G{idx + 1}</span>
                  <span>{act ? act.title : t('Empty')}</span>
                </button>
              );
            })}
          </div>
          {renderGroupPane(currentPagedId)}
        </>
      );
    }

    // Compact Keyboard Focus mode: collapse secondary groups into 36dp tappable header strips
    if (isKeyboardFocusCollapsed) {
      return (
        <>
          {orderedGroupIds.map((gid, idx) => {
            const g = groups[gid];
            if (!g) return null;
            if (gid === activeGroupId) {
              return <React.Fragment key={gid}>{renderGroupPane(gid)}</React.Fragment>;
            }
            return (
              <EditorGroupTabBar
                key={gid}
                group={g}
                groupIndex={idx + 1}
                totalGroups={groupCount}
                isActiveGroup={false}
                isCollapsedStrip
              />
            );
          })}
        </>
      );
    }

    // Default: nested split grid (or single full-bleed pane when groupCount === 1)
    return renderGridNode(grid, []);
  };

  return (
    <div ref={stageRef} className="ms-workbench-stage-root">
      {/* LAYER A: Group Chrome & Split Grid */}
      <div className="ms-group-chrome-layer">{renderChromeLayer()}</div>

      {/* LAYER B: Fixed Append-Only Editor Host Layer (editors NEVER re-parent in DOM) */}
      <div className="ms-editor-host-layer">
        {effectiveMountOrder.map((viewKey) => {
          const entry = activeViewEntries.get(viewKey);
          if (!entry) {
            return <div key={viewKey} style={{ display: 'none' }} />;
          }

          if (!mountedViewKeys.has(viewKey)) {
            return <div key={viewKey} style={{ display: 'none' }} />;
          }

          const { groupId, tab } = entry;
          const group = groups[groupId];
          const isGroupVisible = visibleGroupIds.has(groupId);
          const isTabActiveInGroup = group?.activeEditorId === tab.id;
          const isViewVisible = Boolean(isGroupVisible && isTabActiveInGroup);
          const isFocusedEditor = Boolean(isViewVisible && groupId === activeGroupId);
          const bounds = groupBounds[groupId];

          const slotStyle: React.CSSProperties =
            isViewVisible && bounds && bounds.width > 0 && bounds.height > 0
              ? {
                  display: 'block',
                  transform: `translate3d(${bounds.x}px, ${bounds.y}px, 0)`,
                  width: `${bounds.width}px`,
                  height: `${bounds.height}px`,
                }
              : {
                  display: 'none',
                  width: bounds ? `${Math.max(1, bounds.width)}px` : '100%',
                  height: bounds ? `${Math.max(1, bounds.height)}px` : '100%',
                };

          return (
            <div
              key={viewKey}
              className="ms-editor-host-slot"
              data-view-key={viewKey}
              data-group-id={groupId}
              style={slotStyle}
              onPointerDownCapture={() => {
                if (useEditorPartStore.getState().activeGroupId !== groupId) {
                  useEditorPartStore.getState().focusGroup(groupId);
                }
                maybeAutoCollapseFloatingTermisOnEditorTap();
              }}
            >
              <PanelErrorBoundary
                title={tab.title || tab.type}
                onClose={() => useEditorPartStore.getState().closeEditor(tab.id, groupId)}
              >
                <EditorViewResolver
                  tab={tab}
                  groupId={groupId}
                  isActive={isFocusedEditor}
                  isVisible={isViewVisible}
                  sizeClass={sizeClass}
                  bounds={bounds}
                />
              </PanelErrorBoundary>
            </div>
          );
        })}
      </div>

      {/* LAYER C: Full-edge transparent splitter hit layer (ABOVE editor host layer for ALL showTabs modes) */}
      {splitterOverlays.length > 0 && (
        <div className="ms-grid-splitter-overlay-layer">
          {splitterOverlays.map((s) => {
            const isDragging = draggingSplitterKey === s.key;
            const hitStyle: React.CSSProperties =
              s.orientation === 'h'
                ? {
                    left: `${Math.round(s.x - 10)}px`,
                    top: `${Math.round(s.y)}px`,
                    width: '20px',
                    height: `${Math.round(s.height)}px`,
                  }
                : {
                    left: `${Math.round(s.x)}px`,
                    top: `${Math.round(s.y - 10)}px`,
                    width: `${Math.round(s.width)}px`,
                    height: '20px',
                  };
            return (
              <div
                key={s.key}
                role="separator"
                aria-orientation={s.orientation === 'h' ? 'vertical' : 'horizontal'}
                aria-label={t('Resize Editor Split')}
                className={`ms-grid-splitter-hit ms-grid-splitter-hit--${s.orientation}${isDragging ? ' is-dragging' : ''}`}
                style={hitStyle}
                onPointerDown={(e) => {
                  const meta = splitterMeta.get(s.key);
                  if (!meta) return;
                  handleSplitterPointerDown(
                    e,
                    meta.path,
                    meta.orientation,
                    meta.childIndex,
                    meta.sizes,
                    s.branchTotalPx,
                  );
                }}
              />
            );
          })}
        </div>
      )}

      {/* Floating tab drag ghost */}
      {dragTab && (
        <div
          className="ms-drag-tab-ghost"
          style={{ left: dragTab.clientX + 12, top: dragTab.clientY + 12 }}
        >
          {dragTab.title}
        </div>
      )}

      {children}
    </div>
  );
};
