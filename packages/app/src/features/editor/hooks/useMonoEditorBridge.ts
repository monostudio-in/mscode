/**
 * Mono editor lifecycle / view-state / settings / multi-mode Auto Save / hot-exit backup bridge.
 */
import { useEffect, useRef } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import type { IMonoEditor } from '@monostudio/editor';
import { monoThemeService, registerBuiltinThemes } from '@monostudio/editor';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useTabStore } from '@/store/tabStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import {
  deleteFileBackup,
  getBackupFilesList,
  getFileSafeName,
  saveFileBackup,
} from '@/core/services/storageService';
import { isInternalPath, isUntitledPath, saveTabById } from '@/core/services/fileSaveService';
import { projectAnalyticsService } from '@/core/services/projectAnalyticsService';
import { useNavigationStore } from '@/store/navigationStore';
import { diagnosticPathMatchKey } from '@/features/termis/components/problems/store/problemsStore';
import { useExternalConflictStore } from '@/core/services/externalFileSyncService';
import {
  hasCleanContentFingerprint,
  matchesCleanContentFingerprint,
  setCleanContentFingerprint,
} from '@/core/utils/contentFingerprint';
import { buildMonoEditorOptions } from '../mono/monoOptions';
import { getEffectiveSettingsForLanguage } from '@/features/settings/store/settingsStore';
import { useLocale } from '@/core/l10n';
import { useEditorPartStore } from '@/features/workbench/editorPartStore';

export interface UseMonoEditorBridgeParams {
  editor: IMonoEditor | null;
  tabId: string;
  filePath: string;
  groupId?: string;
  settings: Record<string, unknown>;
  isLoading: boolean;
  tabReadOnly?: boolean;
}

function getCanonicalWorkspacePath(): string | null {
  return useExplorerStore.getState().workspacePath ?? useTabStore.getState().currentWorkspacePath;
}

function isValidZoomFontSize(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 6 && v <= 100;
}

function readCollapsedLinesFromEditor(editor: IMonoEditor): number[] {
  try {
    const saved = editor.saveViewState?.();
    const foldState = saved?.contributionsState?.['editor.contrib.folding'] as
      | { collapsedLines?: unknown }
      | undefined;
    if (!Array.isArray(foldState?.collapsedLines)) return [];
    const unique = new Set<number>();
    for (const ln of foldState.collapsedLines) {
      if (typeof ln === 'number' && Number.isInteger(ln) && ln >= 1) {
        unique.add(ln);
      }
    }
    return Array.from(unique).sort((a, b) => a - b);
  } catch {
    return [];
  }
}

function sameNumberArray(a: readonly number[] | undefined, b: readonly number[] | undefined): boolean {
  const lenA = a?.length ?? 0;
  const lenB = b?.length ?? 0;
  if (lenA !== lenB) return false;
  for (let i = 0; i < lenA; i++) {
    if (a![i] !== b![i]) return false;
  }
  return true;
}

/**
 * - Restore cursor / selection / scroll (top & left) / zoom fontSize from view state
 * - Persist cursor / selection / scroll / zoom on change (with instant localStorage + debounced Filesystem sync)
 * - Apply ALL editor.* settings via buildMonoEditorOptions -> updateOptions (+ per-tab readOnly & zoom preservation)
 * - Sync workbench theme -> monoThemeService
 * - Register active editor for commands
 * - Dirty version tracking (alternativeVersionId)
 * - Full multi-mode Auto Save (off | afterDelay | onFocusChange | onWindowChange) + hot-exit backup
 */
