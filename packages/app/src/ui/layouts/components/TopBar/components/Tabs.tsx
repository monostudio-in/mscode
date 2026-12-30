// src/ui/layouts/MainLayout/components/TopBar/Tabs.tsx
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { haptic } from '@monostudio/editor';
import { useTabStore } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useDecorationStore } from '@/features/explorer/store/decorationStore';
import { useProblemsStore } from '@/features/termis/components/problems/store/problemsStore';
import { buildErrorFileKeySet, resolveTabLabelColor } from '@/features/workbench/tabErrorUtils';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { motion, AnimatePresence } from 'framer-motion';
import { Keyboard } from '@capacitor/keyboard';
import { useBackButtonStore } from '@/store/backButtonStore';
import { useMenuStore } from '@/store/menuStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { toast } from '@/store/toastStore';
import {
  requestCloseTab,
  requestCloseOtherTabs,
  requestCloseAllTabs,
} from '@/core/services/tabCloseGuard';
import { useEditorPartStore } from '@/features/workbench/editorPartStore';
import { getLeafGroupIds } from '@/features/workbench/gridUtils';
import { clientPointToBodyCss, readEffectiveElementScale } from '@/core/display/dpiScale';
import {
  canScrollInTouchDelta,
  computeTabControlOverlap,
  createTabScrollAutoHideController,
  resolveHiddenControlsForOverlap,
  type TabControlOverlap,
  type TabScrollAutoHideController,
} from '../tabScrollAutoHide';
import { RopeTabsOverlay, type RopeLivePullSession } from './RopeTabsOverlay';
import {
  formatFriendlyPath,
  resolveRelativePath,
} from '@/features/workspace/workspacePathResolver';
import { t, useLocale } from '@/core/l10n';

const TabActionBtn: React.FC<{ isDirty: boolean; onClose: (e: React.MouseEvent) => void }> = ({ isDirty, onClose }) => (
  <span className="tab-action-btn" onClick={onClose}>
    {isDirty ? <span className="tab-dirty-indicator" /> : <Icon name="close" size={14} />}
  </span>
);

const DecorationBadge: React.FC<{ badge: string; color: string; tooltip?: string }> = ({ badge, color, tooltip }) => (
  <span
    title={tooltip}
    style={{
      fontSize: '10px',
      fontWeight: 700,
      color,
      marginLeft: '6px',
      marginRight: '2px',
      flexShrink: 0,
      lineHeight: 1,
    }}
  >
    {badge}
  </span>
);

const LONG_PRESS_MS = 340;
/** Edge zone width — deeper into zone = faster scroll (Android-like) */
const EDGE_SCROLL_ZONE = 72;
const EDGE_SCROLL_MIN = 1.5;
const EDGE_SCROLL_MAX = 18;

type GhostTab = {
  id: string;
  title: string;
  dirty: boolean;
  icon?: string;
  decoration?: { badge: string; color: string; tooltip?: string } | null;
  titleColor?: string;
};

export interface TabsProps {
  autoHideControlsOnScroll?: boolean;
  onAutoHideControlsChange?: (hidden: TabControlOverlap) => void;
}

