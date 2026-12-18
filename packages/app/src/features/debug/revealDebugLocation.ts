// src/features/debug/revealDebugLocation.ts
// Opens the target debug source tab (real path or virtual DAP source) and waits
// for its editor instance to mount before revealing/focusing the paused line.

import { useTabStore } from '@/store/tabStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useActiveEditorStore } from '@/features/editor/store/activeEditorStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import {
  debugPathsEqual,
  type DapSource,
  type DebugSession,
} from '@/core/debug';

export async function revealDebugLocation(
  source: DapSource,
  line: number,
  column?: number,
  session?: DebugSession,
): Promise<void> {
  let resolvedTabId: string | undefined;

  if (source.path) {
    const title = source.name || source.path.split('/').pop() || source.path;
    const tabStore = useTabStore.getState();
    const existingTab = tabStore.tabs.find(
      (tab) => tab.id === source.path || debugPathsEqual(tab.filePath, source.path),
    );
    resolvedTabId = existingTab?.id ?? source.path;
    tabStore.addTab({
      id: resolvedTabId,
      type: 'code',
      title: existingTab?.title ?? title,
      filePath: existingTab?.filePath ?? source.path,
    });
  } else if (source.sourceReference && source.sourceReference > 0 && session) {
    const fetched = await session.fetchSource(source).catch(() => null);
    if (fetched?.content !== undefined) {
      const virtualPath = `debug-source://${session.id}/${source.sourceReference}/${source.name || 'source.txt'}`;
      resolvedTabId = virtualPath;
      useEditorViewStateStore.getState().updateViewState(virtualPath, {
        content: fetched.content,
        isDirty: false,
      });
      useTabStore.getState().addTab({
        id: virtualPath,
        type: 'code',
        title: source.name || 'Debug Source',
        filePath: virtualPath,
        readOnly: true,
      });
    }
  }

  if (line <= 0) return;

  const findTargetEditor = () => {
    const edStore = useActiveEditorStore.getState();
    if (resolvedTabId) {
      const byTab = edStore.getEditorForTab(resolvedTabId);
      if (byTab) return byTab;
    }
    if (source.path) {
      const activeTab = useTabStore.getState().tabs.find((t) => debugPathsEqual(t.filePath, source.path));
      if (activeTab) {
        const byMatch = edStore.getEditorForTab(activeTab.id);
        if (byMatch) return byMatch;
      }
    }
    return null;
  };

  const applyToEditor = (ed: any) => {
    ed.revealLineInCenter?.(line);
    ed.setPosition?.({ lineNumber: line, column: column ?? 1 });
    if (useSettingsStore.getState().settings['debug.focusEditorOnBreak'] !== false) {
      ed.focus?.();
    }
  };

  const immediateEditor = findTargetEditor();
  if (immediateEditor) {
    applyToEditor(immediateEditor);
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      unsub();
      resolve();
    };

    const unsub = useActiveEditorStore.subscribe(() => {
      const mounted = findTargetEditor();
      if (mounted) {
        applyToEditor(mounted);
        finish();
      }
    });

    timer = setTimeout(() => {
      const fallback =
        findTargetEditor() ??
        (!resolvedTabId
          ? useActiveEditorStore.getState().activeEditor ?? (window as any).__monoEditor
          : null);
      if (fallback) applyToEditor(fallback);
      finish();
    }, 1500);
  });
}
