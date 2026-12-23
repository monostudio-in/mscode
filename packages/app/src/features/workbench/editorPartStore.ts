// src/features/workbench/editorPartStore.ts
import { create } from 'zustand';
import type { Tab } from '@/store/tabStore';
import { saveWorkspaceState, loadWorkspaceState } from '@/core/services/storageService';
import { accessLRUItem, removeLRUItem } from '@/utils/lruUtils';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { recordFileOpened } from '@/core/services/fileMetadataService';
import { clearExternalConflictForTab } from '@/core/services/externalFileSyncService';
import {
  clearCleanContentFingerprint,
  migrateCleanContentFingerprint,
} from '@/core/utils/contentFingerprint';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { customPreviewerRegistry } from '@/core/extensionAPI/registry/previewerRegistry';
import { DEFAULT_TEXT_EDITOR_ID } from '@/core/extensionAPI/registry/editorRegistry';
import { useDeviceStore } from './deviceStore';
import {
  DEFAULT_GROUP_ID,
  type ClosedEditorEntry,
  type EditorGroup,
  type EditorGroupLayout,
  type EditorLayoutResult,
  type GridNode,
  type GroupBounds,
  type GroupDirection,
  type GroupId,
  type LayoutPreset,
  type NavigationHistoryEntry,
  type OpenEditorOptions,
  type PersistedWorkbenchStateV2,
  type SplitDirection,
} from './types';
import {
  countGridDimensions,
  evenGridSizes,
  findNeighborGroup,
  flipRootOrientation,
  fromVSCodeLayout,
  getLeafGroupIds,
  getRootOrientation,
  getSizeClassGridCaps,
  removeLeaf,
  resizeBranch,
  sanitizeGridNode,
  splitLeaf,
  swapLeafGroups,
  toVSCodeLayout,
} from './gridUtils';

const TAB_SCROLL_SNAPSHOT_KEY = 'ms-tab-scroll-snapshot';
const MAX_TAB_SCROLL_WORKSPACES = 12;
const MAX_CLOSED_STACK = 30;
const MAX_NAV_HISTORY = 100;

let lastGroupSwitchTs = 0;
let lastGroupSwitchTarget: GroupId | null = null;

/**
 * Synchronously blurs any focused input/textarea inside a split editor group other than `targetGroupId`
 * so unfocused panes (especially hidden Mono Editor textareas on touch devices) cannot keep focus or
 * steal `activeGroupId` back before the next file opens.
 */