export const Tabs: React.FC<TabsProps> = ({
  autoHideControlsOnScroll = false,
  onAutoHideControlsChange,
}) => {
  useLocale();
  const {
    tabs,
    activeTabId,
    currentWorkspacePath,
    tabBarScrollLeft,
    setActiveTab,
    reorderTabs,
    updateTab,
    setTabBarScrollLeft,
  } = useTabStore();
  const { viewStates } = useEditorViewStateStore();
  const { settings } = useSettingsStore();
  const decorations = useDecorationStore(s => s.decorations);
  const problemMarkers = useProblemsStore(s => s.markers);
  const errorFileKeys = React.useMemo(() => buildErrorFileKeySet(problemMarkers), [problemMarkers]);

  const closeOnClick = settings['workbench.editor.closeOverviewOnClick'] ?? true;
  const tabOverviewStyle =
    settings['workbench.editor.tabOverviewStyle'] === 'rope' ? 'rope' : 'wrap';
  const reappearMode = settings['workbench.editor.tabPopupReappearMode'] ?? false;
  const showTabsIcon = settings['workbench.editor.showTabsIcon'] ?? true;
  const showTabsIconOnPopup = settings['workbench.editor.showTabsIconOnPopup'] ?? true;
  const tabGapRaw = Number(settings['workbench.editor.tabGap'] ?? 0);
  const tabGap = Number.isFinite(tabGapRaw) ? Math.max(0, Math.min(16, tabGapRaw)) : 0;

  const [showOverview, setShowOverview] = useState(false);
  const [ropeLaunch, setRopeLaunch] = useState<{
    barTopY: number;
    barLeftX: number;
    barWidth: number;
    initialPullIndex: number;
    initialPullOffsetY: number;
  }>({
    barTopY: 44,
    barLeftX: 8,
    barWidth: 360,
    initialPullIndex: 0,
    initialPullOffsetY: 80,
  });
  const activeRopePullRef = useRef<RopeLivePullSession | null>(null);
  const ropeTouchCleanupRef = useRef<(() => void) | null>(null);
  const ropeStartTimeRef = useRef(0);
  /** Peek mode triggered by long-pressing a tab in the Tab Overview popup. */
  const [peekState, setPeekState] = useState<{ peekTabId: string; returnTabId: string } | null>(null);
  const [isDesktop, setIsDesktop] = useState(window.innerWidth >= 768);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [dynamicBgStyle, setDynamicBgStyle] = useState<React.CSSProperties>({});

  // Double-tap active tab → toggle read-only mode
  const lastTapRef = useRef<{ tabId: string; ts: number } | null>(null);

  // Overview tab long-press tracking (for Peek Mode)
  const overviewLongPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const overviewLongPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const overviewLongPressTriggeredRef = useRef(false);

  // ── Drag-to-reorder ────────────────────────────────────────────────────
  const tabContainerRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const dragOffsetX = useRef(0);
  const dragOffsetY = useRef(0);
  const autoScrollRaf = useRef<number | null>(null);
  const scrollSpeedRef = useRef(0); // signed px/frame, updated every move
  const didDragRef = useRef(false);
  const draggingIdRef = useRef<string | null>(null);
  const insertIndexRef = useRef<number | null>(null);
  const liveOrderRef = useRef<string[]>([]);
  const pendingTabIdRef = useRef<string | null>(null);
  /** True while finger is down on a tab (blocks container vertical drag) */
  const tabPointerDownRef = useRef(false);
  const isTouchPointerRef = useRef(false);
  const touchDragActiveRef = useRef(false);
  const touchListenersCleanupRef = useRef<(() => void) | null>(null);

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragX, setDragX] = useState(0);
  const [dragY, setDragY] = useState(0);
  const [dragW, setDragW] = useState(0);
  const [dragH, setDragH] = useState(35);
  const [liveOrder, setLiveOrder] = useState<string[]>([]);
  const [ghostTab, setGhostTab] = useState<GhostTab | null>(null);
  const [poppingTabId, setPoppingTabId] = useState<string | null>(null);
  const popTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restoringTabScrollRef = useRef(false);
  const restoredTabScrollWsRef = useRef<string | null>(null);
  /** Blocks framer vertical drag while interacting with a tab */
  const [blockContainerDrag, setBlockContainerDrag] = useState(false);

  // Mobile TopBar controls auto-hide on tab scroll/touch
  const autoHideCallbackRef = useRef(onAutoHideControlsChange);
  autoHideCallbackRef.current = onAutoHideControlsChange;
  const autoHideControllerRef = useRef<TabScrollAutoHideController | null>(null);
  const autoHideActiveRef = useRef(false);
  const syncAutoHideControlsRef = useRef<((nextActive?: boolean) => void) | null>(null);
  const lastHiddenControlsRef = useRef<TabControlOverlap>({ leading: false, trailing: false });

  const triggerTabSwitchFeedback = useCallback((tabId: string) => {
    haptic('light');
    setPoppingTabId(tabId);
    if (popTimerRef.current) clearTimeout(popTimerRef.current);
    popTimerRef.current = setTimeout(() => {
      setPoppingTabId((prev) => (prev === tabId ? null : prev));
    }, 190);
  }, []);

  const clearLongPress = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }, []);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRaf.current != null) {
      cancelAnimationFrame(autoScrollRaf.current);
      autoScrollRaf.current = null;
    }
    scrollSpeedRef.current = 0;
  }, []);

  const getInsertIndexFromX = useCallback((clientX: number, order: string[], excludeId: string) => {
    const others = order.filter(id => id !== excludeId);
    for (let i = 0; i < others.length; i++) {
      const el = tabRefs.current.get(others[i]);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      const mid = rect.left + rect.width / 2;
      if (clientX < mid) return i;
    }
    return others.length;
  }, []);

  /**
   * Android-like edge scroll speed:
   * - distance into edge zone → 0..1 depth
   * - quadratic curve so deep edge feels faster (momentum)
   * - pulling back toward center slows down smoothly
   */
  const computeEdgeScrollSpeed = useCallback((clientX: number) => {
    const container = tabContainerRef.current;
    if (!container) return 0;
    const crect = container.getBoundingClientRect();

    if (clientX < crect.left + EDGE_SCROLL_ZONE) {
      const dist = Math.max(0, clientX - crect.left);
      const depth = 1 - dist / EDGE_SCROLL_ZONE; // 0 at zone edge, 1 at outer edge
      const t = depth * depth; // ease-in (momentum)
      return -(EDGE_SCROLL_MIN + t * (EDGE_SCROLL_MAX - EDGE_SCROLL_MIN));
    }
    if (clientX > crect.right - EDGE_SCROLL_ZONE) {
      const dist = Math.max(0, crect.right - clientX);
      const depth = 1 - dist / EDGE_SCROLL_ZONE;
      const t = depth * depth;
      return EDGE_SCROLL_MIN + t * (EDGE_SCROLL_MAX - EDGE_SCROLL_MIN);
    }
    return 0;
  }, []);

  const ensureAutoScrollLoop = useCallback(() => {
    if (autoScrollRaf.current != null) return;
    const step = () => {
      if (!draggingIdRef.current || !tabContainerRef.current) {
        autoScrollRaf.current = null;
        return;
      }
      const spd = scrollSpeedRef.current;
      if (spd !== 0) {
        tabContainerRef.current.scrollLeft += spd;
      }
      autoScrollRaf.current = requestAnimationFrame(step);
    };
    autoScrollRaf.current = requestAnimationFrame(step);
  }, []);

  const hoveredSplitSlotRef = useRef<string | null>(null);
  const clearSplitHighlight = useCallback(() => {
    hoveredSplitSlotRef.current = null;
    document.querySelectorAll('.ms-drop-target-highlight').forEach((el) => {
      el.classList.remove('ms-drop-target-highlight');
    });
  }, []);

  const updateDragPosition = useCallback((clientX: number, clientY?: number) => {
    const dragId = draggingIdRef.current;
    if (!dragId) return;

    const scale = readEffectiveElementScale(tabContainerRef.current);
    const bodyPt = clientPointToBodyCss(clientX, clientY ?? 0, scale);
    setDragX(bodyPt.x - dragOffsetX.current);
    if (clientY != null) {
      setDragY(bodyPt.y - dragOffsetY.current);
    }

    // Check whether the pointer is hovering over an existing split pane (when >1 split exists)
    let overSplitGroup: string | null = null;
    if (clientY != null) {
      const partState = useEditorPartStore.getState();
      if (getLeafGroupIds(partState.grid).length > 1) {
        const slots = document.querySelectorAll<HTMLElement>('[data-group-slot]');
        slots.forEach((slot) => {
          const r = slot.getBoundingClientRect();
          if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
            const gid = slot.getAttribute('data-group-slot');
            if (gid) overSplitGroup = gid;
          }
        });
      }
    }

    if (overSplitGroup !== hoveredSplitSlotRef.current) {
      document.querySelectorAll('.ms-drop-target-highlight').forEach((el) => {
        el.classList.remove('ms-drop-target-highlight');
      });
      hoveredSplitSlotRef.current = overSplitGroup;
      if (overSplitGroup) {
        document
          .querySelector<HTMLElement>(`[data-group-slot="${overSplitGroup}"]`)
          ?.classList.add('ms-drop-target-highlight');
      }
    }

    // Only reorder within main tab bar while not targeting a split pane
    if (!overSplitGroup) {
      const newIndex = getInsertIndexFromX(clientX, liveOrderRef.current, dragId);
      if (newIndex !== insertIndexRef.current) {
        insertIndexRef.current = newIndex;
        const others = liveOrderRef.current.filter(id => id !== dragId);
        const next = [...others.slice(0, newIndex), dragId, ...others.slice(newIndex)];
        liveOrderRef.current = next;
        setLiveOrder(next);
      }

      // Progressive edge scroll (Android momentum feel)
      scrollSpeedRef.current = computeEdgeScrollSpeed(clientX);
      if (scrollSpeedRef.current !== 0) {
        ensureAutoScrollLoop();
      }
    } else {
      stopAutoScroll();
    }
  }, [getInsertIndexFromX, computeEdgeScrollSpeed, ensureAutoScrollLoop, stopAutoScroll]);

  const finishDrag = useCallback(() => {
    stopAutoScroll();
    clearLongPress();

    touchListenersCleanupRef.current?.();
    touchListenersCleanupRef.current = null;
    touchDragActiveRef.current = false;
    isTouchPointerRef.current = false;

    const id = draggingIdRef.current;
    const order = liveOrderRef.current;
    const targetSplitGid = hoveredSplitSlotRef.current;
    clearSplitHighlight();

    if (id != null && targetSplitGid) {
      const partState = useEditorPartStore.getState();
      const sourceGroup = Object.values(partState.groups).find((g) =>
        g.editors.some((ed) => ed.id === id),
      );
      if (sourceGroup && sourceGroup.id !== targetSplitGid) {
        partState.moveEditor(id, sourceGroup.id, targetSplitGid);
      } else if (partState.groups[targetSplitGid]) {
        const tabObj = useTabStore.getState().tabs.find((t) => t.id === id);
        if (tabObj) {
          partState.openEditor(tabObj, { group: targetSplitGid, preview: false });
        }
      }
    } else if (id != null && order.length > 0) {
      const storeIds = useTabStore.getState().tabs.map(t => t.id);
      const changed = order.length === storeIds.length && order.some((tid, i) => storeIds[i] !== tid);
      if (changed) {
        reorderTabs(order);
      }
    }

    const container = tabContainerRef.current;
    if (container) {
      container.classList.remove('is-reordering');
      container.style.touchAction = '';
      // Release pointer capture
      try {
        if (pointerIdRef.current != null) {
          container.releasePointerCapture(pointerIdRef.current);
        }
      } catch { /* ignore */ }
    }

    draggingIdRef.current = null;
    insertIndexRef.current = null;
    pointerIdRef.current = null;
    pendingTabIdRef.current = null;
    tabPointerDownRef.current = false;
    liveOrderRef.current = [];

    setDraggingId(null);
    setBlockContainerDrag(false);
    setLiveOrder([]);
    setDragX(0);
    setDragY(0);
    setGhostTab(null);
  }, [stopAutoScroll, clearLongPress, clearSplitHighlight, reorderTabs]);

  const startDragging = useCallback((tabId: string, clientX: number, clientY?: number) => {
    const el = tabRefs.current.get(tabId);
    if (!el) return;
    const scale = readEffectiveElementScale(el);
    const rect = el.getBoundingClientRect();
    const scaledLeft = rect.left / scale;
    const scaledTop = rect.top / scale;
    const scaledW = rect.width / scale;
    const scaledH = rect.height / scale;
    const bodyPt = clientPointToBodyCss(clientX, clientY ?? rect.top + rect.height / 2, scale);
    dragOffsetX.current = bodyPt.x - scaledLeft;
    dragOffsetY.current = clientY != null ? bodyPt.y - scaledTop : scaledH / 2;
    draggingIdRef.current = tabId;

    const base = tabs.map(t => t.id);
    const idx = base.indexOf(tabId);
    insertIndexRef.current = idx;
    liveOrderRef.current = base;

    const container = tabContainerRef.current;
    if (container) {
      container.classList.add('is-reordering');
      container.style.touchAction = 'none';
      if (!isTouchPointerRef.current && pointerIdRef.current != null) {
        try {
          container.setPointerCapture(pointerIdRef.current);
        } catch { /* ignore */ }
      }
    }

    if (isTouchPointerRef.current) {
      touchDragActiveRef.current = true;
      touchListenersCleanupRef.current?.();
      const handleTouchMove = (ev: TouchEvent) => {
        if (!draggingIdRef.current || ev.touches.length === 0) return;
        if (ev.cancelable) ev.preventDefault();
        const pt = ev.touches[0]!;
        updateDragPosition(pt.clientX, pt.clientY);
      };
      const handleTouchEnd = (ev: TouchEvent) => {
        if (ev.type === 'touchend' && ev.touches.length > 0) return;
        if (draggingIdRef.current) {
          finishDrag();
        }
      };
      window.addEventListener('touchmove', handleTouchMove, { passive: false });
      window.addEventListener('touchend', handleTouchEnd);
      window.addEventListener('touchcancel', handleTouchEnd);
      touchListenersCleanupRef.current = () => {
        window.removeEventListener('touchmove', handleTouchMove);
        window.removeEventListener('touchend', handleTouchEnd);
        window.removeEventListener('touchcancel', handleTouchEnd);
      };
    }

    const ghostScale = readEffectiveElementScale(el);
    const ghostRect = el.getBoundingClientRect();
    setDraggingId(tabId);
    setBlockContainerDrag(true);
    setDragX(ghostRect.left / ghostScale);
    setDragY(ghostRect.top / ghostScale);
    setDragW(ghostRect.width / ghostScale);
    setDragH(ghostRect.height / ghostScale);
    setLiveOrder(base);

    const tab = tabs.find(t => t.id === tabId);
    if (tab) {
      const decoration = tab.filePath ? decorations[tab.filePath] : null;
      setGhostTab({
        id: tab.id,
        title: tab.title,
        dirty: viewStates[tab.id]?.isDirty ?? false,
        icon: tab.icon,
        decoration: decoration ?? null,
        titleColor: resolveTabLabelColor(tab.filePath, decoration?.color, errorFileKeys),
      });
    }

    didDragRef.current = true;
    haptic('selection');
  }, [tabs, decorations, errorFileKeys, viewStates, updateDragPosition, finishDrag]);

  const onPointerDownTab = useCallback((e: React.PointerEvent, tabId: string) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('.tab-action-btn')) return;
    if (draggingIdRef.current) return;

    // Critical: stop framer-motion container from capturing this as vertical drag
    e.stopPropagation();

    pointerIdRef.current = e.pointerId;
    pendingTabIdRef.current = tabId;
    tabPointerDownRef.current = true;
    isTouchPointerRef.current = e.pointerType === 'touch';
    touchDragActiveRef.current = false;
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    ropeStartTimeRef.current = e.timeStamp;
    didDragRef.current = false;
    setBlockContainerDrag(true);

    clearLongPress();
    longPressTimer.current = setTimeout(() => {
      if (pendingTabIdRef.current === tabId && pointerIdRef.current === e.pointerId) {
        startDragging(tabId, startXRef.current, startYRef.current);
      }
    }, LONG_PRESS_MS);
  }, [clearLongPress, startDragging]);

  const onPointerMove = useCallback((e: PointerEvent) => {
    if (pointerIdRef.current !== e.pointerId) return;

    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;

    if (!draggingIdRef.current) {
      // Continuously stream updates into an active live rope pull session
      const activePull = activeRopePullRef.current;
      if (activePull && activePull.active && !activePull.ended && activePull.pointerId === e.pointerId) {
        if (!activePull.isTouch) {
          e.preventDefault();
          activePull.clientX = e.clientX;
          activePull.clientY = e.clientY;
          activePull.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
          if (activePull.samples.length > 8) activePull.samples.shift();
        }
        return;
      }

      // Live continuous handoff for Rope Physics Tree: pulling down gently opens
      // the overlay immediately while Tabs.tsx keeps tracking the active pointer!
      if (
        tabOverviewStyle === 'rope' &&
        !showOverview &&
        tabs.length > 1 &&
        dy > 10 &&
        dy > Math.abs(dx) * 1.05
      ) {
        const rect = tabContainerRef.current?.getBoundingClientRect();
        const barTopY = rect ? rect.top : 44;
        const barLeftX = rect ? rect.left : 8;
        const barWidth = rect ? rect.width : window.innerWidth - 16;
        const touchedId = pendingTabIdRef.current;
        let initialPullIndex = touchedId ? tabs.findIndex((t) => t.id === touchedId) : -1;
        if (initialPullIndex < 0) {
          const rel = barWidth > 0 ? Math.max(0, Math.min(1, (e.clientX - barLeftX) / barWidth)) : 0.5;
          initialPullIndex = Math.round(rel * Math.max(0, tabs.length - 1));
        }

        clearLongPress();
        tabPointerDownRef.current = false;
        setBlockContainerDrag(false);
        pendingTabIdRef.current = null;
        didDragRef.current = true;

        const isTouch = e.pointerType === 'touch';
        const session: RopeLivePullSession = {
          active: true,
          ended: false,
          pointerId: e.pointerId,
          isTouch,
          startX: startXRef.current,
          startY: startYRef.current,
          clientX: e.clientX,
          clientY: e.clientY,
          samples: [
            { x: startXRef.current, y: startYRef.current, t: ropeStartTimeRef.current || e.timeStamp - 16 },
            { x: e.clientX, y: e.clientY, t: e.timeStamp },
          ],
        };
        activeRopePullRef.current = session;

        // Keep touch tracking alive synchronously with non-passive window listeners
        // so Android WebView never cancels or drops touchend during overlay mount!
        if (isTouch) {
          ropeTouchCleanupRef.current?.();
          const onRopeTouchMove = (ev: TouchEvent) => {
            if (!session.active || session.ended || ev.touches.length === 0) return;
            if (ev.cancelable) ev.preventDefault();
            const pt = ev.touches[0]!;
            session.clientX = pt.clientX;
            session.clientY = pt.clientY;
            session.samples.push({ x: pt.clientX, y: pt.clientY, t: ev.timeStamp });
            if (session.samples.length > 8) session.samples.shift();
          };
          const onRopeTouchEnd = (ev: TouchEvent) => {
            if (ev.type === 'touchend' && ev.touches.length > 0) return;
            session.ended = true;
            pointerIdRef.current = null;
            isTouchPointerRef.current = false;
            ropeTouchCleanupRef.current?.();
            ropeTouchCleanupRef.current = null;
          };
          window.addEventListener('touchmove', onRopeTouchMove, { passive: false });
          window.addEventListener('touchend', onRopeTouchEnd);
          window.addEventListener('touchcancel', onRopeTouchEnd);
          ropeTouchCleanupRef.current = () => {
            window.removeEventListener('touchmove', onRopeTouchMove);
            window.removeEventListener('touchend', onRopeTouchEnd);
            window.removeEventListener('touchcancel', onRopeTouchEnd);
          };
        }

        setRopeLaunch({
          barTopY,
          barLeftX,
          barWidth,
          initialPullIndex,
          initialPullOffsetY: dy,
        });
        setShowOverview(true);
        return;
      }

      // During long-press wait:
      // Cancel on clear vertical pull (overview gesture) OR quick horizontal swipe (tab strip scroll)
      const isVerticalPull = Math.abs(dy) > 18 && Math.abs(dy) > Math.abs(dx) * 1.4;
      const isTouchHorizontalSwipe = !isDesktop && Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.15;
      if (isVerticalPull || isTouchHorizontalSwipe) {
        clearLongPress();
        tabPointerDownRef.current = false;
        isTouchPointerRef.current = false;
        setBlockContainerDrag(false);
        pendingTabIdRef.current = null;
        pointerIdRef.current = null;
        return;
      }

      // Desktop: start reorder after small horizontal move without full long-press
      if (
        isDesktop &&
        pendingTabIdRef.current &&
        Math.abs(dx) > 6 &&
        Math.abs(dx) > Math.abs(dy)
      ) {
        clearLongPress();
        startDragging(pendingTabIdRef.current, e.clientX, e.clientY);
      }
      return;
    }

    // ── Active reorder drag ──────────────────────────────────────────────
    if (touchDragActiveRef.current) return; // Handled via non-passive window touchmove
    e.preventDefault();
    e.stopPropagation?.();
    updateDragPosition(e.clientX, e.clientY);
  }, [
    isDesktop,
    tabOverviewStyle,
    showOverview,
    tabs,
    clearLongPress,
    startDragging,
    updateDragPosition,
  ]);

  const onPointerUp = useCallback((e: PointerEvent) => {
    if (pointerIdRef.current !== e.pointerId) return;
    // Android WebView often emits pointercancel once touch starts moving freely; keep touch drag/rope pull alive until touchend
    const activePull = activeRopePullRef.current;
    if (e.type === 'pointercancel' && activePull && activePull.active && activePull.isTouch) {
      return;
    }
    if (e.type === 'pointercancel' && draggingIdRef.current && touchDragActiveRef.current) {
      return;
    }
    if (activePull && activePull.active && activePull.pointerId === e.pointerId) {
      if (!activePull.isTouch) {
        activePull.clientX = e.clientX;
        activePull.clientY = e.clientY;
        activePull.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
        if (activePull.samples.length > 8) activePull.samples.shift();
      }
      activePull.ended = true;
      ropeTouchCleanupRef.current?.();
      ropeTouchCleanupRef.current = null;
      pointerIdRef.current = null;
      pendingTabIdRef.current = null;
      tabPointerDownRef.current = false;
      isTouchPointerRef.current = false;
      setBlockContainerDrag(false);
      return;
    }
    clearLongPress();
    if (draggingIdRef.current) {
      finishDrag();
    } else {
      pointerIdRef.current = null;
      pendingTabIdRef.current = null;
      tabPointerDownRef.current = false;
      isTouchPointerRef.current = false;
      setBlockContainerDrag(false);
    }
  }, [clearLongPress, finishDrag]);

  useEffect(() => {
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [onPointerMove, onPointerUp]);

  useEffect(() => {
    return () => {
      clearLongPress();
      stopAutoScroll();
      touchListenersCleanupRef.current?.();
      touchListenersCleanupRef.current = null;
      ropeTouchCleanupRef.current?.();
      ropeTouchCleanupRef.current = null;
      if (popTimerRef.current) clearTimeout(popTimerRef.current);
    };
  }, [clearLongPress, stopAutoScroll]);

  // Persist horizontal tab bar scrollLeft across restarts (debounced + immediate lifecycle flush)
  useEffect(() => {
    const el = tabContainerRef.current;
    if (!el) return;

    let saveTimer: ReturnType<typeof setTimeout> | null = null;

    const flushScrollLeft = () => {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (restoringTabScrollRef.current) return;
      setTabBarScrollLeft(el.scrollLeft);
    };

    const onScroll = () => {
      if (restoringTabScrollRef.current) return;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(flushScrollLeft, 120);
    };

    const onVisChange = () => {
      if (document.visibilityState === 'hidden') flushScrollLeft();
    };

    el.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('pagehide', flushScrollLeft);

    return () => {
      el.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('pagehide', flushScrollLeft);
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (!restoringTabScrollRef.current) {
        setTabBarScrollLeft(el.scrollLeft);
      }
    };
  }, [setTabBarScrollLeft]);

  // Mobile-only: hide TopBar side controls while scrolling or holding tabs, reveal 400ms after release
  useEffect(() => {
    const el = tabContainerRef.current;
    if (!el) return;

    const measureOverlap = (): TabControlOverlap => {
      const firstTab = el.firstElementChild as HTMLElement | null;
      const lastTab = el.lastElementChild as HTMLElement | null;
      const header = el.parentElement;
      if (!firstTab || !lastTab || !header) {
        return { leading: false, trailing: false };
      }

      const hamburgerEl = header.querySelector('.hamburger-menu') as HTMLElement | null;
      const topTitleEl = header.querySelector('.toptitle-container') as HTMLElement | null;
      const isHamburgerRight = header.getAttribute('data-hamburger-side') === 'right';
      const hamburgerRect = hamburgerEl?.getBoundingClientRect();
      const topTitleRect = topTitleEl?.getBoundingClientRect();

      const hasHamburgerControl = Boolean(
        hamburgerEl &&
          hamburgerRect &&
          hamburgerRect.width > 1 &&
          getComputedStyle(hamburgerEl).visibility !== 'hidden',
      );
      const hasLeadingControl = !isHamburgerRight && hasHamburgerControl;
      const hasTopTitleControl = Boolean(topTitleEl && topTitleRect && topTitleRect.width > 1);
      const hasTrailingControl = hasTopTitleControl || (isHamburgerRight && hasHamburgerControl);

      const firstRect = firstTab.getBoundingClientRect();
      const lastRect = lastTab.getBoundingClientRect();
      const isRtl = getComputedStyle(el).direction === 'rtl';

      const trailingEdgeStartLtr = isHamburgerRight
        ? Math.min(
            hasTopTitleControl ? topTitleRect!.left : Infinity,
            hasHamburgerControl ? hamburgerRect!.left : Infinity,
          )
        : (topTitleRect?.left ?? 0);

      const trailingEdgeStartRtl = isHamburgerRight
        ? Math.min(
            hasTopTitleControl ? -topTitleRect!.right : Infinity,
            hasHamburgerControl ? -hamburgerRect!.right : Infinity,
          )
        : -(topTitleRect?.right ?? 0);

      return computeTabControlOverlap(
        isRtl
          ? {
              firstTabStart: -firstRect.right,
              lastTabEnd: -lastRect.left,
              leadingEnd: -(hamburgerRect?.left ?? 0),
              trailingStart: Number.isFinite(trailingEdgeStartRtl) ? trailingEdgeStartRtl : 0,
              hasLeadingControl,
              hasTrailingControl,
            }
          : {
              firstTabStart: firstRect.left,
              lastTabEnd: lastRect.right,
              leadingEnd: hamburgerRect?.right ?? 0,
              trailingStart: Number.isFinite(trailingEdgeStartLtr) ? trailingEdgeStartLtr : 0,
              hasLeadingControl,
              hasTrailingControl,
            },
      );
    };

    const syncHiddenControls = (nextActive?: boolean) => {
      if (typeof nextActive === 'boolean') {
        autoHideActiveRef.current = nextActive;
      }
      const active = autoHideActiveRef.current;
      const next = active
        ? resolveHiddenControlsForOverlap(true, measureOverlap())
        : { leading: false, trailing: false };
      const prev = lastHiddenControlsRef.current;
      if (prev.leading !== next.leading || prev.trailing !== next.trailing) {
        lastHiddenControlsRef.current = next;
        autoHideCallbackRef.current?.(next);
      }
    };
    syncAutoHideControlsRef.current = syncHiddenControls;

    const controller = createTabScrollAutoHideController({
      onChange: (hidden) => {
        syncHiddenControls(hidden);
      },
    });
    autoHideControllerRef.current = controller;
    controller.setEnabled(autoHideControlsOnScroll);

    const isScrollable = () => el.scrollWidth > el.clientWidth + 1;
    let touchStartX = 0;

    const handleTouchStart = (ev: TouchEvent) => {
      if (draggingIdRef.current) return;
      const target = ev.target as HTMLElement | null;
      if (target?.closest('.tab-action-btn')) return;
      const touch = ev.touches[0];
      if (!touch) return;
      touchStartX = touch.clientX;
      controller.onTouchStart(touch.clientX, touch.clientY);
    };

    const handleTouchMove = (ev: TouchEvent) => {
      if (draggingIdRef.current) return;
      const touch = ev.touches[0];
      if (!touch) return;
      const overlap = measureOverlap();
      const hasAnyOverlap = overlap.leading || overlap.trailing;
      const canScrollDir = canScrollInTouchDelta({
        deltaX: touch.clientX - touchStartX,
        scrollLeft: el.scrollLeft,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        isRtl: getComputedStyle(el).direction === 'rtl',
      });
      controller.onTouchMove(
        touch.clientX,
        touch.clientY,
        isScrollable() && hasAnyOverlap && canScrollDir,
      );
    };

    const handleTouchEnd = (ev: TouchEvent) => {
      if (ev.type === 'touchend' && ev.touches.length > 0) return;
      controller.onTouchEnd();
    };

    const handleScroll = () => {
      if (restoringTabScrollRef.current || draggingIdRef.current) return;
      const overlap = measureOverlap();
      controller.onScroll(isScrollable() && (overlap.leading || overlap.trailing));
      syncHiddenControls();
    };

    // Capture phase ensures we still observe touches when individual .tab elements call stopPropagation()
    el.addEventListener('touchstart', handleTouchStart, { capture: true, passive: true });
    el.addEventListener('touchmove', handleTouchMove, { capture: true, passive: true });
    el.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    return () => {
      el.removeEventListener('touchstart', handleTouchStart, true);
      el.removeEventListener('touchmove', handleTouchMove, true);
      el.removeEventListener('scroll', handleScroll);
      window.removeEventListener('touchend', handleTouchEnd);
      window.removeEventListener('touchcancel', handleTouchEnd);
      controller.dispose();
      autoHideControllerRef.current = null;
      syncAutoHideControlsRef.current = null;
      autoHideActiveRef.current = false;
    };
  }, []);

  useEffect(() => {
    const controller = autoHideControllerRef.current;
    if (!controller) return;
    const canAutoHide = autoHideControlsOnScroll && !showOverview && !peekState && !draggingId;
    controller.setEnabled(canAutoHide);
    if (canAutoHide) {
      syncAutoHideControlsRef.current?.();
    }
  }, [autoHideControlsOnScroll, showOverview, peekState, draggingId, tabs.length]);

  // Restore saved horizontal tab bar scrollLeft once tabs mount for the current workspace
  useEffect(() => {
    const el = tabContainerRef.current;
    if (!el || tabs.length === 0) return;

    const wsKey = currentWorkspacePath || '__default_workspace__';
    if (restoredTabScrollWsRef.current === wsKey) return;
    restoredTabScrollWsRef.current = wsKey;

    if (settings['workbench.session.restoreTabScroll'] === false) return;

    const target = Math.max(0, Math.round(tabBarScrollLeft));
    if (target <= 0) return;

    let cancelled = false;
    let rafId: number | null = null;
    let attempts = 0;
    restoringTabScrollRef.current = true;

    const cancelRestore = () => {
      cancelled = true;
      restoringTabScrollRef.current = false;
      if (rafId != null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      el.removeEventListener('touchstart', cancelRestore);
      el.removeEventListener('wheel', cancelRestore);
      el.removeEventListener('pointerdown', cancelRestore);
    };

    const applyScroll = () => {
      if (cancelled) return;
      el.scrollLeft = target;
      attempts += 1;
      const reached = Math.abs(el.scrollLeft - target) <= 2;
      const hasOverflow = el.scrollWidth > el.clientWidth;
      if ((reached && hasOverflow) || attempts >= 12) {
        cancelRestore();
        return;
      }
      rafId = requestAnimationFrame(applyScroll);
    };

    el.addEventListener('touchstart', cancelRestore, { passive: true });
    el.addEventListener('wheel', cancelRestore, { passive: true });
    el.addEventListener('pointerdown', cancelRestore, { passive: true });
    rafId = requestAnimationFrame(applyScroll);

    return () => cancelRestore();
  }, [tabs.length, currentWorkspacePath, tabBarScrollLeft]);

  // Disable vertical pull-down while tab pointer is down or reordering
  const containerDragEnabled = !blockContainerDrag && !draggingId;

  useEffect(() => {
    if (showOverview && tabOverviewStyle === 'wrap') {
      const handlerId = 'tab-overview-close-handler';
      useBackButtonStore.getState().push(handlerId, () => {
        setShowOverview(false);
        return true;
      });
      return () => {
        useBackButtonStore.getState().remove(handlerId);
      };
    }
  }, [showOverview, tabOverviewStyle]);

  const exitPeekMode = useCallback(() => {
    setPeekState((current) => {
      if (!current) return null;
      const openTabs = useTabStore.getState().tabs;
      if (current.returnTabId && openTabs.some((t) => t.id === current.returnTabId)) {
        setActiveTab(current.returnTabId);
      }
      return null;
    });
  }, [setActiveTab]);

  // Clear peek mode automatically if the peeked tab is closed
  useEffect(() => {
    if (peekState && !tabs.some((t) => t.id === peekState.peekTabId)) {
      setPeekState(null);
    }
  }, [peekState, tabs]);

  // Hardware back button exits peek mode back to origin tab
  useEffect(() => {
    if (!peekState) return;
    const handlerId = 'tab-peek-exit-handler';
    useBackButtonStore.getState().push(handlerId, () => {
      exitPeekMode();
      return true;
    });
    return () => {
      useBackButtonStore.getState().remove(handlerId);
    };
  }, [peekState, exitPeekMode]);

  const clearOverviewLongPress = useCallback(() => {
    if (overviewLongPressTimerRef.current) {
      clearTimeout(overviewLongPressTimerRef.current);
      overviewLongPressTimerRef.current = null;
    }
    overviewLongPressOriginRef.current = null;
  }, []);

  useEffect(() => () => clearOverviewLongPress(), [clearOverviewLongPress]);

  useEffect(() => {
    const handleResize = () => setIsDesktop(window.innerWidth >= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (isDesktop) return;
    let showSub: any;
    let hideSub: any;
    const initKeyboardListeners = async () => {
      try {
        showSub = await Keyboard.addListener('keyboardWillShow', () => setIsKeyboardOpen(true));
        hideSub = await Keyboard.addListener('keyboardWillHide', () => setIsKeyboardOpen(false));
      } catch (err) {
        console.warn('Capacitor Keyboard plugin not found.', err);
      }
    };
    initKeyboardListeners();
    return () => {
      if (showSub) showSub.remove();
      if (hideSub) hideSub.remove();
    };
  }, [isDesktop]);

  useEffect(() => {
    if (showOverview) {
      const generateRandomPattern = (): React.CSSProperties => {
        const numShapes = Math.floor(Math.random() * 5) + 5;
        const images: string[] = [];
        const sizes: string[] = [];
        const positions: string[] = [];

        for (let i = 0; i < numShapes; i++) {
          const colorChance = Math.random();
          let fill = 'none';
          let stroke = 'none';
          let strokeWidth = '1';

          if (colorChance < 0.15) {
            fill = 'rgba(144, 238, 144, 0.08)';
            stroke = 'none';
            strokeWidth = '0';
          } else if (colorChance < 0.575) {
            fill = 'rgba(173, 216, 230, 0.04)';
            stroke = 'rgba(173, 216, 230, 0.15)';
          } else {
            fill = 'rgba(10, 20, 40, 0.02)';
            stroke = 'rgba(10, 20, 40, 0.1)';
          }

          const svgString = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><rect x='1' y='1' width='98' height='98' fill='${fill}' stroke='${stroke}' stroke-width='${strokeWidth}'/></svg>`;
          images.push(`url("data:image/svg+xml;utf8,${encodeURIComponent(svgString)}")`);

          const isSquare = Math.random() > 0.5;
          const width = Math.floor(Math.random() * 100) + 30;
          const height = isSquare ? width : Math.floor(Math.random() * 100) + 30;
          sizes.push(`${width}px ${height}px`);

          const posX = Math.floor(Math.random() * 35) + 65;
          const posY = Math.floor(Math.random() * 100);
          positions.push(`${posX}% ${posY}%`);
        }

        return {
          backgroundImage: images.join(', '),
          backgroundSize: sizes.join(', '),
          backgroundPosition: positions.join(', '),
          backgroundRepeat: 'no-repeat',
          position: 'absolute',
          inset: 0,
          zIndex: -1,
          pointerEvents: 'none',
        };
      };
      setDynamicBgStyle(generateRandomPattern());
    }
  }, [showOverview]);

  const handleDragEndTopBar = (_e: any, info: any) => {
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }
    if (info.offset.y > 46 && tabs.length > 1) {
      if (tabOverviewStyle === 'rope') {
        const rect = tabContainerRef.current?.getBoundingClientRect();
        const barTopY = rect ? rect.top : 44;
        const barLeftX = rect ? rect.left : 8;
        const barWidth = rect ? rect.width : window.innerWidth - 16;
        const pointerX = typeof info.point?.x === 'number' ? info.point.x : barLeftX + barWidth / 2;
        const rel = barWidth > 0 ? Math.max(0, Math.min(1, (pointerX - barLeftX) / barWidth)) : 0.5;
        const initialPullIndex = Math.round(rel * Math.max(0, tabs.length - 1));
        setRopeLaunch({
          barTopY,
          barLeftX,
          barWidth,
          initialPullIndex,
          initialPullOffsetY: Math.max(52, info.offset.y),
        });
      }
      setShowOverview(true);
    }
  };

  const handleDragEndOverlay = (_e: any, info: any) => {
    if (!isDesktop && info.offset.y < -50) setShowOverview(false);
  };

  const handleClose = (tabId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    void requestCloseTab(tabId).then((closed) => {
      if (closed && useTabStore.getState().tabs.length === 0) {
        setShowOverview(false);
      }
    });
  };

  const isDirty = (id: string) => viewStates[id]?.isDirty ?? false;
  const shouldRenderRope = showOverview && tabOverviewStyle === 'rope';
  const shouldRenderPanel =
    showOverview &&
    tabOverviewStyle === 'wrap' &&
    !(reappearMode && !isDesktop && isKeyboardOpen);

  const handleTabClick = (tabId: string) => {
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }

    const now = Date.now();
    const prev = lastTapRef.current;

    // Double-tap on the already active code editor tab → toggle Read-Only mode
    if (tabId === activeTabId && prev && prev.tabId === tabId && now - prev.ts <= 340) {
      lastTapRef.current = null;
      const targetTab = tabs.find((t) => t.id === tabId);
      if (targetTab && targetTab.type === 'code') {
        const nextReadOnly = !targetTab.readOnly;
        updateTab(tabId, { readOnly: nextReadOnly });
        haptic('light');
        toast.info(
          nextReadOnly
            ? t('Read-only mode enabled ({0})', targetTab.title)
            : t('Read-only mode disabled ({0})', targetTab.title),
        );
      }
      return;
    }

    lastTapRef.current = { tabId, ts: now };

    if (tabId !== activeTabId) {
      triggerTabSwitchFeedback(tabId);
    }
    setActiveTab(tabId);
  };

  const handleTabContextMenu = useCallback(
    (e: React.MouseEvent, tab: { id: string; title: string; filePath?: string; type?: string; readOnly?: boolean }) => {
      e.preventDefault();
      e.stopPropagation();

      const copyText = (text: string) => {
        if (!text) return;
        navigator.clipboard?.writeText(text).catch(() => {});
      };

      const rawFilePath = tab.filePath || tab.id;
      const wsRoot = useExplorerStore.getState().workspacePath || '';
      const filePath = formatFriendlyPath(rawFilePath);
      const relPath = resolveRelativePath(rawFilePath, wsRoot);

      const partState = useEditorPartStore.getState();
      const orderedGroupIds = getLeafGroupIds(partState.grid);
      const ownerGroupId = partState.groups[partState.activeGroupId]?.editors.some((ed) => ed.id === tab.id)
        ? partState.activeGroupId
        : orderedGroupIds.find((gid) => partState.groups[gid]?.editors.some((ed) => ed.id === tab.id))
          ?? partState.activeGroupId;
      const ownerGroup = partState.groups[ownerGroupId];
      const isPinned = Boolean(ownerGroup?.pinnedIds.includes(tab.id));
      const hasClosed = partState.closedEditorStack.length > 0;

      const menuItems: any[] = [
        {
          id: 'tab-close',
          label: t('Close'),
          onClick: () => { void requestCloseTab(tab.id); },
        },
        {
          id: 'tab-close-others',
          label: t('Close Others'),
          onClick: () => { void requestCloseOtherTabs(tab.id); },
        },
        {
          id: 'tab-close-right',
          label: t('Close to the Right'),
          onClick: () => { useEditorPartStore.getState().closeEditorsToRight(tab.id, ownerGroupId); },
        },
        {
          id: 'tab-close-saved',
          label: t('Close Saved'),
          onClick: () => { useEditorPartStore.getState().closeUnmodifiedEditors(ownerGroupId); },
        },
        {
          id: 'tab-close-all',
          label: t('Close All'),
          onClick: () => { void requestCloseAllTabs(); },
        },
        ...(hasClosed
          ? [
              {
                id: 'tab-reopen-closed',
                label: t('Reopen Closed Editor'),
                onClick: () => { useEditorPartStore.getState().reopenClosedEditor(); },
              },
            ]
          : []),
        { id: 'tab-sep-split', type: 'separator', label: '' },
        {
          id: 'tab-split-right',
          label: t('Split Right'),
          onClick: () => { useEditorPartStore.getState().splitEditor('right', ownerGroupId, tab.id); },
        },
        {
          id: 'tab-split-down',
          label: t('Split Down'),
          onClick: () => { useEditorPartStore.getState().splitEditor('down', ownerGroupId, tab.id); },
        },
        {
          id: 'tab-toggle-pin',
          label: isPinned ? t('Unpin Tab') : t('Pin Tab'),
          icon: 'pin',
          onClick: () => { useEditorPartStore.getState().togglePinEditor(tab.id, ownerGroupId); },
        },
        ...(tab.type === 'code'
          ? [
              { id: 'tab-sep-ro', type: 'separator', label: '' },
              {
                id: 'tab-toggle-readonly',
                label: tab.readOnly ? t('Disable Read-Only Mode') : t('Enable Read-Only Mode'),
                icon: tab.readOnly ? 'unlock' : 'lock',
                onClick: () => {
                  const nextRo = !tab.readOnly;
                  updateTab(tab.id, { readOnly: nextRo });
                  toast.info(
                    nextRo
                      ? t('Read-only mode enabled ({0})', tab.title)
                      : t('Read-only mode disabled ({0})', tab.title),
                  );
                },
              },
            ]
          : []),
        ...(tab.filePath
          ? [
              { id: 'tab-sep-history', type: 'separator', label: '' },
              {
                id: 'tab-file-history',
                label: t('File History'),
                icon: 'history',
                onClick: () => {
                  void commands.executeCommand('workbench.action.showFileHistory', tab.filePath);
                },
              },
            ]
          : []),
        { id: 'tab-sep-1', type: 'separator', label: '' },
        {
          id: 'tab-copy-path',
          label: t('Copy Path'),
          onClick: () => copyText(filePath),
        },
        {
          id: 'tab-copy-rel-path',
          label: t('Copy Relative Path'),
          onClick: () => copyText(relPath),
        },
        {
          id: 'tab-copy-breadcrumbs-path',
          label: t('Copy Breadcrumbs Path'),
          onClick: () => {
            const ed = useActiveEditorStore.getState().getEditorForTab(tab.id);
            const bcPath = ed?.getBreadcrumbs?.()?.getCopyPath?.();
            if (bcPath) {
              copyText(bcPath);
            } else {
              copyText(relPath.split('/').filter(Boolean).join(' › '));
            }
          },
        },
      ];

      useMenuStore.getState().openMenu('tab/context', e.clientX, e.clientY, menuItems);
    },
    [updateTab],
  );

  const displayIds = draggingId && liveOrder.length > 0 ? liveOrder : tabs.map(t => t.id);
  const tabById = React.useMemo(() => new Map(tabs.map(t => [t.id, t])), [tabs]);
  const peekTab = peekState ? tabById.get(peekState.peekTabId) ?? null : null;

  const renderTabInner = (
    tab: { id: string; title: string; icon?: string; filePath?: string; readOnly?: boolean },
    opts?: { faded?: boolean }
  ) => {
    const dirty = isDirty(tab.id);
    const decoration = tab.filePath ? decorations[tab.filePath] : null;
    const titleColor = resolveTabLabelColor(tab.filePath, decoration?.color, errorFileKeys);
    return (
      <>
        {showTabsIcon && (
          tab.icon
            ? <Icon name={tab.icon as any} size={14} style={{ opacity: opts?.faded ? 0.45 : 0.8 }} />
            : <FileIcon name={tab.title} isDir={false} />
        )}
        <span
          className="tab-title"
          style={{
            fontStyle: dirty ? 'italic' : 'normal',
            color: titleColor,
            opacity: opts?.faded ? 0.5 : 1,
          }}
        >
          {tab.title}
        </span>
        {tab.readOnly && (
          <span className="tab-readonly-badge" title={t('Read-Only (double-tap active tab to unlock)')}>
            <Icon name="lock" size={11} />
          </span>
        )}
        {decoration && (
          <DecorationBadge badge={decoration.badge} color={decoration.color} tooltip={decoration.tooltip} />
        )}
        <TabActionBtn isDirty={dirty} onClose={opts?.faded ? () => {} : (e) => handleClose(tab.id, e)} />
      </>
    );
  };

  return (
    <>
      <motion.div
        ref={tabContainerRef}
        className={`tab-container${draggingId ? ' is-reordering' : ''}`}
        data-mono-keep-focus="true"
        data-has-gap={tabGap > 0 ? 'true' : undefined}
        drag={containerDragEnabled && !peekTab && tabOverviewStyle !== 'rope' ? 'y' : false}
        onPointerDown={(e) => {
          if (tabOverviewStyle !== 'rope' || showOverview || tabs.length <= 1) return;
          if (e.button !== 0 && e.pointerType === 'mouse') return;
          if ((e.target as HTMLElement).closest('.tab, .tab-action-btn')) return;
          pointerIdRef.current = e.pointerId;
          pendingTabIdRef.current = null;
          startXRef.current = e.clientX;
          startYRef.current = e.clientY;
          ropeStartTimeRef.current = e.timeStamp;
        }}
        style={{
          // Keep the touched element alive for Android WebView touch events while Rope overlay is mounted
          visibility: shouldRenderRope ? 'visible' : (showOverview || peekTab ? 'hidden' : 'visible'),
          opacity: shouldRenderRope ? 0 : 1,
          pointerEvents: shouldRenderRope ? 'none' : 'auto',
          position: 'relative',
          '--ms-tab-gap': `${tabGap}px`,
        } as React.CSSProperties}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={0.2}
        onDragEnd={handleDragEndTopBar}
        onMouseDown={(e) => {
          if (!(e.target as HTMLElement).closest('.tab-action-btn')) {
            e.preventDefault();
          }
        }}
        title={t('Pull down to see all tabs · Double-tap active tab for read-only · Long-press a tab to reorder')}
      >
        {(() => {
          const activeIndex = activeTabId ? displayIds.indexOf(activeTabId) : -1;
          return displayIds.map((id, index) => {
            const tab = tabById.get(id);
            if (!tab) return null;

            const isDraggingThis = draggingId === tab.id;
            const isActive = activeTabId === tab.id;
            const isBeforeActive = activeIndex > 0 && index === activeIndex - 1;
            const isAfterActive = activeIndex >= 0 && index === activeIndex + 1;
            const neighborClasses = `${isBeforeActive ? ' tab-before-active' : ''}${isAfterActive ? ' tab-after-active' : ''}`;

            return (
              <motion.div
                key={tab.id}
                ref={(el) => {
                  if (el) tabRefs.current.set(tab.id, el);
                  else tabRefs.current.delete(tab.id);
                }}
                layout={!!draggingId}
                transition={{ type: 'spring', stiffness: 500, damping: 35, mass: 0.6 }}
                className={`tab${isDraggingThis ? ' tab-drag-placeholder' : ''}${isActive ? ' active' : ''}${neighborClasses}${!isDraggingThis && poppingTabId === tab.id ? ' ms-tab-pop' : ''}${!isDraggingThis && draggingId ? ' tab-shift' : ''}`}
                style={isDraggingThis ? {
                  width: dragW || undefined,
                  minWidth: dragW || 100,
                  maxWidth: dragW || 160,
                  flexShrink: 0,
                  pointerEvents: 'none',
                } : undefined}
                aria-hidden={isDraggingThis || undefined}
                onClick={isDraggingThis ? undefined : () => handleTabClick(tab.id)}
                onContextMenu={isDraggingThis ? undefined : (e) => handleTabContextMenu(e, tab)}
                onTouchStart={isDraggingThis ? undefined : (e) => {
                  if (!(e.target as HTMLElement).closest('.tab-action-btn')) {
                    e.stopPropagation();
                  }
                }}
                onPointerDown={isDraggingThis ? undefined : (e) => onPointerDownTab(e, tab.id)}
                data-dirty={isDirty(tab.id) ? 'true' : 'false'}
              >
                {renderTabInner(tab, isDraggingThis ? { faded: true } : undefined)}
              </motion.div>
            );
          });
        })()}
      </motion.div>

      {/* Floating ghost following the finger */}
      {ghostTab && draggingId && (
        <div
          className={`tab tab-drag-ghost${activeTabId === ghostTab.id ? ' active' : ''}`}
          data-mono-keep-focus="true"
          style={{
            position: 'fixed',
            left: dragX,
            top: dragY,
            width: dragW,
            height: dragH,
            zIndex: 10000,
            pointerEvents: 'none',
            boxShadow: '0 10px 28px rgba(0,0,0,0.5)',
            transform: 'scale(1.05)',
            opacity: 0.97,
            borderRadius: 4,
            touchAction: 'none',
          }}
        >
          {showTabsIcon && (
            ghostTab.icon
              ? <Icon name={ghostTab.icon as any} size={14} style={{ opacity: 0.8 }} />
              : <FileIcon name={ghostTab.title} isDir={false} />
          )}
          <span
            className="tab-title"
            style={{
              fontStyle: ghostTab.dirty ? 'italic' : 'normal',
              color: ghostTab.titleColor ?? (ghostTab.decoration ? ghostTab.decoration.color : undefined),
            }}
          >
            {ghostTab.title}
          </span>
          {ghostTab.decoration && (
            <DecorationBadge
              badge={ghostTab.decoration.badge}
              color={ghostTab.decoration.color}
              tooltip={ghostTab.decoration.tooltip}
            />
          )}
          <TabActionBtn isDirty={ghostTab.dirty} onClose={() => {}} />
        </div>
      )}

      {showOverview && tabOverviewStyle === 'wrap' && (
        <div className="tab-bar-overview-header" data-mono-keep-focus="true" onClick={() => !isDesktop && setShowOverview(false)}>
          <span className="tab-bar-overview-title">{t('OPEN EDITORS')}</span>
          <span className="tab-bar-overview-count">{tabs.length}</span>
          <span className="tab-bar-overview-close-btn" onClick={(e) => { e.stopPropagation(); setShowOverview(false); }}>
            <Icon name="close" size={16} />
          </span>
        </div>
      )}

      {!showOverview && peekTab && (
        <div className="tab-bar-peek-header" data-mono-keep-focus="true">
          <div className="tab-bar-peek-tab" title={t('Peeked from Open Editors — tap × to return to previous file')}>
            {showTabsIcon && (
              peekTab.icon
                ? <Icon name={peekTab.icon as any} size={14} style={{ opacity: 0.85 }} />
                : <FileIcon name={peekTab.title} isDir={false} />
            )}
            <span
              className="tab-title"
              style={{
                fontStyle: isDirty(peekTab.id) ? 'italic' : 'normal',
                color: resolveTabLabelColor(
                  peekTab.filePath,
                  peekTab.filePath && decorations[peekTab.filePath] ? decorations[peekTab.filePath]!.color : undefined,
                  errorFileKeys,
                ),
              }}
            >
              {peekTab.title}
            </span>
            {peekTab.readOnly && (
              <span className="tab-readonly-badge" title={t('Read-Only')}>
                <Icon name="lock" size={11} />
              </span>
            )}
            {isDirty(peekTab.id) && <span className="tab-dirty-indicator" />}
            <span
              className="tab-bar-peek-close-btn"
              title={t('Return to previous file')}
              onClick={(e) => {
                e.stopPropagation();
                haptic('light');
                exitPeekMode();
              }}
            >
              <Icon name="close" size={14} />
            </span>
          </div>
        </div>
      )}

      <AnimatePresence>
        {shouldRenderPanel && (
          <motion.div
            className="tab-overview-overlay"
            data-mono-keep-focus="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={() => setShowOverview(false)}
            drag={isDesktop ? false : 'y'}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={0.4}
            onDragEnd={handleDragEndOverlay}
          >
            <motion.div
              className="tab-overview-box"
              onClick={(e) => e.stopPropagation()}
              initial={{ y: isDesktop ? 0 : -20, x: isDesktop ? 10 : 0, scaleY: isDesktop ? 1 : 0.95 }}
              animate={{ y: 0, x: 0, scaleY: 1 }}
              exit={{ y: isDesktop ? 0 : -20, x: isDesktop ? 10 : 0, scaleY: isDesktop ? 1 : 0.95 }}
              style={{ transformOrigin: isDesktop ? 'top right' : 'top center' }}
              transition={{ type: 'spring', damping: 25, stiffness: 400 }}
            >
              <div style={dynamicBgStyle} />

              <div className="tab-overview-list">
                {tabs.length === 0 && <div className="no-tabs">{t('No open tabs')}</div>}

                {tabs.map(tab => {
                  const dirty = isDirty(tab.id);
                  const decoration = tab.filePath ? decorations[tab.filePath] : null;

                  return (
                    <div
                      key={tab.id}
                      className={`tab ${activeTabId === tab.id ? 'active' : ''}${poppingTabId === tab.id ? ' ms-tab-pop' : ''}`}
                      onPointerDown={(e) => {
                        if ((e.target as HTMLElement).closest('.tab-action-btn')) return;
                        clearOverviewLongPress();
                        overviewLongPressTriggeredRef.current = false;
                        overviewLongPressOriginRef.current = { x: e.clientX, y: e.clientY };
                        const originActiveId = activeTabId || tab.id;
                        overviewLongPressTimerRef.current = setTimeout(() => {
                          overviewLongPressTriggeredRef.current = true;
                          overviewLongPressTimerRef.current = null;
                          haptic('medium');
                          setPeekState({ peekTabId: tab.id, returnTabId: originActiveId });
                          setShowOverview(false);
                          setActiveTab(tab.id);
                        }, LONG_PRESS_MS);
                      }}
                      onPointerMove={(e) => {
                        const o = overviewLongPressOriginRef.current;
                        if (!o) return;
                        if (Math.hypot(e.clientX - o.x, e.clientY - o.y) > 10) {
                          clearOverviewLongPress();
                        }
                      }}
                      onPointerUp={clearOverviewLongPress}
                      onPointerCancel={clearOverviewLongPress}
                      onPointerLeave={clearOverviewLongPress}
                      onContextMenu={(e) => {
                        e.preventDefault();
                      }}
                      onClick={() => {
                        if (overviewLongPressTriggeredRef.current) {
                          overviewLongPressTriggeredRef.current = false;
                          return;
                        }
                        setPeekState(null);
                        if (tab.id !== activeTabId) {
                          triggerTabSwitchFeedback(tab.id);
                        }
                        setActiveTab(tab.id);
                        if (closeOnClick) setShowOverview(false);
                      }}
                      data-dirty={dirty ? 'true' : 'false'}
                    >
                      {showTabsIconOnPopup && (
                        tab.icon
                          ? <Icon name={tab.icon as any} size={14} style={{ opacity: 0.8 }} />
                          : <FileIcon name={tab.title} isDir={false} />
                      )}

                      <span
                        className="tab-title"
                        style={{
                          fontStyle: dirty ? 'italic' : 'normal',
                          color: resolveTabLabelColor(tab.filePath, decoration?.color, errorFileKeys),
                        }}
                      >
                        {tab.title}
                      </span>

                      {tab.readOnly && (
                        <span className="tab-readonly-badge" title={t('Read-Only')}>
                          <Icon name="lock" size={11} />
                        </span>
                      )}

                      {decoration && (
                        <DecorationBadge badge={decoration.badge} color={decoration.color} tooltip={decoration.tooltip} />
                      )}

                      <TabActionBtn isDirty={dirty} onClose={e => handleClose(tab.id, e)} />
                    </div>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {shouldRenderRope && (
        <RopeTabsOverlay
          tabs={tabs.map((tab) => ({
            id: tab.id,
            title: tab.title,
            icon: tab.icon,
            filePath: tab.filePath,
            readOnly: tab.readOnly,
            dirty: isDirty(tab.id),
            decoration: tab.filePath ? decorations[tab.filePath] : null,
            titleColor: resolveTabLabelColor(
              tab.filePath,
              tab.filePath && decorations[tab.filePath] ? decorations[tab.filePath]!.color : undefined,
              errorFileKeys,
            ),
          }))}
          activeTabId={activeTabId}
          showIcons={showTabsIconOnPopup}
          barTopY={ropeLaunch.barTopY}
          barLeftX={ropeLaunch.barLeftX}
          barWidth={ropeLaunch.barWidth}
          initialPullIndex={ropeLaunch.initialPullIndex}
          initialPullOffsetY={ropeLaunch.initialPullOffsetY}
          livePullRef={activeRopePullRef}
          onSelectTab={(tabId) => {
            setPeekState(null);
            if (tabId !== activeTabId) {
              triggerTabSwitchFeedback(tabId);
            }
            setActiveTab(tabId);
          }}
          onCloseTab={handleClose}
          onDismiss={() => {
            activeRopePullRef.current = null;
            ropeTouchCleanupRef.current?.();
            ropeTouchCleanupRef.current = null;
            setShowOverview(false);
          }}
        />
      )}
    </>
  );
};
