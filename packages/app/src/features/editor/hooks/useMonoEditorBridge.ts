/**
 * Mono editor lifecycle / view-state / settings / multi-mode Auto Save / hot-exit backup bridge.
 */
import { useEffect, useRef } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import type { IMonoEditor } from '@mono/editor';
import { monoThemeService, registerBuiltinThemes } from '@mono/editor';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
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

export interface UseMonoEditorBridgeParams {
  editor: IMonoEditor | null;
  tabId: string;
  filePath: string;
  settings: Record<string, unknown>;
  isLoading: boolean;
  tabReadOnly?: boolean;
}

/**
 * - Restore cursor / scroll from view state
 * - Persist cursor / scroll on change
 * - Apply ALL editor.* settings via buildMonoEditorOptions -> updateOptions (+ per-tab readOnly)
 * - Sync workbench theme -> monoThemeService
 * - Register active editor for commands
 * - Dirty version tracking (alternativeVersionId)
 * - Full multi-mode Auto Save (off | afterDelay | onFocusChange | onWindowChange) + hot-exit backup
 */
export function useMonoEditorBridge({
  editor,
  tabId,
  filePath,
  settings,
  isLoading,
  tabReadOnly = false,
}: UseMonoEditorBridgeParams): void {
  const updateViewState = useEditorViewStateStore((s) => s.updateViewState);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const localeKey = useLocale();
  const savedVersionRef = useRef<number>(0);
  const restoredRef = useRef<string | null>(null);
  const prevActiveTabRef = useRef<string | null>(activeTabId);

  // Active editor + focus
  useEffect(() => {
    if (!editor || isLoading) return;
    try {
      commands.setActiveEditor?.(editor as any);
    } catch {
      /* ignore */
    }
    const dFocus = editor.onDidFocusEditorText?.(() => {
      try {
        commands.setActiveEditor?.(editor as any);
        import('@/features/editor/store/activeEditorStore').then(({ useActiveEditorStore }) => {
          useActiveEditorStore.getState().setActiveEditor(editor, tabId);
        });
      } catch {
        /* ignore */
      }
    });
    return () => dFocus?.dispose();
  }, [editor, isLoading, tabId]);

  // Restore view state once per file mount
  useEffect(() => {
    if (!editor || isLoading) return;
    const key = `${tabId}:${filePath}`;
    if (restoredRef.current === key) return;
    restoredRef.current = key;

    const vs =
      useEditorViewStateStore.getState().viewStates[tabId] ??
      useEditorViewStateStore.getState().viewStates[filePath];

    if (vs?.cursorLine != null) {
      editor.setPosition({
        lineNumber: vs.cursorLine,
        column: vs.cursorColumn ?? 1,
      });
      editor.revealPositionInCenter?.({
        lineNumber: vs.cursorLine,
        column: vs.cursorColumn ?? 1,
      });
    }
    if (typeof vs?.scrollPos === 'number') {
      editor.setScrollTop(vs.scrollPos);
    }

    try {
      savedVersionRef.current = editor.getAlternativeVersionId?.() ?? 0;
    } catch {
      savedVersionRef.current = 0;
    }
  }, [editor, tabId, filePath, isLoading]);

  // Consume pending jump-to-location navigation (from Problems panel, Search, Go-to-Definition)
  const pendingNavigation = useNavigationStore((s) => s.pendingNavigation);
  useEffect(() => {
    if (!editor || isLoading || !pendingNavigation) return;
    if (activeTabId !== tabId) return;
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
      } catch { /* ignore */ }
      useNavigationStore.getState().clearNavigation();
    });

    return () => cancelAnimationFrame(rafId);
  }, [editor, isLoading, pendingNavigation, activeTabId, tabId, filePath]);

  // Persist cursor + scroll (debounce high-frequency scroll writes to keep 60-120fps smooth)
  useEffect(() => {
    if (!editor || isLoading) return;

    let scrollSaveTimer: ReturnType<typeof setTimeout> | null = null;
    const flushScroll = () => {
      if (scrollSaveTimer) {
        clearTimeout(scrollSaveTimer);
        scrollSaveTimer = null;
      }
      const scrollTop = editor.getScrollTop();
      updateViewState(tabId, { scrollPos: scrollTop });
      updateViewState(filePath, { scrollPos: scrollTop });
    };

    const saveCursor = () => {
      if (scrollSaveTimer) {
        clearTimeout(scrollSaveTimer);
        scrollSaveTimer = null;
      }
      const pos = editor.getPosition();
      const scrollTop = editor.getScrollTop();
      updateViewState(tabId, {
        cursorLine: pos.lineNumber,
        cursorColumn: pos.column,
        scrollPos: scrollTop,
      });
      updateViewState(filePath, {
        cursorLine: pos.lineNumber,
        cursorColumn: pos.column,
        scrollPos: scrollTop,
      });
    };

    const d1 = editor.onDidChangeCursorPosition(() => saveCursor());
    const d2 = editor.onDidScrollChange(() => {
      if (scrollSaveTimer) clearTimeout(scrollSaveTimer);
      scrollSaveTimer = setTimeout(flushScroll, 180);
    });
    return () => {
      d1.dispose();
      d2.dispose();
      if (scrollSaveTimer) flushScroll();
    };
  }, [editor, tabId, filePath, isLoading, updateViewState]);

  // Settings + locale -> full MonoEditorOptions via updateOptions (+ per-tab readOnly lock)
  useEffect(() => {
    if (!editor || isLoading) return;
    const effective = getEffectiveSettingsForLanguage(
      settings as Record<string, any>,
      editor.getLanguageId?.(),
    );
    const patch = buildMonoEditorOptions(effective);
    editor.updateOptions({
      ...patch,
      readOnly: Boolean(patch.readOnly) || Boolean(tabReadOnly),
    });
  }, [editor, isLoading, settings, tabReadOnly, localeKey]);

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

      const workspacePath = useTabStore.getState().currentWorkspacePath;
      if (dirty && !isInternalPath(filePath)) {
        projectAnalyticsService.recordCodingEdit(filePath, workspacePath);
      }

      // Hot-exit backup maintenance
      if (backupTimer) clearTimeout(backupTimer);
      if (dirty && !isInternalPath(filePath)) {
        backupTimer = setTimeout(async () => {
          if (!mounted) return;
          try {
            const activeBackups = await getBackupFilesList(workspacePath);
            const fName = await getFileSafeName(filePath);
            const currentSafeName = `${fName}.bak`;
            if (activeBackups.length >= maxBackupLimit && !activeBackups.includes(currentSafeName)) {
              return;
            }
            await saveFileBackup(workspacePath, filePath, editor.getValue());
          } catch {
            /* non-fatal */
          }
        }, 800);
      } else if (!dirty) {
        void deleteFileBackup(workspacePath, filePath);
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
