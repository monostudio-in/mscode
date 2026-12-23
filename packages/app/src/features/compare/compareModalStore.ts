// src/features/compare/compareModalStore.ts
// State & helpers for the Compare modal and Compare Diff Editor tabs.

import { create } from 'zustand';
import { editor as monoEditorApi } from '@monostudio/editor';
import { fs } from '@/core/fileSystem';
import { useTabStore, type Tab } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useGitStore } from '@/features/git/store/gitStore';
import { setCleanContentFingerprint } from '@/core/utils/contentFingerprint';
import { t } from '@/core/l10n';

export interface CompareModalState {
  isOpen: boolean;
  targetTabId: string | null;
  targetFilePath: string | null;
  targetTitle: string;
  openForActiveFile: () => void;
  openForFile: (filePath: string, title?: string) => void;
  close: () => void;
}

function getBaseName(filePath: string): string {
  const parts = filePath.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || filePath;
}

function decodeFilePayload(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof (raw as ArrayBufferView).byteLength === 'number') {
    return new TextDecoder().decode(raw as ArrayBufferView);
  }
  if (raw && typeof raw === 'object' && 'data' in raw) {
    return String((raw as { data: unknown }).data ?? '');
  }
  return String(raw ?? '');
}

/**
 * Find the live Mono Editor model matching a file path (if open in a code tab).
 */
function findLiveModelForPath(filePath: string) {
  if (!filePath) return null;
  try {
    const models = monoEditorApi.getModels();
    return (
      models.find((m) => {
        const uriStr = m.uri?.toString?.() ?? '';
        return (
          uriStr === filePath ||
          uriStr === `file://${filePath}` ||
          decodeURIComponent(uriStr) === `file://${filePath}` ||
          m.uri?.path === filePath
        );
      }) ?? null
    );
  } catch {
    return null;
  }
}

/**
 * Read the current content of a file, preferring an open editor buffer over disk
 * so unsaved edits are accurately reflected in comparisons.
 */
export async function readComparableFileContent(filePath: string): Promise<string> {
  if (!filePath) return '';

  const liveModel = findLiveModelForPath(filePath);
  if (liveModel) {
    return liveModel.getValue().replace(/\r\n/g, '\n');
  }

  const cachedState = useEditorViewStateStore.getState().viewStates?.[filePath];
  if (cachedState && typeof cachedState.content === 'string') {
    return cachedState.content.replace(/\r\n/g, '\n');
  }

  // Untitled virtual files only exist in memory
  if (/^untitled-\d+/i.test(filePath)) {
    return '';
  }

  const raw = await fs.readFile(filePath);
  return decodeFilePayload(raw).replace(/\r\n/g, '\n');
}

export interface OpenCompareDiffOptions {
  targetFilePath: string;
  targetTitle: string;
  sourceLabel: string;
  sourceContent: string;
}

/**
 * Open a Diff Editor tab comparing `sourceContent` (left/incoming) against the
 * current active/target file (right/editable target).
 */
export async function openCompareDiffTab(opts: OpenCompareDiffOptions): Promise<void> {
  const { targetFilePath, targetTitle, sourceLabel, sourceContent } = opts;
  const currentContent = await readComparableFileContent(targetFilePath);
  const normalizedSource = sourceContent.replace(/\r\n/g, '\n');
  const diffTabId = `compare:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`;

  useTabStore.getState().addTab({
    id: diffTabId,
    type: 'diff',
    title: `${targetTitle} ↔ ${sourceLabel}`,
    filePath: targetFilePath,
    icon: 'files',
    diffData: {
      originalContent: normalizedSource,
      modifiedContent: currentContent,
      readOnly: false,
      filePath: targetFilePath,
      compareMeta: {
        targetFilePath,
        targetTitle,
        sourceLabel,
        replaceContent: normalizedSource,
      },
    },
  });
}

/**
 * Replace the target file's content (both on disk for real files and in any open
 * editor buffer/model) with the compared reference content.
 */
export async function replaceTargetFileContent(
  targetFilePath: string,
  newContent: string,
): Promise<void> {
  const normalized = newContent.replace(/\r\n/g, '\n');
  const isUntitled = /^untitled-\d+/i.test(targetFilePath);

  if (!isUntitled) {
    await fs.writeFile(targetFilePath, normalized);
  }

  // Update live Mono Editor model if open
  const liveModel = findLiveModelForPath(targetFilePath);
  if (liveModel && liveModel.getValue() !== normalized) {
    liveModel.setValue(normalized);
  }

  // Keep viewState & clean fingerprint synchronized
  const viewStore = useEditorViewStateStore.getState();
  viewStore.updateViewState(targetFilePath, {
    content: normalized,
    isDirty: isUntitled,
  });
  if (!isUntitled) {
    setCleanContentFingerprint(targetFilePath, normalized);
    viewStore.setTabDirty(targetFilePath, false);
    void useGitStore.getState().refresh();
  }
}

/**
 * Collect recent comparable code tabs (excluding the active target tab).
 */
export function getRecentComparableTabs(excludeTabId?: string | null): Tab[] {
  const { tabs, recentTabIds } = useTabStore.getState();
  const byId = new Map<string, Tab>();
  for (const tab of tabs) {
    if ((tab.type === 'code' || tab.type === 'fallback_text') && tab.filePath && tab.id !== excludeTabId) {
      byId.set(tab.id, tab);
    }
  }

  const ordered: Tab[] = [];
  const seen = new Set<string>();
  for (const id of recentTabIds) {
    const tab = byId.get(id);
    if (tab && !seen.has(tab.id)) {
      ordered.push(tab);
      seen.add(tab.id);
    }
  }
  for (const tab of byId.values()) {
    if (!seen.has(tab.id)) {
      ordered.push(tab);
      seen.add(tab.id);
    }
  }
  return ordered;
}

export const useCompareModalStore = create<CompareModalState>((set) => ({
  isOpen: false,
  targetTabId: null,
  targetFilePath: null,
  targetTitle: '',

  openForActiveFile: () => {
    const { tabs, activeTabId } = useTabStore.getState();
    const activeTab = tabs.find((tb) => tb.id === activeTabId);
    const isCode = activeTab && (activeTab.type === 'code' || activeTab.type === 'fallback_text');
    if (!isCode || !activeTab.filePath) {
      useNotificationStore.getState().addNotification({
        type: 'info',
        title: t('Compare'),
        source: t('Compare'),
        message: t('Open a file in the editor first to compare.'),
      });
      return;
    }

    set({
      isOpen: true,
      targetTabId: activeTab.id,
      targetFilePath: activeTab.filePath,
      targetTitle: activeTab.title || getBaseName(activeTab.filePath),
    });
  },

  openForFile: (filePath: string, title?: string) => {
    if (!filePath) return;
    const existingTab = useTabStore
      .getState()
      .tabs.find((tb) => (tb.type === 'code' || tb.type === 'fallback_text') && tb.filePath === filePath);
    set({
      isOpen: true,
      targetTabId: existingTab?.id ?? null,
      targetFilePath: filePath,
      targetTitle: title || getBaseName(filePath),
    });
  },

  close: () => {
    set({
      isOpen: false,
      targetTabId: null,
      targetFilePath: null,
      targetTitle: '',
    });
  },
}));
