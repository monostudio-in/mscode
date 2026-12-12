// src/core/extensionAPI/modules/window/tabGroupsAPI.ts
import type { Tab } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useEditorPartStore } from '@/features/workbench/editorPartStore';
import type { EditorGroup, GroupId } from '@/features/workbench/types';
import { msEvents } from '@/core/extensionAPI/events/EventManager';

export interface TabGroupTabInput {
  kind: 'text' | 'diff' | 'custom' | 'terminal' | 'webview' | 'page';
  uri?: string;
  originalUri?: string;
  modifiedUri?: string;
  viewType?: string;
}

export interface TabGroupTab {
  readonly id: string;
  readonly label: string;
  readonly group: TabGroupSnapshot;
  readonly groupId: GroupId;
  readonly viewColumn: number;
  readonly input: TabGroupTabInput;
  readonly isActive: boolean;
  readonly isDirty: boolean;
  readonly isPinned: boolean;
  readonly isPreview: boolean;
  readonly tab: Tab;
}

export interface TabGroupSnapshot {
  readonly id: GroupId;
  readonly viewColumn: number;
  readonly isActive: boolean;
  readonly isLocked: boolean;
  readonly isMaximized: boolean;
  readonly tabs: readonly TabGroupTab[];
  readonly activeTab: TabGroupTab | undefined;
}

function toTabInput(tab: Tab): TabGroupTabInput {
  const rawPath = tab.filePath || tab.id;
  const uri = /^(file|untitled|mscode|content):/i.test(rawPath)
    ? rawPath
    : `file://${rawPath}`;

  if (tab.type === 'diff') {
    const diffUri = tab.diffData?.filePath
      ? (/^(file|untitled|mscode|content):/i.test(tab.diffData.filePath)
          ? tab.diffData.filePath
          : `file://${tab.diffData.filePath}`)
      : uri;
    return {
      kind: 'diff',
      originalUri: diffUri,
      modifiedUri: diffUri,
    };
  }
  if (tab.type === 'code' || tab.type === 'fallback_text') {
    return { kind: 'text', uri };
  }
  if (tab.type === 'termis') {
    return { kind: 'terminal', viewType: 'termis' };
  }
  if (tab.type === 'page') {
    return { kind: 'page', viewType: tab.id };
  }
  return { kind: 'custom', viewType: tab.type, uri: tab.filePath ? uri : undefined };
}

export function buildTabGroupSnapshot(
  group: EditorGroup,
  viewColumn: number,
  activeGroupId: GroupId,
): TabGroupSnapshot {
  const viewStates = useEditorViewStateStore.getState().viewStates;
  const snapshot: any = {
    id: group.id,
    viewColumn,
    isActive: group.id === activeGroupId,
    isLocked: group.locked,
    isMaximized: group.maximized,
    tabs: [] as TabGroupTab[],
    activeTab: undefined as TabGroupTab | undefined,
  };

  const tabs: TabGroupTab[] = group.editors.map((ed) => {
    const item: TabGroupTab = {
      id: ed.id,
      label: ed.title,
      group: snapshot,
      groupId: group.id,
      viewColumn,
      input: toTabInput(ed),
      isActive: group.activeEditorId === ed.id,
      isDirty: Boolean(viewStates[ed.id]?.isDirty),
      isPinned: group.pinnedIds.includes(ed.id),
      isPreview: group.previewEditorId === ed.id,
      tab: ed,
    };
    return item;
  });

  snapshot.tabs = tabs;
  snapshot.activeTab = tabs.find((t) => t.id === group.activeEditorId);
  return snapshot as TabGroupSnapshot;
}

export function getAllTabGroupSnapshots(): TabGroupSnapshot[] {
  const state = useEditorPartStore.getState();
  return state
    .getOrderedGroups()
    .map((group, idx) => buildTabGroupSnapshot(group, idx + 1, state.activeGroupId));
}

function isTabGroupLike(v: any): v is TabGroupSnapshot {
  return Boolean(v && typeof v === 'object' && Array.isArray(v.tabs) && typeof v.id === 'string');
}