export function blurUnfocusedEditorGroupDom(targetGroupId: GroupId): void {
  if (typeof document === 'undefined') return;
  const activeEl = document.activeElement;
  if (!(activeEl instanceof HTMLElement)) return;
  const slotEl = activeEl.closest<HTMLElement>('.ms-editor-host-slot[data-group-id]');
  const elGroupId = slotEl?.getAttribute('data-group-id');
  if (elGroupId && elGroupId !== targetGroupId) {
    try {
      activeEl.blur();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Returns true if an `onDidFocusEditorText` event from `groupId` should be ignored because
 * the user just explicitly switched focus to a different editor group.
 */
export function shouldIgnoreStaleGroupFocus(groupId: GroupId): boolean {
  return (
    lastGroupSwitchTarget !== null &&
    lastGroupSwitchTarget !== groupId &&
    Date.now() - lastGroupSwitchTs < 250
  );
}

interface TabScrollSnapshotEntry {
  scrollLeft: number;
  savedAt: number;
}

function tabScrollWsKey(workspacePath: string | null): string {
  return workspacePath || '__default_workspace__';
}

function readTabScrollSnapshot(workspacePath: string | null): TabScrollSnapshotEntry | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(TAB_SCROLL_SNAPSHOT_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, TabScrollSnapshotEntry>;
    const entry = map?.[tabScrollWsKey(workspacePath)];
    if (entry && typeof entry.scrollLeft === 'number' && Number.isFinite(entry.scrollLeft)) {
      return entry;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function writeTabScrollSnapshot(workspacePath: string | null, scrollLeft: number, savedAt: number): void {
  if (typeof localStorage === 'undefined') return;
  try {
    let map: Record<string, TabScrollSnapshotEntry> = {};
    try {
      const raw = localStorage.getItem(TAB_SCROLL_SNAPSHOT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          map = parsed;
        }
      }
    } catch {
      map = {};
    }
    map[tabScrollWsKey(workspacePath)] = { scrollLeft, savedAt };
    const keys = Object.keys(map);
    if (keys.length > MAX_TAB_SCROLL_WORKSPACES) {
      keys
        .sort((a, b) => (map[b]?.savedAt ?? 0) - (map[a]?.savedAt ?? 0))
        .slice(MAX_TAB_SCROLL_WORKSPACES)
        .forEach((k) => delete map[k]);
    }
    localStorage.setItem(TAB_SCROLL_SNAPSHOT_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

let tabScrollSaveTimer: ReturnType<typeof setTimeout> | null = null;
let groupSeqCounter = 1;

function nextGroupId(existing: Record<GroupId, EditorGroup>): GroupId {
  let candidate = `g${++groupSeqCounter}`;
  while (existing[candidate]) {
    candidate = `g${++groupSeqCounter}`;
  }
  return candidate;
}

function createEmptyGroup(id: GroupId): EditorGroup {
  return {
    id,
    editors: [],
    activeEditorId: null,
    previewEditorId: null,
    pinnedIds: [],
    mru: [],
    locked: false,
    maximized: false,
  };
}

export function isRegisteredPreviewerTab(
  tab: Pick<Tab, 'id' | 'type' | 'filePath' | 'customEditorId'>,
): boolean {
  if (tab.type === 'fallback_text' || tab.customEditorId === DEFAULT_TEXT_EDITOR_ID) {
    return false;
  }
  return Boolean(customPreviewerRegistry.getPreviewerForExtension(tab.filePath || tab.id));
}

function processTabDefaults(tab: Tab): Tab {
  const isPreviewer = isRegisteredPreviewerTab(tab);
  return {
    ...tab,
    showStatusBar: tab.showStatusBar ?? (!isPreviewer && (tab.type === 'page' || tab.type === 'code')),
    showBreadcrumb: tab.showBreadcrumb ?? (!isPreviewer && tab.type === 'code'),
  };
}

function migrateLegacyTabId(id: string): string {
  return id === 'mscode://user/settings.json' ? 'mscode://internal/settings.json' : id;
}

function sanitizeTab(raw: any): Tab | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || typeof raw.type !== 'string') return null;
  if (raw.type === 'extension') return null;
  const migratedId = migrateLegacyTabId(raw.id);
  const migratedFilePath =
    typeof raw.filePath === 'string' ? migrateLegacyTabId(raw.filePath) : raw.filePath;
  return processTabDefaults({
    ...(raw as Tab),
    id: migratedId,
    ...(migratedFilePath ? { filePath: migratedFilePath } : {}),
  });
}

/**
 * Computes deduplicated flat tab list for the legacy `useTabStore` facade:
 * active group tabs first, then remaining groups in grid order.
 */
export function deriveFlatTabs(
  grid: GridNode,
  groups: Record<GroupId, EditorGroup>,
  activeGroupId: GroupId,
): { tabs: Tab[]; activeTabId: string | null; recentTabIds: string[] } {
  const orderedGroupIds = getLeafGroupIds(grid);
  const visitOrder = [
    activeGroupId,
    ...orderedGroupIds.filter((id) => id !== activeGroupId),
  ];

  const seen = new Set<string>();
  const tabs: Tab[] = [];
  const recentTabIds: string[] = [];
  const seenRecent = new Set<string>();

  for (const gid of visitOrder) {
    const group = groups[gid];
    if (!group) continue;
    for (const editor of group.editors) {
      if (!seen.has(editor.id)) {
        seen.add(editor.id);
        tabs.push(editor);
      }
    }
    for (const mruId of group.mru) {
      if (!seenRecent.has(mruId) && seen.has(mruId)) {
        seenRecent.add(mruId);
        recentTabIds.push(mruId);
      }
    }
  }

  for (const t of tabs) {
    if (!seenRecent.has(t.id)) {
      seenRecent.add(t.id);
      recentTabIds.push(t.id);
    }
  }

  const activeGroup = groups[activeGroupId];
  const activeTabId = activeGroup?.activeEditorId ?? tabs[0]?.id ?? null;

  return { tabs, activeTabId, recentTabIds };
}

function countTabOccurrences(groups: Record<GroupId, EditorGroup>, tabId: string): number {
  let count = 0;
  for (const group of Object.values(groups)) {
    if (group.editors.some((e) => e.id === tabId)) count++;
  }
  return count;
}

function cleanupClosedResourceIfLast(tabId: string, filePath?: string) {
  clearExternalConflictForTab(tabId, filePath);
  clearCleanContentFingerprint(tabId);
  const vs = useEditorViewStateStore.getState().viewStates;
  if (vs[tabId] !== undefined) {
    const next = { ...vs };
    delete next[tabId];
    useEditorViewStateStore.setState({ viewStates: next });
    void useEditorViewStateStore.getState().saveToStorage();
  }
}

export interface EditorPartState {
  currentWorkspacePath: string | null;
  grid: GridNode;
  groups: Record<GroupId, EditorGroup>;
  activeGroupId: GroupId;
  mruGroupIds: GroupId[];
  closedEditorStack: ClosedEditorEntry[];
  navigationHistory: NavigationHistoryEntry[];
  navigationIndex: number;
  groupBounds: Record<GroupId, GroupBounds>;
  tabBarScrollLeft: number;
  /** In compact paged mode, selects which group is currently shown full-screen. */
  compactPagedGroupId: GroupId | null;

  // ── Core Editor Operations ──
  openEditor: (tab: Tab, options?: OpenEditorOptions) => { groupId: GroupId; tab: Tab };
  closeEditor: (tabId: string, groupId?: GroupId) => void;
  closeEditorInAllGroups: (tabId: string) => void;
  closeOtherEditors: (keepTabId: string, groupId?: GroupId) => void;
  closeEditorsToRight: (tabId: string, groupId?: GroupId) => void;
  closeEditorsToLeft: (tabId: string, groupId?: GroupId) => void;
  closeUnmodifiedEditors: (groupId?: GroupId) => void;
  closeEditorsInGroup: (groupId?: GroupId) => void;
  closeEditorsInOtherGroups: (groupId?: GroupId) => void;
  closeAllGroups: () => void;
  reopenClosedEditor: () => boolean;

  setActiveEditor: (tabId: string, groupId?: GroupId) => void;
  reorderEditorsInGroup: (groupId: GroupId, ids: string[]) => void;
  updateEditor: (tabId: string, updates: Partial<Tab>) => void;
  updateEditorPaths: (oldPath: string, newPath: string) => void;

  // ── Pin & Preview ──
  pinEditor: (tabId: string, groupId?: GroupId) => void;
  unpinEditor: (tabId: string, groupId?: GroupId) => void;
  togglePinEditor: (tabId: string, groupId?: GroupId) => void;
  keepEditor: (tabId?: string, groupId?: GroupId) => void;

  // ── Group & Split Operations ──
  splitEditor: (
    direction?: SplitDirection,
    sourceGroupId?: GroupId,
    tabId?: string,
  ) => GroupId | null;
  moveEditor: (
    tabId: string,
    fromGroupId: GroupId,
    target: GroupId | number | GroupDirection,
    index?: number,
  ) => boolean;
  copyEditor: (
    tabId: string,
    fromGroupId: GroupId,
    target: GroupId | number | GroupDirection,
  ) => boolean;
  focusGroup: (target: GroupId | number | GroupDirection) => GroupId | null;
  joinGroups: (sourceGroupId: GroupId, targetGroupId: GroupId) => boolean;
  joinAllGroups: () => void;
  closeGroup: (groupId: GroupId) => void;
  moveGroup: (groupId: GroupId, direction: 'left' | 'right' | 'above' | 'below') => boolean;
  setGroupLocked: (groupId: GroupId, locked: boolean) => void;
  toggleGroupLocked: (groupId?: GroupId) => void;
  maximizeGroup: (groupId?: GroupId) => void;
  restoreGroup: () => void;
  toggleMaximizeGroup: (groupId?: GroupId) => void;

  // ── Grid Sizing & Presets ──
  setBranchSizes: (path: number[], sizes: number[]) => void;
  evenGroupSizes: () => void;
  toggleGroupOrientation: () => void;
  getEditorLayout: () => EditorGroupLayout;
  setEditorLayout: (layout: EditorGroupLayout) => EditorLayoutResult;
  applyLayoutPreset: (preset: LayoutPreset) => EditorLayoutResult;
  setGroupBounds: (bounds: Record<GroupId, GroupBounds>) => void;
  setCompactPagedGroupId: (groupId: GroupId | null) => void;

  // ── Editor Switching & Navigation History ──
  switchEditorInGroup: (delta: 1 | -1, groupId?: GroupId) => void;
  switchEditorGlobal: (delta: 1 | -1) => void;
  openMruEditor: (delta: 1 | -1, inGroup?: boolean) => void;
  recordNavigation: (entry: Omit<NavigationHistoryEntry, 'timestamp'>) => void;
  navigateBack: () => boolean;
  navigateForward: () => boolean;

  // ── Persistence & Scroll ──
  setTabBarScrollLeft: (scrollLeft: number) => void;
  initWorkbenchState: (workspacePath: string | null) => Promise<void>;
  saveWorkbenchState: () => Promise<void>;
  clearAllEditors: () => void;

  // ── Derived Helpers ──
  getOrderedGroups: () => EditorGroup[];
  getViewColumn: (groupId: GroupId) => number;
  getGroupByViewColumn: (viewColumn: number) => EditorGroup | undefined;
}

function syncWorkbenchContextKeys(state: EditorPartState): void {
  const orderedIds = getLeafGroupIds(state.grid);
  const groupCount = orderedIds.length;
  const activeGroup = state.groups[state.activeGroupId];
  const activeEditor = activeGroup?.editors.find((e) => e.id === activeGroup.activeEditorId);
  const resolvedType =
    activeEditor?.type === 'fallback_text' ? 'code' : (activeEditor?.type ?? '');
  const viewStates = useEditorViewStateStore.getState().viewStates;

  contextKeyService.setContext('activeTabType', resolvedType);
  contextKeyService.setContext('editorGroupCount', groupCount);
  contextKeyService.setContext('multipleEditorGroups', groupCount > 1);
  contextKeyService.setContext(
    'activeEditorGroupIndex',
    Math.max(1, orderedIds.indexOf(state.activeGroupId) + 1),
  );
  contextKeyService.setContext(
    'activeEditorGroupEmpty',
    !activeGroup || activeGroup.editors.length === 0,
  );
  contextKeyService.setContext('activeEditorGroupLocked', Boolean(activeGroup?.locked));
  contextKeyService.setContext(
    'editorGroupMaximized',
    Object.values(state.groups).some((g) => g.maximized),
  );
  contextKeyService.setContext('groupEditorsCount', activeGroup?.editors.length ?? 0);
  contextKeyService.setContext(
    'editorIsPinned',
    Boolean(activeEditor && activeGroup?.pinnedIds.includes(activeEditor.id)),
  );
  contextKeyService.setContext(
    'editorIsPreview',
    Boolean(activeEditor && activeGroup?.previewEditorId === activeEditor.id),
  );
  contextKeyService.setContext(
    'editorIsDirty',
    Boolean(activeEditor && viewStates[activeEditor.id]?.isDirty),
  );
  contextKeyService.setContext('isInDiffEditor', activeEditor?.type === 'diff');
  contextKeyService.setContext(
    'textCompareEditorVisible',
    Object.values(state.groups).some((g) => {
      const act = g.editors.find((e) => e.id === g.activeEditorId);
      return act?.type === 'diff';
    }),
  );
  contextKeyService.setContext('canNavigateBack', state.navigationIndex > 0);
  contextKeyService.setContext(
    'canNavigateForward',
    state.navigationIndex >= 0 && state.navigationIndex < state.navigationHistory.length - 1,
  );
  contextKeyService.setContext(
    'splitOrientation',
    getRootOrientation(state.grid) === 'v' ? 'vertical' : 'horizontal',
  );
}

function emitTabGroupChange(detail: {
  opened?: GroupId[];
  closed?: GroupId[];
  changed?: GroupId[];
}) {
  msEvents.emit('onDidChangeTabGroups', detail);
}

function emitTabsChange(detail: {
  opened?: Array<{ groupId: GroupId; tab: Tab }>;
  closed?: Array<{ groupId: GroupId; tab: Tab }>;
  changed?: Array<{ groupId: GroupId; tab: Tab }>;
}) {
  msEvents.emit('onDidChangeTabs', detail);
}

function resolveDirectionForNewSplit(preferred?: SplitDirection): SplitDirection {
  if (preferred) return preferred;
  const settings = useSettingsStore.getState().settings;
  const configured = settings['workbench.editor.openSideBySideDirection'];
  if (configured === 'down') return 'down';
  if (configured === 'right') return 'right';
  // Auto: portrait phone -> down (stacked), landscape / tablet -> right (side-by-side)
  const dev = useDeviceStore.getState();
  return dev.sizeClass === 'compact' && dev.orientation === 'portrait' ? 'down' : 'right';
}

function isPreviewEnabled(): boolean {
  const settings = useSettingsStore.getState().settings;
  const configured = settings['workbench.editor.enablePreview'];
  if (typeof configured === 'boolean') return configured;
  // Default OFF on compact phones so tapping never replaces a tab unexpectedly
  return useDeviceStore.getState().sizeClass !== 'compact';
}

function resolveTargetGroupId(
  state: EditorPartState,
  target: GroupId | number | GroupDirection,
  fromGroupId: GroupId,
): GroupId | null {
  const ordered = getLeafGroupIds(state.grid);
  if (ordered.length === 0) return null;

  if (typeof target === 'number') {
    const idx = Math.max(0, Math.min(ordered.length - 1, target - 1));
    return ordered[idx] ?? null;
  }

  if (state.groups[target]) return target;

  const curIdx = Math.max(0, ordered.indexOf(fromGroupId));
  if (target === 'next') {
    return ordered[(curIdx + 1) % ordered.length] ?? null;
  }
  if (target === 'previous') {
    return ordered[(curIdx - 1 + ordered.length) % ordered.length] ?? null;
  }
  if (target === 'left' || target === 'right' || target === 'above' || target === 'below') {
    return (
      findNeighborGroup(state.grid, fromGroupId, target, state.groupBounds) ??
      (target === 'right' || target === 'below'
        ? ordered[(curIdx + 1) % ordered.length] ?? null
        : ordered[(curIdx - 1 + ordered.length) % ordered.length] ?? null)
    );
  }
  return null;
}

export const useEditorPartStore = create<EditorPartState>((set, get) => {
  const initialGroup = createEmptyGroup(DEFAULT_GROUP_ID);

  const initialState: EditorPartState = {
    currentWorkspacePath: null,
    grid: { kind: 'leaf', groupId: DEFAULT_GROUP_ID },
    groups: { [DEFAULT_GROUP_ID]: initialGroup },
    activeGroupId: DEFAULT_GROUP_ID,
    mruGroupIds: [DEFAULT_GROUP_ID],
    closedEditorStack: [],
    navigationHistory: [],
    navigationIndex: -1,
    groupBounds: {},
    tabBarScrollLeft: 0,
    compactPagedGroupId: DEFAULT_GROUP_ID,

    openEditor: (rawTab, options = {}) => {
      let processedTab = processTabDefaults(rawTab);
      const state = get();
      const prevFlat = deriveFlatTabs(state.grid, state.groups, state.activeGroupId);
      const wasOpenAnywhere = prevFlat.tabs.some((t) => t.id === processedTab.id);

      let targetGroupId = state.activeGroupId;
      let nextGrid = state.grid;
      const nextGroups = { ...state.groups };
      let nextMruGroups = [...state.mruGroupIds];
      const openedGroupIds: GroupId[] = [];

      // Resolve explicit group / viewColumn
      const groupSpec = options.group ?? options.viewColumn;
      if (groupSpec === 'beside') {
        const ordered = getLeafGroupIds(nextGrid);
        const curIdx = ordered.indexOf(state.activeGroupId);
        if (ordered.length > 1 && curIdx < ordered.length - 1) {
          targetGroupId = ordered[curIdx + 1]!;
        } else {
          const newId = nextGroupId(nextGroups);
          const dir = resolveDirectionForNewSplit();
          nextGrid = splitLeaf(nextGrid, state.activeGroupId, newId, dir);
          nextGroups[newId] = createEmptyGroup(newId);
          targetGroupId = newId;
          openedGroupIds.push(newId);
        }
      } else if (typeof groupSpec === 'number') {
        const ordered = getLeafGroupIds(nextGrid);
        if (groupSpec >= 1 && groupSpec <= ordered.length) {
          targetGroupId = ordered[groupSpec - 1]!;
        } else {
          const newId = nextGroupId(nextGroups);
          const dir = resolveDirectionForNewSplit();
          nextGrid = splitLeaf(nextGrid, state.activeGroupId, newId, dir);
          nextGroups[newId] = createEmptyGroup(newId);
          targetGroupId = newId;
          openedGroupIds.push(newId);
        }
      } else if (typeof groupSpec === 'string' && groupSpec !== 'active' && nextGroups[groupSpec]) {
        targetGroupId = groupSpec;
      }

      // Respect locked group: redirect to an unlocked group (or create one) unless tab is already there
      const candidateGroup = nextGroups[targetGroupId];
      if (
        candidateGroup?.locked &&
        !candidateGroup.editors.some((e) => e.id === processedTab.id) &&
        groupSpec !== targetGroupId
      ) {
        const unlocked = getLeafGroupIds(nextGrid).find((gid) => !nextGroups[gid]?.locked);
        if (unlocked) {
          targetGroupId = unlocked;
        } else {
          const newId = nextGroupId(nextGroups);
          const dir = resolveDirectionForNewSplit();
          nextGrid = splitLeaf(nextGrid, targetGroupId, newId, dir);
          nextGroups[newId] = createEmptyGroup(newId);
          targetGroupId = newId;
          openedGroupIds.push(newId);
        }
      }

      const normTabPath = (p?: string) =>
        (p || '').replace(/^file:\/\//, '').replace(/\/+/g, '/').replace(/\/$/, '');
      const sameCodeTarget = (e: Tab) => {
        if (e.id === processedTab.id) return true;
        if (
          processedTab.type === 'code' &&
          e.type === 'code' &&
          !processedTab.diffData &&
          !e.diffData &&
          processedTab.filePath &&
          e.filePath &&
          !(processedTab as any).customEditorId &&
          !(e as any).customEditorId
        ) {
          return normTabPath(e.filePath) === normTabPath(processedTab.filePath);
        }
        return false;
      };

      // Reveal if already open in another group when `workbench.editor.revealIfOpen` is enabled,
      // while always keeping the currently focused group if it already contains the tab.
      const revealIfOpen = Boolean(useSettingsStore.getState().settings['workbench.editor.revealIfOpen']);
      if (revealIfOpen && !groupSpec && !nextGroups[targetGroupId]?.editors.some(sameCodeTarget)) {
        const existingGroupId = getLeafGroupIds(nextGrid).find((gid) =>
          nextGroups[gid]?.editors.some(sameCodeTarget),
        );
        if (existingGroupId) {
          targetGroupId = existingGroupId;
        }
      }

      const group = nextGroups[targetGroupId] ?? createEmptyGroup(targetGroupId);
      const existingIdx = group.editors.findIndex(sameCodeTarget);
      const matchedTabId = existingIdx >= 0 ? group.editors[existingIdx]!.id : processedTab.id;
      const resolvedTab =
        existingIdx >= 0 && matchedTabId !== processedTab.id
          ? { ...processedTab, id: matchedTabId }
          : processedTab;
      if (existingIdx >= 0 && matchedTabId !== processedTab.id) {
        processedTab = resolvedTab;
      }

      let nextEditors = [...group.editors];
      let nextPinned = [...group.pinnedIds];
      let nextPreview = group.previewEditorId;
      let isNewInGroup = false;

      if (existingIdx >= 0) {
        nextEditors[existingIdx] = { ...nextEditors[existingIdx]!, ...resolvedTab };
        // Opening an already-open preview tab explicitly promotes it out of preview
        if (nextPreview === matchedTabId && options.preview === false) {
          nextPreview = null;
        }
      } else {
        isNewInGroup = true;
        const usePreview =
          options.preview !== undefined
            ? Boolean(options.preview)
            : false;

        // Replace existing preview tab in this group if opening as preview
        if (usePreview && isPreviewEnabled() && nextPreview && !nextPinned.includes(nextPreview)) {
          const previewIdx = nextEditors.findIndex((e) => e.id === nextPreview);
          if (previewIdx >= 0) {
            nextEditors.splice(previewIdx, 1, processedTab);
          } else {
            nextEditors.push(processedTab);
          }
          nextPreview = processedTab.id;
        } else {
          const openPos =
            options.index !== undefined
              ? Math.max(0, Math.min(nextEditors.length, options.index))
              : (() => {
                  const setting = useSettingsStore.getState().settings['workbench.editor.openPositioning'] || 'right';
                  if (setting === 'first') return nextPinned.length;
                  if (setting === 'left') {
                    const actIdx = nextEditors.findIndex((e) => e.id === group.activeEditorId);
                    return actIdx >= 0 ? Math.max(nextPinned.length, actIdx) : nextEditors.length;
                  }
                  if (setting === 'right') {
                    const actIdx = nextEditors.findIndex((e) => e.id === group.activeEditorId);
                    return actIdx >= 0 ? actIdx + 1 : nextEditors.length;
                  }
                  return nextEditors.length;
                })();
          nextEditors.splice(openPos, 0, processedTab);
          if (usePreview && isPreviewEnabled()) {
            nextPreview = processedTab.id;
          }
        }
      }

      if (options.pinned && !nextPinned.includes(processedTab.id)) {
        nextPinned.push(processedTab.id);
        if (nextPreview === processedTab.id) nextPreview = null;
        // Keep pinned tabs grouped at the front
        const pinnedSet = new Set(nextPinned);
        nextEditors = [
          ...nextEditors.filter((e) => pinnedSet.has(e.id)),
          ...nextEditors.filter((e) => !pinnedSet.has(e.id)),
        ];
      }

      const nextActiveEditorId = options.preserveFocus
        ? (group.activeEditorId ?? processedTab.id)
        : processedTab.id;
      const nextMru = options.preserveFocus
        ? (group.mru.includes(processedTab.id) ? group.mru : [...group.mru, processedTab.id])
        : accessLRUItem(group.mru, processedTab.id);

      nextGroups[targetGroupId] = {
        ...group,
        editors: nextEditors,
        activeEditorId: nextActiveEditorId,
        previewEditorId: nextPreview,
        pinnedIds: nextPinned,
        mru: nextMru,
      };

      const nextActiveGroupId = options.preserveFocus ? state.activeGroupId : targetGroupId;
      nextMruGroups = options.preserveFocus
        ? (nextMruGroups.includes(targetGroupId) ? nextMruGroups : [...nextMruGroups, targetGroupId])
        : accessLRUItem(nextMruGroups, targetGroupId);

      // Record navigation history when switching active editor
      let nextHistory = state.navigationHistory;
      let nextNavIndex = state.navigationIndex;
      if (!options.preserveFocus) {
        const lastNav = nextHistory[nextNavIndex];
        if (!lastNav || lastNav.tabId !== processedTab.id || lastNav.groupId !== targetGroupId) {
          nextHistory = [
            ...nextHistory.slice(0, nextNavIndex + 1),
            {
              groupId: targetGroupId,
              tabId: processedTab.id,
              filePath: processedTab.filePath,
              timestamp: Date.now(),
            },
          ].slice(-MAX_NAV_HISTORY);
          nextNavIndex = nextHistory.length - 1;
        }
      }

      set({
        grid: nextGrid,
        groups: nextGroups,
        activeGroupId: nextActiveGroupId,
        mruGroupIds: nextMruGroups,
        compactPagedGroupId: options.preserveFocus ? state.compactPagedGroupId : targetGroupId,
        navigationHistory: nextHistory,
        navigationIndex: nextNavIndex,
      });

      const updatedState = get();
      syncWorkbenchContextKeys(updatedState);

      if (openedGroupIds.length > 0) {
        emitTabGroupChange({ opened: openedGroupIds });
        msEvents.emit('onDidChangeEditorLayout', toVSCodeLayout(nextGrid));
      } else {
        emitTabGroupChange({ changed: [targetGroupId] });
      }

      if (isNewInGroup) {
        emitTabsChange({ opened: [{ groupId: targetGroupId, tab: processedTab }] });
      } else {
        emitTabsChange({ changed: [{ groupId: targetGroupId, tab: processedTab }] });
      }

      // Preserve exact legacy event semantics
      if (!wasOpenAnywhere || !options.preserveFocus) {
        msEvents.emit('onDidOpenTab', processedTab);
      }
      if (!options.preserveFocus) {
        msEvents.emit('onDidChangeActiveTab', processedTab);
        if (processedTab.filePath) {
          recordFileOpened(processedTab.filePath, updatedState.currentWorkspacePath);
        }
      }
      msEvents.emit('onDidChangeVisibleTextEditors');
      void get().saveWorkbenchState();

      return { groupId: targetGroupId, tab: processedTab };
    },

    closeEditor: (tabId, groupId) => {
      const state = get();
      const targetGid = groupId ?? state.activeGroupId;
      const group = state.groups[targetGid];
      if (!group) return;

      const idx = group.editors.findIndex((e) => e.id === tabId);
      if (idx < 0) return;

      const closingTab = group.editors[idx]!;
      const wasPinned = group.pinnedIds.includes(tabId);
      const wasActiveInActiveGroup =
        targetGid === state.activeGroupId && group.activeEditorId === tabId;

      const nextEditors = group.editors.filter((e) => e.id !== tabId);
      const nextPinned = group.pinnedIds.filter((id) => id !== tabId);
      const nextMru = removeLRUItem(group.mru, tabId);
      const nextPreview = group.previewEditorId === tabId ? null : group.previewEditorId;

      let nextActiveEditorId = group.activeEditorId;
      if (group.activeEditorId === tabId) {
        const focusRecent =
          useSettingsStore.getState().settings['workbench.editor.focusRecentEditorAfterClose'] ?? true;
        if (focusRecent && nextMru.length > 0) {
          nextActiveEditorId = nextMru[0]!;
        } else {
          nextActiveEditorId = nextEditors[Math.min(idx, nextEditors.length - 1)]?.id ?? null;
        }
      }

      let nextGrid = state.grid;
      const nextGroups = { ...state.groups };
      let nextActiveGroupId = state.activeGroupId;
      let nextMruGroups = [...state.mruGroupIds];
      const closedGroups: GroupId[] = [];

      const totalGroups = getLeafGroupIds(nextGrid).length;
      if (nextEditors.length === 0 && totalGroups > 1) {
        // Collapse empty secondary group automatically
        const pruned = removeLeaf(nextGrid, targetGid);
        if (pruned) {
          nextGrid = pruned;
          delete nextGroups[targetGid];
          closedGroups.push(targetGid);
          nextMruGroups = removeLRUItem(nextMruGroups, targetGid);
          if (nextActiveGroupId === targetGid) {
            nextActiveGroupId = nextMruGroups[0] ?? getLeafGroupIds(nextGrid)[0] ?? DEFAULT_GROUP_ID;
          }
        }
      } else {
        nextGroups[targetGid] = {
          ...group,
          editors: nextEditors,
          activeEditorId: nextActiveEditorId,
          previewEditorId: nextPreview,
          pinnedIds: nextPinned,
          mru: nextMru,
        };
      }

      const nextClosedStack: ClosedEditorEntry[] =
        closingTab.type !== 'extension'
          ? [
              {
                tab: closingTab,
                groupId: targetGid,
                index: idx,
                pinned: wasPinned,
                closedAt: Date.now(),
              },
              ...state.closedEditorStack,
            ].slice(0, MAX_CLOSED_STACK)
          : state.closedEditorStack;

      set({
        grid: nextGrid,
        groups: nextGroups,
        activeGroupId: nextActiveGroupId,
        mruGroupIds: nextMruGroups,
        closedEditorStack: nextClosedStack,
        compactPagedGroupId: nextGroups[state.compactPagedGroupId || '']
          ? state.compactPagedGroupId
          : nextActiveGroupId,
      });

      const updated = get();
      syncWorkbenchContextKeys(updated);

      if (closedGroups.length > 0) {
        emitTabGroupChange({ closed: closedGroups });
        msEvents.emit('onDidChangeEditorLayout', toVSCodeLayout(nextGrid));
      } else {
        emitTabGroupChange({ changed: [targetGid] });
      }
      emitTabsChange({ closed: [{ groupId: targetGid, tab: closingTab }] });

      const remainingOccurrences = countTabOccurrences(nextGroups, tabId);
      if (remainingOccurrences === 0) {
        msEvents.emit('onDidCloseTab', tabId);
        cleanupClosedResourceIfLast(tabId, closingTab.filePath);
      }

      if (wasActiveInActiveGroup) {
        const nextActiveGroup = updated.groups[updated.activeGroupId];
        const nextActiveTab = nextActiveGroup?.editors.find(
          (e) => e.id === nextActiveGroup.activeEditorId,
        );
        msEvents.emit('onDidChangeActiveTab', nextActiveTab);
      }
      msEvents.emit('onDidChangeVisibleTextEditors');
      void get().saveWorkbenchState();
    },

    closeEditorInAllGroups: (tabId) => {
      const state = get();
      const groupIds = getLeafGroupIds(state.grid).filter((gid) =>
        state.groups[gid]?.editors.some((e) => e.id === tabId),
      );
      for (const gid of groupIds) {
        get().closeEditor(tabId, gid);
      }
    },

    closeOtherEditors: (keepTabId, groupId) => {
      const state = get();
      const targetGid = groupId ?? state.activeGroupId;
      const group = state.groups[targetGid];
      if (!group) return;
      const toClose = group.editors
        .filter((e) => e.id !== keepTabId && !group.pinnedIds.includes(e.id))
        .map((e) => e.id);
      for (const id of toClose) {
        get().closeEditor(id, targetGid);
      }
    },

    closeEditorsToRight: (tabId, groupId) => {
      const state = get();
      const targetGid = groupId ?? state.activeGroupId;
      const group = state.groups[targetGid];
      if (!group) return;
      const idx = group.editors.findIndex((e) => e.id === tabId);
      if (idx < 0) return;
      const toClose = group.editors
        .slice(idx + 1)
        .filter((e) => !group.pinnedIds.includes(e.id))
        .map((e) => e.id);
      for (const id of toClose) {
        get().closeEditor(id, targetGid);
      }
    },

    closeEditorsToLeft: (tabId, groupId) => {
      const state = get();
      const targetGid = groupId ?? state.activeGroupId;
      const group = state.groups[targetGid];
      if (!group) return;
      const idx = group.editors.findIndex((e) => e.id === tabId);
      if (idx <= 0) return;
      const toClose = group.editors
        .slice(0, idx)
        .filter((e) => !group.pinnedIds.includes(e.id))
        .map((e) => e.id);
      for (const id of toClose) {
        get().closeEditor(id, targetGid);
      }
    },

    closeUnmodifiedEditors: (groupId) => {
      const state = get();
      const targetGid = groupId ?? state.activeGroupId;
      const group = state.groups[targetGid];
      if (!group) return;
      const viewStates = useEditorViewStateStore.getState().viewStates;
      const toClose = group.editors
        .filter((e) => !group.pinnedIds.includes(e.id) && !viewStates[e.id]?.isDirty)
        .map((e) => e.id);
      for (const id of toClose) {
        get().closeEditor(id, targetGid);
      }
    },

    closeEditorsInGroup: (groupId) => {
      const state = get();
      const targetGid = groupId ?? state.activeGroupId;
      const group = state.groups[targetGid];
      if (!group) return;
      const ids = group.editors.map((e) => e.id);
      for (const id of ids) {
        get().closeEditor(id, targetGid);
      }
    },

    closeEditorsInOtherGroups: (groupId) => {
      const state = get();
      const keepGid = groupId ?? state.activeGroupId;
      const others = getLeafGroupIds(state.grid).filter((gid) => gid !== keepGid);
      for (const gid of others) {
        get().closeEditorsInGroup(gid);
      }
    },

    closeAllGroups: () => {
      get().clearAllEditors();
    },

    reopenClosedEditor: () => {
      const state = get();
      if (state.closedEditorStack.length === 0) return false;
      const [entry, ...rest] = state.closedEditorStack;
      set({ closedEditorStack: rest });
      const targetGroup = state.groups[entry!.groupId] ? entry!.groupId : state.activeGroupId;
      get().openEditor(entry!.tab, {
        group: targetGroup,
        index: entry!.index,
        pinned: entry!.pinned,
        preview: false,
      });
      return true;
    },

    setActiveEditor: (tabId, groupId) => {
      const state = get();
      let targetGid = groupId;
      if (!targetGid) {
        // Prefer active group if it has the tab; otherwise find the first group that has it
        if (state.groups[state.activeGroupId]?.editors.some((e) => e.id === tabId)) {
          targetGid = state.activeGroupId;
        } else {
          targetGid = getLeafGroupIds(state.grid).find((gid) =>
            state.groups[gid]?.editors.some((e) => e.id === tabId),
          );
        }
      }
      if (!targetGid || !state.groups[targetGid]) return;
      const group = state.groups[targetGid]!;
      const tab = group.editors.find((e) => e.id === tabId);
      if (!tab) return;

      const nextGroups = {
        ...state.groups,
        [targetGid]: {
          ...group,
          activeEditorId: tabId,
          mru: accessLRUItem(group.mru, tabId),
        },
      };

      const nextMruGroups = accessLRUItem(state.mruGroupIds, targetGid);
      const lastNav = state.navigationHistory[state.navigationIndex];
      let nextHistory = state.navigationHistory;
      let nextNavIndex = state.navigationIndex;
      if (!lastNav || lastNav.tabId !== tabId || lastNav.groupId !== targetGid) {
        nextHistory = [
          ...nextHistory.slice(0, nextNavIndex + 1),
          {
            groupId: targetGid,
            tabId,
            filePath: tab.filePath,
            timestamp: Date.now(),
          },
        ].slice(-MAX_NAV_HISTORY);
        nextNavIndex = nextHistory.length - 1;
      }

      if (targetGid !== state.activeGroupId) {
        lastGroupSwitchTarget = targetGid;
        lastGroupSwitchTs = Date.now();
      }
      blurUnfocusedEditorGroupDom(targetGid);

      set({
        groups: nextGroups,
        activeGroupId: targetGid,
        mruGroupIds: nextMruGroups,
        compactPagedGroupId: targetGid,
        navigationHistory: nextHistory,
        navigationIndex: nextNavIndex,
      });

      const updated = get();
      syncWorkbenchContextKeys(updated);
      if (tab.filePath) {
        recordFileOpened(tab.filePath, updated.currentWorkspacePath);
      }
      emitTabGroupChange({ changed: [targetGid] });
      emitTabsChange({ changed: [{ groupId: targetGid, tab }] });
      msEvents.emit('onDidChangeActiveTab', tab);
      msEvents.emit('onDidChangeVisibleTextEditors');
      void get().saveWorkbenchState();
    },

    reorderEditorsInGroup: (groupId, ids) => {
      const state = get();
      const group = state.groups[groupId];
      if (!group) return;

      const byId = new Map(group.editors.map((e) => [e.id, e]));
      const reordered = ids
        .map((id) => byId.get(id))
        .filter((e): e is Tab => e !== undefined);
      // Append any editors not listed in `ids` so nothing is ever lost
      for (const ed of group.editors) {
        if (!ids.includes(ed.id)) reordered.push(ed);
      }

      // Preserve pinned-first invariant
      const pinnedSet = new Set(group.pinnedIds);
      const finalOrder = [
        ...reordered.filter((e) => pinnedSet.has(e.id)),
        ...reordered.filter((e) => !pinnedSet.has(e.id)),
      ];

      const changed = finalOrder.some((e, i) => group.editors[i]?.id !== e.id);
      if (!changed) return;

      set({
        groups: {
          ...state.groups,
          [groupId]: { ...group, editors: finalOrder },
        },
      });
      emitTabGroupChange({ changed: [groupId] });
      void get().saveWorkbenchState();
    },

    updateEditor: (tabId, updates) => {
      const state = get();
      let anyChanged = false;
      const nextGroups: Record<GroupId, EditorGroup> = {};
      const changedTabs: Array<{ groupId: GroupId; tab: Tab }> = [];

      for (const [gid, group] of Object.entries(state.groups)) {
        let groupChanged = false;
        const nextEditors = group.editors.map((ed) => {
          if (ed.id !== tabId) return ed;
          groupChanged = true;
          anyChanged = true;
          const next = { ...ed, ...updates };
          changedTabs.push({ groupId: gid, tab: next });
          return next;
        });
        nextGroups[gid] = groupChanged ? { ...group, editors: nextEditors } : group;
      }

      if (!anyChanged) return;
      set({ groups: nextGroups });
      syncWorkbenchContextKeys(get());
      emitTabsChange({ changed: changedTabs });
    },

    updateEditorPaths: (oldPath, newPath) => {
      const state = get();
      let changed = false;
      const nextGroups: Record<GroupId, EditorGroup> = {};

      const rewriteId = (id: string): string => {
        if (id === oldPath) return newPath;
        if (id.startsWith(oldPath + '/')) return newPath + id.substring(oldPath.length);
        return id;
      };

      for (const [gid, group] of Object.entries(state.groups)) {
        const nextEditors = group.editors.map((t) => {
          if (t.id === oldPath || t.id.startsWith(oldPath + '/')) {
            changed = true;
            const updatedId = rewriteId(t.id);
            const updatedTitle = updatedId.split('/').pop() || t.title;
            migrateCleanContentFingerprint(t.id, updatedId);
            return { ...t, id: updatedId, filePath: updatedId, title: updatedTitle };
          }
          if (t.filePath === oldPath || t.filePath?.startsWith(oldPath + '/')) {
            changed = true;
            const updatedFilePath = rewriteId(t.filePath);
            const updatedTitle = updatedFilePath.split('/').pop() || t.title;
            return { ...t, filePath: updatedFilePath, title: updatedTitle };
          }
          return t;
        });

        nextGroups[gid] = {
          ...group,
          editors: nextEditors,
          activeEditorId: group.activeEditorId ? rewriteId(group.activeEditorId) : null,
          previewEditorId: group.previewEditorId ? rewriteId(group.previewEditorId) : null,
          pinnedIds: group.pinnedIds.map(rewriteId),
          mru: group.mru.map(rewriteId),
        };
      }

      if (!changed) return;
      set({ groups: nextGroups });
      syncWorkbenchContextKeys(get());
      void get().saveWorkbenchState();
    },

    pinEditor: (tabId, groupId) => {
      const state = get();
      const targetGid = groupId ?? state.activeGroupId;
      const group = state.groups[targetGid];
      if (!group) return;
      const tab = group.editors.find((e) => e.id === tabId);
      if (!tab || group.pinnedIds.includes(tabId)) return;

      const nextPinned = [...group.pinnedIds, tabId];
      const pinnedSet = new Set(nextPinned);
      const nextEditors = [
        ...group.editors.filter((e) => pinnedSet.has(e.id)),
        ...group.editors.filter((e) => !pinnedSet.has(e.id)),
      ];
      const nextPreview = group.previewEditorId === tabId ? null : group.previewEditorId;

      set({
        groups: {
          ...state.groups,
          [targetGid]: {
            ...group,
            editors: nextEditors,
            pinnedIds: nextPinned,
            previewEditorId: nextPreview,
          },
        },
      });
      syncWorkbenchContextKeys(get());
      emitTabsChange({ changed: [{ groupId: targetGid, tab }] });
      void get().saveWorkbenchState();
    },

    unpinEditor: (tabId, groupId) => {
      const state = get();
      const targetGid = groupId ?? state.activeGroupId;
      const group = state.groups[targetGid];
      if (!group || !group.pinnedIds.includes(tabId)) return;
      const tab = group.editors.find((e) => e.id === tabId);
      if (!tab) return;

      const nextPinned = group.pinnedIds.filter((id) => id !== tabId);
      const pinnedSet = new Set(nextPinned);
      const nextEditors = [
        ...group.editors.filter((e) => pinnedSet.has(e.id)),
        ...group.editors.filter((e) => !pinnedSet.has(e.id)),
      ];

      set({
        groups: {
          ...state.groups,
          [targetGid]: {
            ...group,
            editors: nextEditors,
            pinnedIds: nextPinned,
          },
        },
      });
      syncWorkbenchContextKeys(get());
      emitTabsChange({ changed: [{ groupId: targetGid, tab }] });
      void get().saveWorkbenchState();
    },

    togglePinEditor: (tabId, groupId) => {
      const state = get();
      const targetGid = groupId ?? state.activeGroupId;
      const group = state.groups[targetGid];
      if (!group) return;
      if (group.pinnedIds.includes(tabId)) {
        get().unpinEditor(tabId, targetGid);
      } else {
        get().pinEditor(tabId, targetGid);
      }
    },

    keepEditor: (tabId, groupId) => {
      const state = get();
      const targetGid = groupId ?? state.activeGroupId;
      const group = state.groups[targetGid];
      if (!group) return;
      const targetTabId = tabId ?? group.activeEditorId;
      if (!targetTabId || group.previewEditorId !== targetTabId) return;
      const tab = group.editors.find((e) => e.id === targetTabId);
      if (!tab) return;

      set({
        groups: {
          ...state.groups,
          [targetGid]: { ...group, previewEditorId: null },
        },
      });
      syncWorkbenchContextKeys(get());
      emitTabsChange({ changed: [{ groupId: targetGid, tab }] });
      void get().saveWorkbenchState();
    },

    splitEditor: (direction, sourceGroupId, tabId) => {
      const state = get();
      const fromGid = sourceGroupId ?? state.activeGroupId;
      const fromGroup = state.groups[fromGid];
      if (!fromGroup) return null;

      const targetTabId = tabId ?? fromGroup.activeEditorId;
      const sourceTab = fromGroup.editors.find((e) => e.id === targetTabId);
      if (!sourceTab) return null;

      // Enforce maxGroups cap by sizeClass (user can override via workbench.editor.mobile.maxGroups)
      const sizeClass = useDeviceStore.getState().sizeClass;
      const caps = getSizeClassGridCaps(sizeClass);
      const customMax = Number(useSettingsStore.getState().settings['workbench.editor.mobile.maxGroups'] || 0);
      const maxGroups = customMax > 0 ? Math.min(8, customMax) : caps.maxGroups;
      const currentLeafs = getLeafGroupIds(state.grid);

      const resolvedDir = resolveDirectionForNewSplit(direction);
      const newGid = nextGroupId(state.groups);

      // Even if maxGroups is reached on compact phone, allow creating up to 8 groups in model
      // (compact presentation automatically stacks/pages extra groups cleanly without destroying them)
      const hardCap = Math.max(maxGroups, 8);
      if (currentLeafs.length >= hardCap) {
        return null;
      }

      const nextGrid = splitLeaf(state.grid, fromGid, newGid, resolvedDir);
      // Clear any maximize flag so the newly split pane is immediately visible
      const nextGroups: Record<GroupId, EditorGroup> = {};
      for (const [gid, g] of Object.entries(state.groups)) {
        nextGroups[gid] = g.maximized ? { ...g, maximized: false } : g;
      }

      const clonedTab: Tab = { ...sourceTab };
      nextGroups[newGid] = {
        id: newGid,
        editors: [clonedTab],
        activeEditorId: clonedTab.id,
        previewEditorId: null,
        pinnedIds: [],
        mru: [clonedTab.id],
        locked: false,
        maximized: false,
      };

      set({
        grid: nextGrid,
        groups: nextGroups,
        activeGroupId: newGid,
        mruGroupIds: accessLRUItem(state.mruGroupIds, newGid),
        compactPagedGroupId: newGid,
      });

      const updated = get();
      syncWorkbenchContextKeys(updated);
      emitTabGroupChange({ opened: [newGid] });
      emitTabsChange({ opened: [{ groupId: newGid, tab: clonedTab }] });
      msEvents.emit('onDidChangeEditorLayout', toVSCodeLayout(nextGrid));
      msEvents.emit('onDidChangeActiveTab', clonedTab);
      msEvents.emit('onDidChangeVisibleTextEditors');
      void get().saveWorkbenchState();
      return newGid;
    },

    moveEditor: (tabId, fromGroupId, target, index) => {
      const state = get();
      const fromGroup = state.groups[fromGroupId];
      if (!fromGroup) return false;
      const tab = fromGroup.editors.find((e) => e.id === tabId);
      if (!tab) return false;

      let toGroupId = resolveTargetGroupId(state, target, fromGroupId);
      if (!toGroupId) return false;

      // If only 1 group exists and user moves to a direction, split in that direction
      if (toGroupId === fromGroupId && typeof target === 'string' && ['left', 'right', 'above', 'below', 'next', 'previous'].includes(target)) {
        const splitDir: SplitDirection =
          target === 'left'
            ? 'left'
            : target === 'above'
              ? 'up'
              : target === 'below'
                ? 'down'
                : 'right';
        const created = get().splitEditor(splitDir, fromGroupId, tabId);
        if (!created) return false;
        // Remove from original group if it still has other editors
        if ((get().groups[fromGroupId]?.editors.length ?? 0) > 1) {
          get().closeEditor(tabId, fromGroupId);
        }
        return true;
      }

      if (toGroupId === fromGroupId) {
        if (typeof index === 'number') {
          const ids = fromGroup.editors.map((e) => e.id).filter((id) => id !== tabId);
          ids.splice(Math.max(0, Math.min(ids.length, index)), 0, tabId);
          get().reorderEditorsInGroup(fromGroupId, ids);
          return true;
        }
        return false;
      }

      const wasPinned = fromGroup.pinnedIds.includes(tabId);
      get().openEditor(tab, { group: toGroupId, index, pinned: wasPinned, preview: false });
      get().closeEditor(tabId, fromGroupId);
      return true;
    },

    copyEditor: (tabId, fromGroupId, target) => {
      const state = get();
      const fromGroup = state.groups[fromGroupId];
      if (!fromGroup) return false;
      const tab = fromGroup.editors.find((e) => e.id === tabId);
      if (!tab) return false;

      const toGroupId = resolveTargetGroupId(state, target, fromGroupId);
      if (!toGroupId || toGroupId === fromGroupId) {
        const splitDir: SplitDirection =
          target === 'left'
            ? 'left'
            : target === 'above'
              ? 'up'
              : target === 'below'
                ? 'down'
                : 'right';
        return Boolean(get().splitEditor(splitDir, fromGroupId, tabId));
      }

      get().openEditor({ ...tab }, { group: toGroupId, preview: false });
      return true;
    },

    focusGroup: (target) => {
      const state = get();
      const nextGid = resolveTargetGroupId(state, target, state.activeGroupId);
      if (!nextGid || !state.groups[nextGid]) return null;
      blurUnfocusedEditorGroupDom(nextGid);
      if (nextGid === state.activeGroupId) return nextGid;

      lastGroupSwitchTarget = nextGid;
      lastGroupSwitchTs = Date.now();

      const group = state.groups[nextGid]!;
      const activeTab = group.editors.find((e) => e.id === group.activeEditorId);

      set({
        activeGroupId: nextGid,
        mruGroupIds: accessLRUItem(state.mruGroupIds, nextGid),
        compactPagedGroupId: nextGid,
      });

      syncWorkbenchContextKeys(get());
      emitTabGroupChange({ changed: [state.activeGroupId, nextGid] });
      msEvents.emit('onDidChangeActiveTab', activeTab);
      msEvents.emit('onDidChangeVisibleTextEditors');
      void get().saveWorkbenchState();
      return nextGid;
    },

    joinGroups: (sourceGroupId, targetGroupId) => {
      const state = get();
      if (sourceGroupId === targetGroupId) return false;
      const source = state.groups[sourceGroupId];
      const target = state.groups[targetGroupId];
      if (!source || !target) return false;

      const mergedEditors = [...target.editors];
      const existingIds = new Set(mergedEditors.map((e) => e.id));
      const mergedPinned = [...target.pinnedIds];
      const mergedMru = [...target.mru];

      for (const ed of source.editors) {
        if (!existingIds.has(ed.id)) {
          mergedEditors.push(ed);
          existingIds.add(ed.id);
        }
        if (source.pinnedIds.includes(ed.id) && !mergedPinned.includes(ed.id)) {
          mergedPinned.push(ed.id);
        }
        if (!mergedMru.includes(ed.id)) {
          mergedMru.push(ed.id);
        }
      }

      const pinnedSet = new Set(mergedPinned);
      const orderedEditors = [
        ...mergedEditors.filter((e) => pinnedSet.has(e.id)),
        ...mergedEditors.filter((e) => !pinnedSet.has(e.id)),
      ];

      const nextGrid = removeLeaf(state.grid, sourceGroupId);
      if (!nextGrid) return false;

      const nextGroups = { ...state.groups };
      delete nextGroups[sourceGroupId];
      nextGroups[targetGroupId] = {
        ...target,
        editors: orderedEditors,
        activeEditorId: target.activeEditorId ?? source.activeEditorId ?? orderedEditors[0]?.id ?? null,
        pinnedIds: mergedPinned,
        mru: mergedMru,
      };

      const nextActiveGroupId =
        state.activeGroupId === sourceGroupId ? targetGroupId : state.activeGroupId;

      set({
        grid: nextGrid,
        groups: nextGroups,
        activeGroupId: nextActiveGroupId,
        mruGroupIds: accessLRUItem(removeLRUItem(state.mruGroupIds, sourceGroupId), nextActiveGroupId),
        compactPagedGroupId: nextActiveGroupId,
      });

      const updated = get();
      syncWorkbenchContextKeys(updated);
      emitTabGroupChange({ closed: [sourceGroupId], changed: [targetGroupId] });
      msEvents.emit('onDidChangeEditorLayout', toVSCodeLayout(nextGrid));
      msEvents.emit('onDidChangeVisibleTextEditors');
      void get().saveWorkbenchState();
      return true;
    },

    joinAllGroups: () => {
      const state = get();
      const ordered = getLeafGroupIds(state.grid);
      if (ordered.length <= 1) return;
      const primary = ordered[0]!;
      for (const gid of ordered.slice(1)) {
        get().joinGroups(gid, primary);
      }
    },

    closeGroup: (groupId) => {
      const state = get();
      const group = state.groups[groupId];
      if (!group) return;

      const ordered = getLeafGroupIds(state.grid);
      if (ordered.length <= 1) {
        get().closeEditorsInGroup(groupId);
        return;
      }

      // Close all editors in this group (automatically collapses the group once empty)
      const ids = group.editors.map((e) => e.id);
      if (ids.length === 0) {
        const nextGrid = removeLeaf(state.grid, groupId);
        if (!nextGrid) return;
        const nextGroups = { ...state.groups };
        delete nextGroups[groupId];
        const nextMru = removeLRUItem(state.mruGroupIds, groupId);
        const nextActive =
          state.activeGroupId === groupId
            ? (nextMru[0] ?? getLeafGroupIds(nextGrid)[0] ?? DEFAULT_GROUP_ID)
            : state.activeGroupId;
        set({
          grid: nextGrid,
          groups: nextGroups,
          activeGroupId: nextActive,
          mruGroupIds: nextMru,
          compactPagedGroupId: nextActive,
        });
        syncWorkbenchContextKeys(get());
        emitTabGroupChange({ closed: [groupId] });
        msEvents.emit('onDidChangeEditorLayout', toVSCodeLayout(nextGrid));
        msEvents.emit('onDidChangeVisibleTextEditors');
        void get().saveWorkbenchState();
        return;
      }

      for (const id of ids) {
        get().closeEditor(id, groupId);
      }
    },

    moveGroup: (groupId, direction) => {
      const state = get();
      const neighbor = findNeighborGroup(state.grid, groupId, direction, state.groupBounds);
      if (!neighbor || neighbor === groupId) return false;

      const nextGrid = swapLeafGroups(state.grid, groupId, neighbor);
      set({ grid: nextGrid });
      syncWorkbenchContextKeys(get());
      emitTabGroupChange({ changed: [groupId, neighbor] });
      msEvents.emit('onDidChangeEditorLayout', toVSCodeLayout(nextGrid));
      void get().saveWorkbenchState();
      return true;
    },

    setGroupLocked: (groupId, locked) => {
      const state = get();
      const group = state.groups[groupId];
      if (!group || group.locked === locked) return;
      set({
        groups: {
          ...state.groups,
          [groupId]: { ...group, locked },
        },
      });
      syncWorkbenchContextKeys(get());
      emitTabGroupChange({ changed: [groupId] });
      void get().saveWorkbenchState();
    },

    toggleGroupLocked: (groupId) => {
      const state = get();
      const targetGid = groupId ?? state.activeGroupId;
      const group = state.groups[targetGid];
      if (!group) return;
      get().setGroupLocked(targetGid, !group.locked);
    },

    maximizeGroup: (groupId) => {
      const state = get();
      const targetGid = groupId ?? state.activeGroupId;
      if (!state.groups[targetGid]) return;
      const nextGroups: Record<GroupId, EditorGroup> = {};
      for (const [gid, g] of Object.entries(state.groups)) {
        nextGroups[gid] = { ...g, maximized: gid === targetGid };
      }
      set({
        groups: nextGroups,
        activeGroupId: targetGid,
        compactPagedGroupId: targetGid,
      });
      syncWorkbenchContextKeys(get());
      emitTabGroupChange({ changed: Object.keys(nextGroups) });
      msEvents.emit('onDidChangeEditorLayout', toVSCodeLayout(state.grid));
    },

    restoreGroup: () => {
      const state = get();
      const anyMax = Object.values(state.groups).some((g) => g.maximized);
      if (!anyMax) return;
      const nextGroups: Record<GroupId, EditorGroup> = {};
      for (const [gid, g] of Object.entries(state.groups)) {
        nextGroups[gid] = g.maximized ? { ...g, maximized: false } : g;
      }
      set({ groups: nextGroups });
      syncWorkbenchContextKeys(get());
      emitTabGroupChange({ changed: Object.keys(nextGroups) });
      msEvents.emit('onDidChangeEditorLayout', toVSCodeLayout(state.grid));
    },

    toggleMaximizeGroup: (groupId) => {
      const state = get();
      const targetGid = groupId ?? state.activeGroupId;
      const group = state.groups[targetGid];
      if (!group) return;
      if (group.maximized) {
        get().restoreGroup();
      } else {
        get().maximizeGroup(targetGid);
      }
    },

    setBranchSizes: (path, sizes) => {
      const state = get();
      const nextGrid = resizeBranch(state.grid, path, sizes);
      set({ grid: nextGrid });
      msEvents.emit('onDidChangeEditorLayout', toVSCodeLayout(nextGrid));
      void get().saveWorkbenchState();
    },

    evenGroupSizes: () => {
      const state = get();
      const nextGrid = evenGridSizes(state.grid);
      set({ grid: nextGrid });
      msEvents.emit('onDidChangeEditorLayout', toVSCodeLayout(nextGrid));
      void get().saveWorkbenchState();
    },

    toggleGroupOrientation: () => {
      const state = get();
      if (state.grid.kind !== 'branch') return;
      const nextGrid = flipRootOrientation(state.grid);
      set({ grid: nextGrid });
      syncWorkbenchContextKeys(get());
      msEvents.emit('onDidChangeEditorLayout', toVSCodeLayout(nextGrid));
      void get().saveWorkbenchState();
    },

    getEditorLayout: () => {
      return toVSCodeLayout(get().grid);
    },

    setEditorLayout: (layout) => {
      const state = get();
      const sizeClass = useDeviceStore.getState().sizeClass;
      const caps = getSizeClassGridCaps(sizeClass);

      const allowExt =
        useSettingsStore.getState().settings['workbench.editor.mobile.allowExtensionLayout'] ?? true;
      if (!allowExt) {
        return {
          applied: false,
          clamped: true,
          maxColumns: caps.maxColumns,
          maxRows: caps.maxRows,
          layout: toVSCodeLayout(state.grid),
        };
      }

      const existingOrdered = getLeafGroupIds(state.grid);
      const nextGroups: Record<GroupId, EditorGroup> = {};
      const allocated = new Set<GroupId>(existingOrdered);

      const allocId = (): GroupId => {
        let candidate = `g${++groupSeqCounter}`;
        while (allocated.has(candidate) || state.groups[candidate]) {
          candidate = `g${++groupSeqCounter}`;
        }
        allocated.add(candidate);
        return candidate;
      };

      const { grid: nextGrid, groupIds, clamped: countClamped } = fromVSCodeLayout(
        layout,
        existingOrdered,
        allocId,
        8,
      );

      for (const gid of groupIds) {
        nextGroups[gid] = state.groups[gid]
          ? { ...state.groups[gid]!, maximized: false }
          : createEmptyGroup(gid);
      }

      // Never drop open editors from groups removed by a smaller layout: fold them into groupIds[0]
      const keptSet = new Set(groupIds);
      const primaryId = groupIds[0] ?? DEFAULT_GROUP_ID;
      for (const [oldGid, oldGroup] of Object.entries(state.groups)) {
        if (keptSet.has(oldGid)) continue;
        const primary = nextGroups[primaryId]!;
        const existingIds = new Set(primary.editors.map((e) => e.id));
        for (const ed of oldGroup.editors) {
          if (!existingIds.has(ed.id)) {
            primary.editors.push(ed);
            existingIds.add(ed.id);
          }
        }
        if (!primary.activeEditorId && primary.editors.length > 0) {
          primary.activeEditorId = primary.editors[0]!.id;
        }
      }

      const dims = countGridDimensions(nextGrid);
      const clamped = countClamped || dims.columns > caps.maxColumns || dims.rows > caps.maxRows;
      const nextActiveGroupId = keptSet.has(state.activeGroupId) ? state.activeGroupId : primaryId;

      set({
        grid: nextGrid,
        groups: nextGroups,
        activeGroupId: nextActiveGroupId,
        mruGroupIds: accessLRUItem(
          state.mruGroupIds.filter((id) => keptSet.has(id)),
          nextActiveGroupId,
        ),
        compactPagedGroupId: nextActiveGroupId,
      });

      const resolvedLayout = toVSCodeLayout(nextGrid);
      syncWorkbenchContextKeys(get());
      emitTabGroupChange({
        opened: groupIds.filter((id) => !state.groups[id]),
        closed: existingOrdered.filter((id) => !keptSet.has(id)),
        changed: groupIds,
      });
      msEvents.emit('onDidChangeEditorLayout', resolvedLayout);
      msEvents.emit('onDidChangeVisibleTextEditors');
      void get().saveWorkbenchState();

      return {
        applied: true,
        clamped,
        maxColumns: caps.maxColumns,
        maxRows: caps.maxRows,
        layout: resolvedLayout,
      };
    },

    applyLayoutPreset: (preset) => {
      const presets: Record<LayoutPreset, EditorGroupLayout> = {
        single: { orientation: 0, groups: [{ size: 1 }] },
        twoColumns: { orientation: 0, groups: [{ size: 0.5 }, { size: 0.5 }] },
        threeColumns: { orientation: 0, groups: [{ size: 1 / 3 }, { size: 1 / 3 }, { size: 1 / 3 }] },
        twoRows: { orientation: 1, groups: [{ size: 0.5 }, { size: 0.5 }] },
        threeRows: { orientation: 1, groups: [{ size: 1 / 3 }, { size: 1 / 3 }, { size: 1 / 3 }] },
        twoByTwo: {
          orientation: 0,
          groups: [
            { size: 0.5, groups: [{ size: 0.5 }, { size: 0.5 }] },
            { size: 0.5, groups: [{ size: 0.5 }, { size: 0.5 }] },
          ],
        },
        twoRowsRight: {
          orientation: 0,
          groups: [{ size: 0.5 }, { size: 0.5, groups: [{ size: 0.5 }, { size: 0.5 }] }],
        },
        twoColumnsBottom: {
          orientation: 1,
          groups: [{ size: 0.5 }, { size: 0.5, groups: [{ size: 0.5 }, { size: 0.5 }] }],
        },
      };
      return get().setEditorLayout(presets[preset]);
    },

    setGroupBounds: (bounds) => {
      set({ groupBounds: bounds });
    },

    setCompactPagedGroupId: (groupId) => {
      const state = get();
      if (groupId && state.groups[groupId]) {
        set({ compactPagedGroupId: groupId });
        get().focusGroup(groupId);
      } else {
        set({ compactPagedGroupId: state.activeGroupId });
      }
    },

    switchEditorInGroup: (delta, groupId) => {
      const state = get();
      const gid = groupId ?? state.activeGroupId;
      const group = state.groups[gid];
      if (!group || group.editors.length <= 1) return;
      const curIdx = Math.max(0, group.editors.findIndex((e) => e.id === group.activeEditorId));
      const nextIdx = (curIdx + delta + group.editors.length) % group.editors.length;
      const nextTab = group.editors[nextIdx];
      if (nextTab) get().setActiveEditor(nextTab.id, gid);
    },

    switchEditorGlobal: (delta) => {
      const state = get();
      const ordered = getLeafGroupIds(state.grid);
      const pairs: Array<{ groupId: GroupId; tabId: string }> = [];
      for (const gid of ordered) {
        const g = state.groups[gid];
        if (!g) continue;
        for (const ed of g.editors) {
          pairs.push({ groupId: gid, tabId: ed.id });
        }
      }
      if (pairs.length <= 1) return;
      const activeGroup = state.groups[state.activeGroupId];
      const curIdx = pairs.findIndex(
        (p) => p.groupId === state.activeGroupId && p.tabId === activeGroup?.activeEditorId,
      );
      const nextIdx = (Math.max(0, curIdx) + delta + pairs.length) % pairs.length;
      const next = pairs[nextIdx]!;
      get().setActiveEditor(next.tabId, next.groupId);
    },

    openMruEditor: (delta, inGroup = true) => {
      const state = get();
      if (inGroup) {
        const group = state.groups[state.activeGroupId];
        if (!group || group.mru.length <= 1) return;
        const idx = Math.max(0, group.mru.indexOf(group.activeEditorId || ''));
        const nextIdx = (idx + delta + group.mru.length) % group.mru.length;
        const nextId = group.mru[nextIdx];
        if (nextId) get().setActiveEditor(nextId, state.activeGroupId);
      } else {
        const flat = deriveFlatTabs(state.grid, state.groups, state.activeGroupId);
        if (flat.recentTabIds.length <= 1) return;
        const idx = Math.max(0, flat.recentTabIds.indexOf(flat.activeTabId || ''));
        const nextIdx = (idx + delta + flat.recentTabIds.length) % flat.recentTabIds.length;
        const nextId = flat.recentTabIds[nextIdx];
        if (nextId) get().setActiveEditor(nextId);
      }
    },

    recordNavigation: (entry) => {
      const state = get();
      const nextHistory = [
        ...state.navigationHistory.slice(0, state.navigationIndex + 1),
        { ...entry, timestamp: Date.now() },
      ].slice(-MAX_NAV_HISTORY);
      set({
        navigationHistory: nextHistory,
        navigationIndex: nextHistory.length - 1,
      });
      syncWorkbenchContextKeys(get());
    },

    navigateBack: () => {
      const state = get();
      if (state.navigationIndex <= 0) return false;
      const nextIdx = state.navigationIndex - 1;
      const entry = state.navigationHistory[nextIdx];
      if (!entry) return false;

      const targetGid = state.groups[entry.groupId] ? entry.groupId : state.activeGroupId;
      const exists = state.groups[targetGid]?.editors.some((e) => e.id === entry.tabId);
      set({ navigationIndex: nextIdx });
      if (exists) {
        const group = state.groups[targetGid]!;
        const tab = group.editors.find((e) => e.id === entry.tabId)!;
        set({
          groups: {
            ...state.groups,
            [targetGid]: { ...group, activeEditorId: entry.tabId, mru: accessLRUItem(group.mru, entry.tabId) },
          },
          activeGroupId: targetGid,
          compactPagedGroupId: targetGid,
        });
        syncWorkbenchContextKeys(get());
        msEvents.emit('onDidChangeActiveTab', tab);
        return true;
      }
      syncWorkbenchContextKeys(get());
      return false;
    },

    navigateForward: () => {
      const state = get();
      if (state.navigationIndex < 0 || state.navigationIndex >= state.navigationHistory.length - 1) {
        return false;
      }
      const nextIdx = state.navigationIndex + 1;
      const entry = state.navigationHistory[nextIdx];
      if (!entry) return false;

      const targetGid = state.groups[entry.groupId] ? entry.groupId : state.activeGroupId;
      const exists = state.groups[targetGid]?.editors.some((e) => e.id === entry.tabId);
      set({ navigationIndex: nextIdx });
      if (exists) {
        const group = state.groups[targetGid]!;
        const tab = group.editors.find((e) => e.id === entry.tabId)!;
        set({
          groups: {
            ...state.groups,
            [targetGid]: { ...group, activeEditorId: entry.tabId, mru: accessLRUItem(group.mru, entry.tabId) },
          },
          activeGroupId: targetGid,
          compactPagedGroupId: targetGid,
        });
        syncWorkbenchContextKeys(get());
        msEvents.emit('onDidChangeActiveTab', tab);
        return true;
      }
      syncWorkbenchContextKeys(get());
      return false;
    },

    setTabBarScrollLeft: (scrollLeft) => {
      const safeScrollLeft = Math.max(0, Math.round(Number.isFinite(scrollLeft) ? scrollLeft : 0));
      const { currentWorkspacePath } = get();
      set({ tabBarScrollLeft: safeScrollLeft });
      writeTabScrollSnapshot(currentWorkspacePath, safeScrollLeft, Date.now());
      if (tabScrollSaveTimer) clearTimeout(tabScrollSaveTimer);
      tabScrollSaveTimer = setTimeout(() => {
        tabScrollSaveTimer = null;
        void get().saveWorkbenchState();
      }, 450);
    },

    initWorkbenchState: async (workspacePath) => {
      const lsScroll = readTabScrollSnapshot(workspacePath);
      try {
        const data = await loadWorkspaceState(workspacePath);
        if (data && typeof data === 'object') {
          const fsSavedAt = typeof data.savedAt === 'number' ? data.savedAt : 0;
          const fsScrollLeft =
            typeof data.tabBarScrollLeft === 'number' && Number.isFinite(data.tabBarScrollLeft)
              ? Math.max(0, Math.round(data.tabBarScrollLeft))
              : 0;
          const resolvedScrollLeft =
            lsScroll && lsScroll.savedAt >= fsSavedAt
              ? Math.max(0, Math.round(lsScroll.scrollLeft))
              : fsScrollLeft;

          // ── V2 Workspace State Hydration ──
          if (data.version === 2 && data.groups && typeof data.groups === 'object' && data.grid) {
            const restoredGroups: Record<GroupId, EditorGroup> = {};
            let maxSeq = 1;

            for (const [gid, rawGroup] of Object.entries(data.groups as Record<string, any>)) {
              if (!rawGroup || typeof rawGroup !== 'object') continue;
              const numMatch = /^g(\d+)$/.exec(gid);
              if (numMatch) maxSeq = Math.max(maxSeq, Number(numMatch[1]));

              const safeEditors = Array.isArray(rawGroup.editors)
                ? rawGroup.editors.map(sanitizeTab).filter((t: Tab | null): t is Tab => t !== null)
                : [];
              const validIds = new Set(safeEditors.map((t) => t.id));
              const safeMru = Array.isArray(rawGroup.mru)
                ? rawGroup.mru
                    .map((id: any) => (typeof id === 'string' ? migrateLegacyTabId(id) : id))
                    .filter((id: any): id is string => typeof id === 'string' && validIds.has(id))
                : [];
              const safePinned = Array.isArray(rawGroup.pinnedIds)
                ? rawGroup.pinnedIds
                    .map((id: any) => (typeof id === 'string' ? migrateLegacyTabId(id) : id))
                    .filter((id: any): id is string => typeof id === 'string' && validIds.has(id))
                : [];
              const rawActiveId =
                typeof rawGroup.activeEditorId === 'string'
                  ? migrateLegacyTabId(rawGroup.activeEditorId)
                  : null;
              const safeActive =
                rawActiveId && validIds.has(rawActiveId)
                  ? rawActiveId
                  : (safeMru[0] ?? safeEditors[0]?.id ?? null);
              const rawPreviewId =
                typeof rawGroup.previewEditorId === 'string'
                  ? migrateLegacyTabId(rawGroup.previewEditorId)
                  : null;
              const safePreview =
                rawPreviewId && validIds.has(rawPreviewId)
                  ? rawPreviewId
                  : null;

              restoredGroups[gid] = {
                id: gid,
                editors: safeEditors,
                activeEditorId: safeActive,
                previewEditorId: safePreview,
                pinnedIds: safePinned,
                mru: safeMru,
                locked: Boolean(rawGroup.locked),
                maximized: Boolean(rawGroup.maximized),
              };
            }

            groupSeqCounter = Math.max(groupSeqCounter, maxSeq);
            const validGroupIds = new Set(Object.keys(restoredGroups));
            const sanitizedGrid = sanitizeGridNode(data.grid, validGroupIds);

            if (sanitizedGrid && validGroupIds.size > 0) {
              const leafIds = getLeafGroupIds(sanitizedGrid);
              const activeGroupId =
                typeof data.activeGroupId === 'string' && restoredGroups[data.activeGroupId]
                  ? data.activeGroupId
                  : leafIds[0]!;
              const safeMruGroups = Array.isArray(data.mruGroupIds)
                ? data.mruGroupIds.filter((id: any): id is string => typeof id === 'string' && validGroupIds.has(id))
                : leafIds;

              set({
                currentWorkspacePath: workspacePath,
                grid: sanitizedGrid,
                groups: restoredGroups,
                activeGroupId,
                mruGroupIds: safeMruGroups.length > 0 ? safeMruGroups : leafIds,
                tabBarScrollLeft: resolvedScrollLeft,
                compactPagedGroupId: activeGroupId,
                closedEditorStack: [],
                navigationHistory: [],
                navigationIndex: -1,
              });

              const updated = get();
              syncWorkbenchContextKeys(updated);
              const activeGroup = updated.groups[activeGroupId];
              const activeTab = activeGroup?.editors.find((e) => e.id === activeGroup.activeEditorId);
              msEvents.emit('onDidChangeActiveTab', activeTab);
              msEvents.emit('onDidChangeEditorLayout', toVSCodeLayout(sanitizedGrid));
              return;
            }
          }

          // ── V1 Legacy Workspace State Migration → Single Group 'g1' ──
          const safeTabs = Array.isArray(data.tabs)
            ? data.tabs.map(sanitizeTab).filter((t: Tab | null): t is Tab => t !== null)
            : [];
          const validIds = new Set(safeTabs.map((t) => t.id));
          const safeRecent = Array.isArray(data.recentTabIds)
            ? data.recentTabIds
                .map((id: any) => (typeof id === 'string' ? migrateLegacyTabId(id) : id))
                .filter((id: any): id is string => typeof id === 'string' && validIds.has(id))
            : [];
          const v1ActiveId =
            typeof data.activeTabId === 'string' ? migrateLegacyTabId(data.activeTabId) : null;
          const safeActive =
            v1ActiveId && validIds.has(v1ActiveId)
              ? v1ActiveId
              : (safeRecent[0] ?? safeTabs[0]?.id ?? null);

          const migratedGroup: EditorGroup = {
            id: DEFAULT_GROUP_ID,
            editors: safeTabs,
            activeEditorId: safeActive,
            previewEditorId: null,
            pinnedIds: [],
            mru: safeRecent,
            locked: false,
            maximized: false,
          };

          set({
            currentWorkspacePath: workspacePath,
            grid: { kind: 'leaf', groupId: DEFAULT_GROUP_ID },
            groups: { [DEFAULT_GROUP_ID]: migratedGroup },
            activeGroupId: DEFAULT_GROUP_ID,
            mruGroupIds: [DEFAULT_GROUP_ID],
            tabBarScrollLeft: resolvedScrollLeft,
            compactPagedGroupId: DEFAULT_GROUP_ID,
            closedEditorStack: [],
            navigationHistory: [],
            navigationIndex: -1,
          });

          const updated = get();
          syncWorkbenchContextKeys(updated);
          const activeTab = safeTabs.find((t) => t.id === safeActive);
          msEvents.emit('onDidChangeActiveTab', activeTab);
          return;
        }
      } catch (e) {
        console.warn('[editorPartStore] Failed to hydrate workspace state:', e);
      }

      const freshGroup = createEmptyGroup(DEFAULT_GROUP_ID);
      set({
        currentWorkspacePath: workspacePath,
        grid: { kind: 'leaf', groupId: DEFAULT_GROUP_ID },
        groups: { [DEFAULT_GROUP_ID]: freshGroup },
        activeGroupId: DEFAULT_GROUP_ID,
        mruGroupIds: [DEFAULT_GROUP_ID],
        tabBarScrollLeft: lsScroll ? Math.max(0, Math.round(lsScroll.scrollLeft)) : 0,
        compactPagedGroupId: DEFAULT_GROUP_ID,
        closedEditorStack: [],
        navigationHistory: [],
        navigationIndex: -1,
      });
      syncWorkbenchContextKeys(get());
      msEvents.emit('onDidChangeActiveTab', undefined);
    },

    saveWorkbenchState: async () => {
      const state = get();
      const savedAt = Date.now();
      writeTabScrollSnapshot(state.currentWorkspacePath, state.tabBarScrollLeft, savedAt);

      const persistGroups: Record<GroupId, EditorGroup> = {};
      for (const [gid, g] of Object.entries(state.groups)) {
        const persistEditors = g.editors.filter((t) => t.type !== 'extension');
        const validIds = new Set(persistEditors.map((t) => t.id));
        const persistMru = g.mru.filter((id) => validIds.has(id));
        const persistPinned = g.pinnedIds.filter((id) => validIds.has(id));
        const persistActive =
          g.activeEditorId && validIds.has(g.activeEditorId)
            ? g.activeEditorId
            : (persistMru[0] ?? persistEditors[0]?.id ?? null);
        persistGroups[gid] = {
          ...g,
          editors: persistEditors,
          activeEditorId: persistActive,
          previewEditorId: g.previewEditorId && validIds.has(g.previewEditorId) ? g.previewEditorId : null,
          pinnedIds: persistPinned,
          mru: persistMru,
        };
      }

      const flat = deriveFlatTabs(state.grid, persistGroups, state.activeGroupId);

      const payload: PersistedWorkbenchStateV2 = {
        version: 2,
        grid: state.grid,
        groups: persistGroups,
        activeGroupId: state.activeGroupId,
        mruGroupIds: state.mruGroupIds,
        // Retain legacy v1 flat fields alongside v2 for rollback safety
        tabs: flat.tabs,
        activeTabId: flat.activeTabId,
        recentTabIds: flat.recentTabIds,
        tabBarScrollLeft: state.tabBarScrollLeft,
        savedAt,
      };

      await saveWorkspaceState(state.currentWorkspacePath, payload);
    },

    clearAllEditors: () => {
      const prev = get();
      const prevFlat = deriveFlatTabs(prev.grid, prev.groups, prev.activeGroupId);
      const fresh = createEmptyGroup(DEFAULT_GROUP_ID);

      set({
        grid: { kind: 'leaf', groupId: DEFAULT_GROUP_ID },
        groups: { [DEFAULT_GROUP_ID]: fresh },
        activeGroupId: DEFAULT_GROUP_ID,
        mruGroupIds: [DEFAULT_GROUP_ID],
        tabBarScrollLeft: 0,
        compactPagedGroupId: DEFAULT_GROUP_ID,
      });

      syncWorkbenchContextKeys(get());
      for (const t of prevFlat.tabs) {
        msEvents.emit('onDidCloseTab', t.id);
      }
      msEvents.emit('onDidChangeActiveTab', undefined);
      emitTabGroupChange({ changed: [DEFAULT_GROUP_ID] });
      msEvents.emit('onDidChangeEditorLayout', { orientation: 0, groups: [{ size: 1 }] });
      msEvents.emit('onDidChangeVisibleTextEditors');
      void get().saveWorkbenchState();
    },

    getOrderedGroups: () => {
      const state = get();
      return getLeafGroupIds(state.grid)
        .map((gid) => state.groups[gid])
        .filter((g): g is EditorGroup => Boolean(g));
    },

    getViewColumn: (groupId) => {
      const ordered = getLeafGroupIds(get().grid);
      const idx = ordered.indexOf(groupId);
      return idx >= 0 ? idx + 1 : 1;
    },

    getGroupByViewColumn: (viewColumn) => {
      const state = get();
      const ordered = getLeafGroupIds(state.grid);
      const gid = ordered[viewColumn - 1];
      return gid ? state.groups[gid] : undefined;
    },
  };

  queueMicrotask(() => {
    try {
      syncWorkbenchContextKeys(get());
    } catch {
      /* ignore during early boot */
    }
  });
  return initialState;
});
