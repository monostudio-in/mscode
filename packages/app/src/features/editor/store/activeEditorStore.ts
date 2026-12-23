// src/features/editor/store/activeEditorStore.ts
import { create } from 'zustand';
import type { IMonoEditor } from '@monostudio/editor';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { getActiveTextEditorSnapshot, getVisibleTextEditorSnapshots } from '@/core/extensionAPI/modules/window/editorAPI';
import { DEFAULT_GROUP_ID, makeViewKey, parseViewKey, type GroupId } from '@/features/workbench/types';

interface ActiveEditorState {
  activeEditor: IMonoEditor | null;
  activeTabId: string | null;
  activeGroupId: GroupId;
  /** Legacy lookup by tabId (returns active group's editor if open there, else most recent instance). */
  editorsByTab: Record<string, IMonoEditor>;
  /** Multi-view lookup keyed by `${groupId}::${tabId}`. */
  editorsByViewKey: Record<string, IMonoEditor>;

  registerEditor: (tabId: string, editor: IMonoEditor, groupId?: GroupId) => void;
  unregisterEditor: (tabId: string, editor?: IMonoEditor, groupId?: GroupId) => void;
  setActiveEditor: (editor: IMonoEditor | null, tabId?: string | null, groupId?: GroupId) => void;
  getEditorForTab: (tabId: string | null | undefined, groupId?: GroupId) => IMonoEditor | null;
  getEditorForView: (groupId: GroupId, tabId: string) => IMonoEditor | null;
  /** Returns all mounted editor instances sharing the same tabId (e.g. split views of the same file). */
  getEditorsForTab: (tabId: string) => Array<{ groupId: GroupId; viewKey: string; editor: IMonoEditor }>;
}

function rebuildEditorsByTab(
  byViewKey: Record<string, IMonoEditor>,
  activeGroupId: GroupId,
): Record<string, IMonoEditor> {
  const byTab: Record<string, IMonoEditor> = {};
  for (const [vk, ed] of Object.entries(byViewKey)) {
    const { groupId, tabId } = parseViewKey(vk);
    if (!byTab[tabId] || groupId === activeGroupId) {
      byTab[tabId] = ed;
    }
  }
  return byTab;
}

export const useActiveEditorStore = create<ActiveEditorState>((set, get) => ({
  activeEditor: null,
  activeTabId: null,
  activeGroupId: DEFAULT_GROUP_ID,
  editorsByTab: {},
  editorsByViewKey: {},

  registerEditor: (tabId, editor, groupId = DEFAULT_GROUP_ID) => {
    const prevActive = get().activeEditor;
    const viewKey = makeViewKey(groupId, tabId);
    set((s) => {
      const nextByViewKey = { ...s.editorsByViewKey, [viewKey]: editor };
      const nextByTab = rebuildEditorsByTab(nextByViewKey, s.activeGroupId);
      const isMatchingActive =
        (s.activeTabId === tabId && s.activeGroupId === groupId) || !s.activeEditor;
      return {
        editorsByViewKey: nextByViewKey,
        editorsByTab: nextByTab,
        activeEditor: isMatchingActive ? editor : s.activeEditor,
        activeTabId: s.activeTabId ?? tabId,
        activeGroupId: s.activeEditor ? s.activeGroupId : groupId,
      };
    });
    if (get().activeEditor !== prevActive) {
      queueMicrotask(() => {
        msEvents.emit('onDidChangeActiveTextEditor', getActiveTextEditorSnapshot());
        msEvents.emit('onDidChangeVisibleTextEditors', getVisibleTextEditorSnapshots());
      });
    } else {
      queueMicrotask(() => {
        msEvents.emit('onDidChangeVisibleTextEditors', getVisibleTextEditorSnapshots());
      });
    }
  },

  unregisterEditor: (tabId, editor, groupId) => {
    const prevActive = get().activeEditor;
    set((s) => {
      const nextByViewKey = { ...s.editorsByViewKey };
      if (groupId) {
        const vk = makeViewKey(groupId, tabId);
        if (!editor || nextByViewKey[vk] === editor) {
          delete nextByViewKey[vk];
        }
      } else {
        for (const [vk, ed] of Object.entries(nextByViewKey)) {
          const parsed = parseViewKey(vk);
          if (parsed.tabId === tabId && (!editor || ed === editor)) {
            delete nextByViewKey[vk];
          }
        }
      }

      const nextByTab = rebuildEditorsByTab(nextByViewKey, s.activeGroupId);
      const wasActiveRemoved =
        (editor && s.activeEditor === editor) ||
        (!editor && s.activeTabId === tabId && (!groupId || s.activeGroupId === groupId));

      const fallbackEntry = Object.entries(nextByViewKey)[0];
      const nextActive = wasActiveRemoved ? (fallbackEntry?.[1] ?? null) : s.activeEditor;
      const fallbackParsed = fallbackEntry ? parseViewKey(fallbackEntry[0]) : null;

      return {
        editorsByViewKey: nextByViewKey,
        editorsByTab: nextByTab,
        activeEditor: nextActive,
        activeTabId: wasActiveRemoved ? (fallbackParsed?.tabId ?? null) : s.activeTabId,
        activeGroupId: wasActiveRemoved ? (fallbackParsed?.groupId ?? DEFAULT_GROUP_ID) : s.activeGroupId,
      };
    });
    if (get().activeEditor !== prevActive) {
      queueMicrotask(() => {
        msEvents.emit('onDidChangeActiveTextEditor', getActiveTextEditorSnapshot());
        msEvents.emit('onDidChangeVisibleTextEditors', getVisibleTextEditorSnapshots());
      });
    }
  },

  setActiveEditor: (editor, tabId, groupId) => {
    const prevEditor = get().activeEditor;
    const prevTab = get().activeTabId;
    const prevGroup = get().activeGroupId;
    set((s) => {
      const nextGroupId = groupId ?? s.activeGroupId;
      return {
        activeEditor: editor,
        activeTabId: tabId !== undefined ? tabId : s.activeTabId,
        activeGroupId: nextGroupId,
        editorsByTab: rebuildEditorsByTab(s.editorsByViewKey, nextGroupId),
      };
    });
    const state = get();
    if (
      state.activeEditor !== prevEditor ||
      state.activeTabId !== prevTab ||
      state.activeGroupId !== prevGroup
    ) {
      queueMicrotask(() => {
        msEvents.emit('onDidChangeActiveTextEditor', getActiveTextEditorSnapshot());
        msEvents.emit('onDidChangeVisibleTextEditors', getVisibleTextEditorSnapshots());
      });
    }
  },

  getEditorForTab: (tabId, groupId) => {
    const s = get();
    if (!tabId) return s.activeEditor;
    if (groupId) {
      const exact = s.editorsByViewKey[makeViewKey(groupId, tabId)];
      if (exact) return exact;
    }
    const activeExact = s.editorsByViewKey[makeViewKey(s.activeGroupId, tabId)];
    if (activeExact) return activeExact;
    return s.editorsByTab[tabId] ?? null;
  },

  getEditorForView: (groupId, tabId) => {
    return get().editorsByViewKey[makeViewKey(groupId, tabId)] ?? null;
  },

  getEditorsForTab: (tabId) => {
    const result: Array<{ groupId: GroupId; viewKey: string; editor: IMonoEditor }> = [];
    for (const [viewKey, editor] of Object.entries(get().editorsByViewKey)) {
      const parsed = parseViewKey(viewKey);
      if (parsed.tabId === tabId) {
        result.push({ groupId: parsed.groupId, viewKey, editor });
      }
    }
    return result;
  },
}));