export const createTabGroupsAPI = () => {
  const tabGroups = {
    get all(): readonly TabGroupSnapshot[] {
      return getAllTabGroupSnapshots();
    },

    get activeTabGroup(): TabGroupSnapshot {
      const all = getAllTabGroupSnapshots();
      return all.find((g) => g.isActive) ?? all[0]!;
    },

    onDidChangeTabGroups: (
      handler: (event: {
        opened: readonly TabGroupSnapshot[];
        closed: readonly TabGroupSnapshot[];
        changed: readonly TabGroupSnapshot[];
      }) => void,
    ) => ({
      dispose: msEvents.on('onDidChangeTabGroups', (raw: any) => {
        const all = getAllTabGroupSnapshots();
        const byId = new Map(all.map((g) => [g.id, g]));
        const mapIds = (ids: string[] = []) =>
          ids
            .map((id) => byId.get(id))
            .filter((g): g is TabGroupSnapshot => Boolean(g));
        handler({
          opened: mapIds(raw?.opened),
          closed: (raw?.closed || []).map((id: string) =>
            byId.get(id) ?? {
              id,
              viewColumn: 0,
              isActive: false,
              isLocked: false,
              isMaximized: false,
              tabs: [],
              activeTab: undefined,
            },
          ),
          changed: mapIds(raw?.changed),
        });
      }),
    }),

    onDidChangeTabs: (
      handler: (event: {
        opened: readonly TabGroupTab[];
        closed: readonly TabGroupTab[];
        changed: readonly TabGroupTab[];
      }) => void,
    ) => ({
      dispose: msEvents.on('onDidChangeTabs', (raw: any) => {
        const all = getAllTabGroupSnapshots();
        const findTab = (groupId: string, tabId: string): TabGroupTab | undefined =>
          all.find((g) => g.id === groupId)?.tabs.find((t) => t.id === tabId);
        const resolveList = (list: Array<{ groupId: string; tabId: string; tab?: Tab }> = []) =>
          list
            .map((entry) => {
              const live = findTab(entry.groupId, entry.tabId);
              if (live) return live;
              if (!entry.tab) return undefined;
              const fallbackGroup = all.find((g) => g.id === entry.groupId) ?? all[0]!;
              return {
                id: entry.tab.id,
                label: entry.tab.title,
                group: fallbackGroup,
                groupId: entry.groupId,
                viewColumn: fallbackGroup?.viewColumn ?? 1,
                input: toTabInput(entry.tab),
                isActive: false,
                isDirty: false,
                isPinned: false,
                isPreview: false,
                tab: entry.tab,
              } as TabGroupTab;
            })
            .filter((t): t is TabGroupTab => Boolean(t));

        handler({
          opened: resolveList(raw?.opened),
          closed: resolveList(raw?.closed),
          changed: resolveList(raw?.changed),
        });
      }),
    }),

    close: async (
      target:
        | TabGroupTab
        | readonly TabGroupTab[]
        | TabGroupSnapshot
        | readonly TabGroupSnapshot[],
      _preserveFocus?: boolean,
    ): Promise<boolean> => {
      const items = Array.isArray(target) ? target : [target];
      const store = useEditorPartStore.getState();
      let closedAny = false;
      for (const item of items) {
        if (!item) continue;
        if (isTabGroupLike(item)) {
          store.closeGroup(item.id);
          closedAny = true;
        } else if (typeof (item as any).id === 'string') {
          const gid = (item as any).groupId ?? (item as any).group?.id;
          store.closeEditor((item as any).id, gid);
          closedAny = true;
        }
      }
      return closedAny;
    },

    move: async (
      tab: TabGroupTab | { id: string; groupId?: GroupId },
      targetGroup: TabGroupSnapshot | GroupId | number,
      index?: number,
    ): Promise<boolean> => {
      const store = useEditorPartStore.getState();
      const fromGroupId =
        (tab as TabGroupTab).groupId ??
        (tab as TabGroupTab).group?.id ??
        store.activeGroupId;
      const target = isTabGroupLike(targetGroup) ? targetGroup.id : targetGroup;
      return store.moveEditor(tab.id, fromGroupId, target, index);
    },

    focus: (group: TabGroupSnapshot | GroupId | number): boolean => {
      const store = useEditorPartStore.getState();
      const target = isTabGroupLike(group) ? group.id : group;
      return store.focusGroup(target) !== null;
    },

    reopenClosed: (): boolean => {
      return useEditorPartStore.getState().reopenClosedEditor();
    },
  };

  return { tabGroups };
};