export function useMonoEditorBridge({
  editor,
  tabId,
  filePath,
  groupId,
  settings,
  isLoading,
  tabReadOnly = false,
}: UseMonoEditorBridgeParams): void {
  const updateViewState = useEditorViewStateStore((s) => s.updateViewState);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const activeGroupId = useEditorPartStore((s) => s.activeGroupId);
  const localeKey = useLocale();
  const savedVersionRef = useRef<number>(0);
  const restoredRef = useRef<string | null>(null);
  const restoringViewRef = useRef<boolean>(false);
  const syncingOptionsRef = useRef<boolean>(false);
  const prevSettingsFontSizeRef = useRef<unknown>(settings['editor.fontSize']);
  const prevActiveTabRef = useRef<string | null>(activeTabId);

  // Active editor + focus
  useEffect(() => {
    if (!editor || isLoading) return;
    const part = useEditorPartStore.getState();
    const isFocusedGroup = !groupId || part.activeGroupId === groupId;
    const isGroupActiveTab = !groupId || part.groups[groupId]?.activeEditorId === tabId;
    if (isFocusedGroup && isGroupActiveTab) {
      try {
        commands.setActiveEditor?.(editor as any);
      } catch {
        /* ignore */
      }
    }
    const dFocus = editor.onDidFocusEditorText?.(() => {
      try {
        commands.setActiveEditor?.(editor as any);
        import('@/features/editor/store/activeEditorStore').then(({ useActiveEditorStore }) => {
          useActiveEditorStore.getState().setActiveEditor(editor, tabId, groupId);
        });
      } catch {
        /* ignore */
      }
    });
    return () => dFocus?.dispose();
  }, [editor, isLoading, tabId, groupId]);

  // Restore view state (folds, cursor, selection, scrollTop, scrollLeft) once per file mount
  useEffect(() => {
    if (!editor || isLoading) return;
    const key = `${tabId}:${filePath}`;
    if (restoredRef.current === key) return;
    restoredRef.current = key;

    const allViewStates = useEditorViewStateStore.getState().viewStates;
    const tabVs = allViewStates[tabId];
    const pathVs = filePath && filePath !== tabId ? allViewStates[filePath] : undefined;
    const vs = tabVs || pathVs ? {
      ...(pathVs || {}),
      ...(tabVs || {}),
      cursorLine: tabVs?.cursorLine ?? pathVs?.cursorLine,
      cursorColumn: tabVs?.cursorColumn ?? pathVs?.cursorColumn,
      selection: tabVs?.selection ?? pathVs?.selection,
      scrollPos: tabVs?.scrollPos ?? pathVs?.scrollPos,
      scrollLeft: tabVs?.scrollLeft ?? pathVs?.scrollLeft,
      collapsedLines:
        Array.isArray(tabVs?.collapsedLines) && tabVs.collapsedLines.length > 0
          ? tabVs.collapsedLines
          : pathVs?.collapsedLines,
    } : undefined;

    const restoreFolds = settings['workbench.session.restoreEditorFolds'] !== false;
    const restoreCursor = settings['workbench.session.restoreEditorCursor'] !== false;
    const restoreScroll = settings['workbench.session.restoreEditorScroll'] !== false;

    const savedCollapsedLines = Array.isArray(vs?.collapsedLines)
      ? vs.collapsedLines.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1)
      : [];

    const hasSavedScroll =
      restoreScroll &&
      (typeof vs?.scrollPos === 'number' || typeof vs?.scrollLeft === 'number');
    const targetScrollTop = typeof vs?.scrollPos === 'number' ? Math.max(0, vs.scrollPos) : 0;
    const targetScrollLeft = typeof vs?.scrollLeft === 'number' ? Math.max(0, vs.scrollLeft) : 0;

    restoringViewRef.current = true;

    try {
      // Restore folds FIRST so projection line heights are accurate before scroll restoration
      if (restoreFolds && savedCollapsedLines.length > 0 && typeof editor.restoreViewState === 'function') {
        editor.restoreViewState({
          cursorState: [],
          contributionsState: {
            'editor.contrib.folding': { collapsedLines: savedCollapsedLines },
          },
        } as any);
      }

      if (restoreCursor) {
        const sel = vs?.selection;
        const hasValidSelection =
          sel &&
          typeof sel.startLineNumber === 'number' &&
          typeof sel.startColumn === 'number' &&
          typeof sel.endLineNumber === 'number' &&
          typeof sel.endColumn === 'number' &&
          (sel.startLineNumber !== sel.endLineNumber || sel.startColumn !== sel.endColumn);

        if (hasValidSelection) {
          editor.setSelection({
            startLineNumber: Math.max(1, sel.startLineNumber),
            startColumn: Math.max(1, sel.startColumn),
            endLineNumber: Math.max(1, sel.endLineNumber),
            endColumn: Math.max(1, sel.endColumn),
            selectionStartLineNumber: sel.selectionStartLineNumber,
            selectionStartColumn: sel.selectionStartColumn,
            positionLineNumber: sel.positionLineNumber,
            positionColumn: sel.positionColumn,
          });
        } else if (vs?.cursorLine != null) {
          editor.setPosition({
            lineNumber: Math.max(1, vs.cursorLine),
            column: Math.max(1, vs.cursorColumn ?? 1),
          });
        }
      }

      if (hasSavedScroll) {
        editor.setScrollPosition({
          scrollTop: targetScrollTop,
          scrollLeft: targetScrollLeft,
        });
      } else if (restoreCursor && vs?.cursorLine != null) {
        editor.revealPositionInCenter?.({
          lineNumber: Math.max(1, vs.cursorLine),
          column: Math.max(1, vs.cursorColumn ?? 1),
        });
      }
    } catch {
      /* ignore clamped positions */
    }

    try {
      savedVersionRef.current = editor.getAlternativeVersionId?.() ?? 0;
    } catch {
      savedVersionRef.current = 0;
    }

    // Re-apply scroll once layout settles (ResizeObserver / canvas sizing may clamp on frame 0)
    let cancelled = false;
    let raf1: number | null = null;
    let raf2: number | null = null;

    if (hasSavedScroll) {
      raf1 = requestAnimationFrame(() => {
        if (cancelled) return;
        try {
          editor.layout();
          editor.setScrollPosition({
            scrollTop: targetScrollTop,
            scrollLeft: targetScrollLeft,
          });
        } catch {
          /* ignore */
        }
        raf2 = requestAnimationFrame(() => {
          if (cancelled) return;
          try {
            editor.setScrollPosition({
              scrollTop: targetScrollTop,
              scrollLeft: targetScrollLeft,
            });
          } catch {
            /* ignore */
          }
          restoringViewRef.current = false;
        });
      });
    } else {
      raf1 = requestAnimationFrame(() => {
        restoringViewRef.current = false;
      });
    }

    return () => {
      cancelled = true;
      restoringViewRef.current = false;
      if (raf1 != null) cancelAnimationFrame(raf1);
      if (raf2 != null) cancelAnimationFrame(raf2);
    };
  }, [editor, tabId, filePath, isLoading]);

  // Consume pending jump-to-location navigation (from Problems panel, Search, Go-to-Definition)
  const pendingNavigation = useNavigationStore((s) => s.pendingNavigation);
  useEffect(() => {
    if (!editor || isLoading || !pendingNavigation) return;
    if (activeTabId !== tabId) return;
    if (groupId && activeGroupId !== groupId) return;
    const navKey = diagnosticPathMatchKey(pendingNavigation.path);
    const fileKey = diagnosticPathMatchKey(filePath);
    if (!navKey || !fileKey || navKey !== fileKey) return;

    const { line, column } = pendingNavigation;
    const targetPos = {
      lineNumber: Math.max(1, line || 1),
      column: Math.max(1, column || 1),
    };

    const rafId = requestAnimationFrame(() => {
      try {
        editor.layout();
        editor.setPosition(targetPos);
        editor.revealPositionInCenter(targetPos);
        editor.focus();
      } catch {
        /* ignore */
      }
      useNavigationStore.getState().clearNavigation();
    });

    return () => cancelAnimationFrame(rafId);
  }, [editor, isLoading, pendingNavigation, activeTabId, activeGroupId, groupId, tabId, filePath]);

  // Persist cursor, selection, scrollTop, scrollLeft, code folds & pinch-zoom fontSize
  useEffect(() => {
    if (!editor || isLoading) return;

    let scrollSaveTimer: ReturnType<typeof setTimeout> | null = null;
    let foldSaveTimer: ReturnType<typeof setTimeout> | null = null;
    let lastSavedFolds: number[] = readCollapsedLinesFromEditor(editor);

    const persistPatch = (patch: Record<string, unknown>, immediate = false) => {
      updateViewState(tabId, patch);
      if (filePath && filePath !== tabId) {
        updateViewState(filePath, patch);
      }
      if (immediate) {
        useEditorViewStateStore.getState().flushSaveToStorage();
      } else {
        useEditorViewStateStore.getState().scheduleSaveToStorage();
      }
    };

    const captureFoldsIfChanged = (immediate = false) => {
      if (restoringViewRef.current) return;
      const nextFolds = readCollapsedLinesFromEditor(editor);
      if (!sameNumberArray(nextFolds, lastSavedFolds)) {
        lastSavedFolds = nextFolds;
        persistPatch({ collapsedLines: nextFolds }, immediate);
      }
    };

    const scheduleFoldCapture = () => {
      if (restoringViewRef.current) return;
      if (foldSaveTimer) clearTimeout(foldSaveTimer);
      foldSaveTimer = setTimeout(() => {
        foldSaveTimer = null;
        captureFoldsIfChanged(false);
      }, 160);
    };

    const captureScroll = (immediate = false) => {
      if (scrollSaveTimer) {
        clearTimeout(scrollSaveTimer);
        scrollSaveTimer = null;
      }
      if (restoringViewRef.current) return;
      const scrollTop = Math.max(0, Math.round(editor.getScrollTop()));
      const scrollLeft = Math.max(0, Math.round(editor.getScrollLeft()));
      const collapsedLines = readCollapsedLinesFromEditor(editor);
      lastSavedFolds = collapsedLines;
      persistPatch({ scrollPos: scrollTop, scrollLeft, collapsedLines }, immediate);
    };

    const captureCursorAndSelection = (immediate = false) => {
      if (restoringViewRef.current) return;
      if (scrollSaveTimer) {
        clearTimeout(scrollSaveTimer);
        scrollSaveTimer = null;
      }
      const pos = editor.getPosition();
      const sel = editor.getSelection?.();
      const scrollTop = Math.max(0, Math.round(editor.getScrollTop()));
      const scrollLeft = Math.max(0, Math.round(editor.getScrollLeft()));
      const collapsedLines = readCollapsedLinesFromEditor(editor);
      lastSavedFolds = collapsedLines;
      const selectionSnapshot = sel
        ? {
            startLineNumber: sel.startLineNumber,
            startColumn: sel.startColumn,
            endLineNumber: sel.endLineNumber,
            endColumn: sel.endColumn,
            selectionStartLineNumber: sel.selectionStartLineNumber,
            selectionStartColumn: sel.selectionStartColumn,
            positionLineNumber: sel.positionLineNumber,
            positionColumn: sel.positionColumn,
          }
        : undefined;
      persistPatch(
        {
          cursorLine: pos.lineNumber,
          cursorColumn: pos.column,
          selection: selectionSnapshot,
          scrollPos: scrollTop,
          scrollLeft,
          collapsedLines,
        },
        immediate,
      );
    };

    const flushCurrentViewState = () => {
      if (restoringViewRef.current) return;
      captureCursorAndSelection(true);
      if (isUntitledPath(filePath)) {
        try {
          const val = editor.getValue();
          if (val.length > 0) {
            const ws = getCanonicalWorkspacePath();
            updateViewState(tabId, { content: val, isDirty: true, lastModifiedAt: Date.now() });
            useEditorViewStateStore.getState().flushSaveToStorage();
            void saveFileBackup(ws, filePath, val);
          }
        } catch {
          /* ignore */
        }
      }
    };

    const dCursor = editor.onDidChangeCursorPosition(() => captureCursorAndSelection(false));
    const dSelection = editor.onDidChangeCursorSelection?.(() => captureCursorAndSelection(false));
    const dScroll = editor.onDidScrollChange(() => {
      if (restoringViewRef.current) return;
      if (scrollSaveTimer) clearTimeout(scrollSaveTimer);
      scrollSaveTimer = setTimeout(() => captureScroll(false), 140);
    });
    const dConfig = editor.onDidChangeConfiguration?.((patch) => {
      if (syncingOptionsRef.current) return;
      if (isValidZoomFontSize(patch?.fontSize)) {
        persistPatch({ zoomFontSize: patch.fontSize });
      }
    });
    const dBlur = editor.onDidBlurEditorText?.(() => captureFoldsIfChanged(false));

    const domNode = editor.getDomNode?.();
    domNode?.addEventListener('pointerup', scheduleFoldCapture, { passive: true });
    domNode?.addEventListener('keyup', scheduleFoldCapture, { passive: true });

    const onHide = () => {
      if (document.visibilityState === 'hidden') flushCurrentViewState();
    };
    const onPageHide = () => flushCurrentViewState();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);

    let disposedPersist = false;
    let appBgSub: { remove?: () => Promise<void> | void } | null = null;
    try {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive && !disposedPersist) flushCurrentViewState();
      })
        .then((handle) => {
          if (disposedPersist) {
            void handle.remove?.();
          } else {
            appBgSub = handle;
          }
        })
        .catch(() => {});
    } catch {
      /* ignore when Capacitor plugin unavailable */
    }

    return () => {
      disposedPersist = true;
      void appBgSub?.remove?.();
      dCursor.dispose();
      dSelection?.dispose();
      dScroll.dispose();
      dConfig?.dispose();
      dBlur?.dispose();
      domNode?.removeEventListener('pointerup', scheduleFoldCapture);
      domNode?.removeEventListener('keyup', scheduleFoldCapture);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      if (scrollSaveTimer) {
        clearTimeout(scrollSaveTimer);
        scrollSaveTimer = null;
      }
      if (foldSaveTimer) {
        clearTimeout(foldSaveTimer);
        foldSaveTimer = null;
      }
      if (!restoringViewRef.current) {
        try {
          const pos = editor.getPosition();
          const sel = editor.getSelection?.();
          const scrollTop = Math.max(0, Math.round(editor.getScrollTop()));
          const scrollLeft = Math.max(0, Math.round(editor.getScrollLeft()));
          const collapsedLines = readCollapsedLinesFromEditor(editor);
          const selectionSnapshot = sel
            ? {
                startLineNumber: sel.startLineNumber,
                startColumn: sel.startColumn,
                endLineNumber: sel.endLineNumber,
                endColumn: sel.endColumn,
                selectionStartLineNumber: sel.selectionStartLineNumber,
                selectionStartColumn: sel.selectionStartColumn,
                positionLineNumber: sel.positionLineNumber,
                positionColumn: sel.positionColumn,
              }
            : undefined;
          persistPatch(
            {
              cursorLine: pos.lineNumber,
              cursorColumn: pos.column,
              ...(selectionSnapshot ? { selection: selectionSnapshot } : {}),
              scrollPos: scrollTop,
              scrollLeft,
              collapsedLines,
            },
            true,
          );
        } catch {
          /* editor may already be disposing */
        }
      }
    };
  }, [editor, tabId, filePath, isLoading, updateViewState]);

  // Settings + locale -> full MonoEditorOptions via updateOptions (+ per-tab readOnly & preserved zoom)
  useEffect(() => {
    if (!editor || isLoading) return;
    const effective = {
      ...getEffectiveSettingsForLanguage(
        settings as Record<string, any>,
        editor.getLanguageId?.(),
      ),
    };

    const nextSettingsFontSize = settings['editor.fontSize'];
    const settingsFontSizeChanged = nextSettingsFontSize !== prevSettingsFontSizeRef.current;
    prevSettingsFontSizeRef.current = nextSettingsFontSize;

    if (settingsFontSizeChanged) {
      // User explicitly changed editor.fontSize in Settings — reset per-tab pinch zoom override
      const vs = useEditorViewStateStore.getState().viewStates[tabId];
      if (vs?.zoomFontSize !== undefined) {
        updateViewState(tabId, { zoomFontSize: undefined });
        if (filePath && filePath !== tabId) {
          updateViewState(filePath, { zoomFontSize: undefined });
        }
        useEditorViewStateStore.getState().scheduleSaveToStorage();
      }
    } else if (settings['workbench.session.restoreEditorZoom'] !== false) {
      const storeStates = useEditorViewStateStore.getState().viewStates;
      const savedZoom = storeStates[tabId]?.zoomFontSize ?? storeStates[filePath]?.zoomFontSize;
      if (isValidZoomFontSize(savedZoom)) {
        effective['editor.fontSize'] = savedZoom;
      }
    }

    const patch = buildMonoEditorOptions(effective);
    syncingOptionsRef.current = true;
    try {
      editor.updateOptions({
        ...patch,
        readOnly: Boolean(patch.readOnly) || Boolean(tabReadOnly),
      });
    } finally {
      syncingOptionsRef.current = false;
    }
  }, [editor, isLoading, settings, tabReadOnly, localeKey, tabId, filePath, updateViewState]);

  // Workbench theme id -> mono
  useEffect(() => {
    if (!editor || isLoading) return;
    registerBuiltinThemes();
    const themeId =
      (settings['workbench.theme'] as string) ||
      (settings['workbench.colorTheme'] as string) ||
      monoThemeService.getActiveThemeId();
    try {
      if (monoThemeService.getTheme(themeId)) {
        monoThemeService.setTheme(themeId);
      }
      editor.setTheme(themeId);
    } catch {
      /* ignore */
    }
  }, [editor, isLoading, settings['workbench.theme'], settings['workbench.colorTheme']]);

  // Dirty flag + Hot-Exit backup + ALL Auto Save modes (off, afterDelay, onFocusChange, onWindowChange)
  const autoSaveMode = String(settings['files.autoSave'] ?? 'off');
  const autoSaveDelay = Math.max(0, Number(settings['files.autoSaveDelay'] ?? 1000) || 0);
  const maxBackupLimit = Math.max(1, Number(settings['files.maxDirtyBackupLimit'] ?? 20) || 20);

  useEffect(() => {
    if (!editor || isLoading) return;

    let mounted = true;
    let delayTimer: ReturnType<typeof setTimeout> | null = null;
    let backupTimer: ReturnType<typeof setTimeout> | null = null;

    const isDirtyNow = (): boolean => {
      if (useExternalConflictStore.getState().conflicts[tabId]) return true;
      const alt = editor.getAlternativeVersionId?.() ?? 0;
      if (alt === savedVersionRef.current) return false;
      if (
        hasCleanContentFingerprint(tabId) &&
        matchesCleanContentFingerprint(tabId, editor.getValue())
      ) {
        return false;
      }
      return Boolean(useEditorViewStateStore.getState().viewStates[tabId]?.isDirty);
    };

    const triggerAutoSave = () => {
      if (!mounted || tabReadOnly) return;
      if (isUntitledPath(filePath) || isInternalPath(filePath)) return;
      if (!isDirtyNow()) return;
      void saveTabById(tabId, { isAutoSave: true });
    };

    const syncDirtyAndSchedule = () => {
      const alt = editor.getAlternativeVersionId?.() ?? 0;
      const hasExternalConflict = Boolean(useExternalConflictStore.getState().conflicts[tabId]);
      const matchesClean =
        !hasExternalConflict &&
        hasCleanContentFingerprint(tabId) &&
        matchesCleanContentFingerprint(tabId, editor.getValue());
      const dirty = hasExternalConflict || (alt !== savedVersionRef.current && !matchesClean);

      if (!dirty && !hasExternalConflict) {
        savedVersionRef.current = alt;
      }
      updateViewState(tabId, { isDirty: dirty });

      const workspacePath = getCanonicalWorkspacePath();
      if (dirty && !isInternalPath(filePath)) {
        projectAnalyticsService.recordCodingEdit(filePath, workspacePath);
      }

      // Hot-exit backup maintenance
      if (backupTimer) {
        clearTimeout(backupTimer);
        backupTimer = null;
      }
      if (dirty && !isInternalPath(filePath)) {
        backupTimer = setTimeout(async () => {
          backupTimer = null;
          if (!mounted) return;
          // Double-check dirty state right before writing backup so rapid Ctrl+S never resurrects .bak
          if (!isDirtyNow()) return;
          try {
            const ws = getCanonicalWorkspacePath();
            const activeBackups = await getBackupFilesList(ws);
            const fName = await getFileSafeName(filePath);
            const currentSafeName = `${fName}.bak`;
            if (activeBackups.length >= maxBackupLimit && !activeBackups.includes(currentSafeName)) {
              return;
            }
            await saveFileBackup(ws, filePath, editor.getValue());
          } catch {
            /* non-fatal */
          }
        }, 800);
      } else if (!dirty) {
        void deleteFileBackup(workspacePath, filePath);
        const tabWs = useTabStore.getState().currentWorkspacePath;
        if (tabWs !== workspacePath) {
          void deleteFileBackup(tabWs, filePath);
        }
      }

      // Auto Save: afterDelay
      if (delayTimer) {
        clearTimeout(delayTimer);
        delayTimer = null;
      }
      if (dirty && autoSaveMode === 'afterDelay' && !tabReadOnly) {
        delayTimer = setTimeout(() => {
          delayTimer = null;
          triggerAutoSave();
        }, autoSaveDelay);
      }
    };

    const subContent = editor.onDidChangeModelContent(syncDirtyAndSchedule);

    // Auto Save: onFocusChange (editor text blur)
    const subBlur = editor.onDidBlurEditorText?.(() => {
      if (autoSaveMode === 'onFocusChange') {
        triggerAutoSave();
      }
    });

    // Auto Save: onWindowChange (window blur / visibility hidden / mobile app background)
    const onWindowBlur = () => {
      if (autoSaveMode === 'onWindowChange') {
        triggerAutoSave();
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && autoSaveMode === 'onWindowChange') {
        triggerAutoSave();
      }
    };
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);

    let appStateSub: { remove?: () => Promise<void> | void } | null = null;
    if (autoSaveMode === 'onWindowChange') {
      CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) triggerAutoSave();
      })
        .then((handle) => {
          if (!mounted) {
            void handle.remove?.();
          } else {
            appStateSub = handle;
          }
        })
        .catch(() => {});
    }

    const onSaved = (e: Event) => {
      const detail = (e as CustomEvent<{ editor?: IMonoEditor | null; tabId?: string; alt?: number }>).detail;
      if (!detail) return;
      if (detail.editor === editor || detail.tabId === tabId) {
        if (delayTimer) {
          clearTimeout(delayTimer);
          delayTimer = null;
        }
        if (backupTimer) {
          clearTimeout(backupTimer);
          backupTimer = null;
        }
        savedVersionRef.current = detail.alt ?? editor.getAlternativeVersionId?.() ?? 0;
        updateViewState(tabId, { isDirty: false });
      }
    };
    window.addEventListener('mono:editor-saved', onSaved);

    return () => {
      mounted = false;
      subContent.dispose();
      subBlur?.dispose();
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('mono:editor-saved', onSaved);
      void appStateSub?.remove?.();
      if (delayTimer) clearTimeout(delayTimer);
      if (backupTimer) clearTimeout(backupTimer);
    };
  }, [
    editor,
    isLoading,
    tabId,
    filePath,
    tabReadOnly,
    autoSaveMode,
    autoSaveDelay,
    maxBackupLimit,
    updateViewState,
  ]);

  // Auto Save: onFocusChange when switching away from this tab
  useEffect(() => {
    const prev = prevActiveTabRef.current;
    prevActiveTabRef.current = activeTabId;
    if (
      prev === tabId &&
      activeTabId !== tabId &&
      autoSaveMode === 'onFocusChange' &&
      !tabReadOnly &&
      !isUntitledPath(filePath) &&
      !isInternalPath(filePath)
    ) {
      if (useEditorViewStateStore.getState().viewStates[tabId]?.isDirty) {
        void saveTabById(tabId, { isAutoSave: true });
      }
    }
  }, [activeTabId, tabId, filePath, autoSaveMode, tabReadOnly]);
}

/** Call after successful save to reset dirty baseline */
export function markMonoEditorSaved(
  editor: IMonoEditor | null,
  tabId: string,
  savedText?: string,
): void {
  if (savedText !== undefined) {
    setCleanContentFingerprint(tabId, savedText);
  } else if (editor) {
    setCleanContentFingerprint(tabId, editor.getValue());
  }
  if (!editor) {
    useEditorViewStateStore.getState().updateViewState(tabId, { isDirty: false });
    return;
  }
  const alt = editor.getAlternativeVersionId?.() ?? 0;
  useEditorViewStateStore.getState().updateViewState(tabId, { isDirty: false });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('mono:editor-saved', { detail: { editor, tabId, alt } }));
  }
}
