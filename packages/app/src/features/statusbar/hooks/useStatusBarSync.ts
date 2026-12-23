// src/features/statusbar/hooks/useStatusBarSync.ts

import { useEffect } from 'react';
import type { IMonoEditor, IMarker } from '@monostudio/editor';
import * as monaco from '@/core/mono';

import { useStatusBarStore } from '../store/statusBarStore';
import { useTabStore } from '@/store/tabStore';
import { usePaletteStore } from '@/store/paletteStore';
import { useQuickKeyboardStore } from '@/store/quickKeyboardStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useProblemsStore } from '@/features/termis/components/problems/store/problemsStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { useTermisStore } from '@/features/termis/store/termisStore';

import { handleLanguageClick } from '../items/language';
import { handleEncodingClick, getFileEncodingLabel } from '../items/encoding';
import { handleIndentClick } from '../items/indent';
import { handleEOLClick } from '../items/eol';
import { formatNumber, t, useLocale } from '@/core/l10n';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useProcessRegistryStore } from '@/core/processes/processRegistryStore';

function openProblemsPanel() {
  try {
    if (typeof (commands as any).executeCommand === 'function' && commands.hasCommand('termis.open.problems')) {
      void (commands as any).executeCommand('termis.open.problems');
      return;
    }
    useTabStore.getState().addTab({
      id: 'terminal-main',
      type: 'termis',
      title: 'Termis',
      icon: 'terminal',
    } as any);
    useTermisStore.getState().setActiveView('problems');
  } catch (e) {
    console.warn('[statusBar] openProblemsPanel failed', e);
  }
}

function formatCursorLabel(editor: IMonoEditor): string {
  const pos = editor.getPosition?.() ?? { lineNumber: 1, column: 1 };
  const model = editor.getModel?.();
  const selections = editor.getSelections?.() ?? [];

  if (selections.length > 1) {
    let totalSelected = 0;
    if (model?.getValueInRange) {
      for (const s of selections) {
        if (s.startLineNumber !== s.endLineNumber || s.startColumn !== s.endColumn) {
          totalSelected += model.getValueInRange(s).length;
        }
      }
    }
    return totalSelected > 0
      ? t('{0} selections ({1} selected)', selections.length, totalSelected)
      : t('{0} cursors', selections.length);
  }

  const sel = editor.getSelection?.();
  let selectedCount = 0;
  if (sel && model?.getValueInRange) {
    const nonEmpty =
      sel.startLineNumber !== sel.endLineNumber || sel.startColumn !== sel.endColumn;
    if (nonEmpty) {
      const startLine = Math.min(sel.startLineNumber, sel.endLineNumber);
      const endLine = Math.max(sel.startLineNumber, sel.endLineNumber);
      const startCol =
        sel.startLineNumber < sel.endLineNumber
          ? sel.startColumn
          : sel.startLineNumber > sel.endLineNumber
            ? sel.endColumn
            : Math.min(sel.startColumn, sel.endColumn);
      const endCol =
        sel.startLineNumber < sel.endLineNumber
          ? sel.endColumn
          : sel.startLineNumber > sel.endLineNumber
            ? sel.startColumn
            : Math.max(sel.startColumn, sel.endColumn);
      selectedCount = model.getValueInRange({
        startLineNumber: startLine,
        startColumn: startCol,
        endLineNumber: endLine,
        endColumn: endCol,
      }).length;
    }
  }

  const base = t('Ln {0}, Col {1}', pos.lineNumber, pos.column);
  return selectedCount > 0 ? t('Ln {0}, Col {1} ({2} selected)', pos.lineNumber, pos.column, selectedCount) : base;
}

function collectNonLspEditorMarkers(editor: IMonoEditor): IMarker[] {
  const seen = new Set<string>();
  const out: IMarker[] = [];
  const pushAll = (list: readonly IMarker[] | undefined, fallbackResource?: any) => {
    if (!list) return;
    for (const m of list) {
      const owner = m.owner || '';
      if (owner === 'lsp' || owner.startsWith('lsp:')) continue;
      const resource = m.resource ?? fallbackResource;
      const resStr = typeof resource === 'string' ? resource : resource?.toString?.() ?? resource?.path ?? '';
      const key = `${resStr}|${owner}|${m.startLineNumber}:${m.startColumn}-${m.endLineNumber}:${m.endColumn}|${m.severity}|${m.message}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(m.resource ? m : { ...m, resource });
      }
    }
  };
  try {
    const list = editor.getModelMarkers?.() ?? [];
    const uri = (editor.getModel?.() as any)?.uri;
    pushAll(list, uri);
  } catch { /* ignore */ }
  try {
    pushAll(monaco.editor.getModelMarkers({}) as IMarker[]);
  } catch { /* ignore */ }
  return out;
}

export function useStatusBarSync(editor: IMonoEditor | null, activeTabId?: string | null) {
  const { registerItem, updateItem, removeItem } = useStatusBarStore.getState();
  const localeKey = useLocale();
  const showStatusBarRam = useSettingsStore(
    (s) => s.settings?.['mscode.processes.showStatusBarRam'] === true,
  );
  const showLspToggle = useSettingsStore(
    (s) => s.settings?.['lsp.statusBar.showToggle'] === true,
  );
  const lspMasterEnabled = useSettingsStore(
    (s) => s.settings?.['lsp.enabled'] !== false,
  );
  const totalAppRamMB = useProcessRegistryStore((s) => s.systemSummary.totalAppRamMB);
  const lowMemory = useProcessRegistryStore((s) => s.systemSummary.lowMemory);

  useEffect(() => {
    registerItem({
      id: 'notif-bell',
      alignment: 'right',
      priority: 1000,
      pinned: true,
      icon: 'bell',
      tooltip: t('Notifications'),
      onClick: () => useNotificationStore.getState().toggleCenter(),
      style: { padding: '0 9px' },
    });

    registerItem({
      id: 'quick-keyboard',
      alignment: 'right',
      priority: 45,
      icon: 'keyboard',
      tooltip: t('Toggle Action Bar'),
      onClick: () => useQuickKeyboardStore.getState().toggleVisibility(),
    });

    const editorCondition = "activeTabType == 'code'";

    registerItem({
      id: 'problems',
      alignment: 'left',
      priority: 10000,
      label: `${formatNumber(0)} ${formatNumber(0)}`,
      segments: [
        { icon: 'error', label: formatNumber(0), className: 'ms-statusbar-error' },
        { icon: 'warning', label: formatNumber(0), className: 'ms-statusbar-warning' },
      ],
      className: 'ms-statusbar-problems',
      tooltip: t('Show Problems'),
      onClick: openProblemsPanel,
      when: editorCondition,
    });
    registerItem({
      id: 'cursor-pos',
      alignment: 'right',
      priority: 100,
      label: t('Ln {0}, Col {1}', 1, 1),
      tooltip: t('Go to Line/Column'),
      when: editorCondition,
    });
    registerItem({
      id: 'indent',
      alignment: 'right',
      priority: 80,
      label: t('Spc: {0}', 2),
      tooltip: t('Select Indentation'),
      when: editorCondition,
    });
    registerItem({
      id: 'encoding',
      alignment: 'right',
      priority: 70,
      label: 'UTF-8',
      tooltip: t('Select Encoding'),
      when: editorCondition,
    });
    registerItem({
      id: 'eol',
      alignment: 'right',
      priority: 60,
      label: 'LF',
      tooltip: t('Select End of Line Sequence'),
      when: editorCondition,
    });
    registerItem({
      id: 'lang-mode',
      alignment: 'right',
      priority: 50,
      label: 'plaintext',
      tooltip: t('Select Language Mode'),
      when: editorCondition,
    });
  }, [registerItem, localeKey]);

  useEffect(() => {
    if (!editor) return;

    const syncData = () => {
      const model = editor.getModel?.();
      const tabId = activeTabId || useTabStore.getState().activeTabId || '';
      if (!model) return;

      const pos = editor.getPosition?.() ?? { lineNumber: 1, column: 1 };
      const opts = model.getOptions?.() ?? { tabSize: 2, insertSpaces: true };
      const langId = editor.getLanguageId?.() || model.getLanguageId?.() || 'plaintext';
      const eol = model.getEOL?.() === '\r\n' ? 'CRLF' : 'LF';

      updateItem('cursor-pos', {
        label: formatCursorLabel(editor),
        onClick: () => {
          const curPos = editor.getPosition?.();
          usePaletteStore.setState({
            isOpen: true,
            isQuickPick: false,
            query: `:${curPos?.lineNumber ?? 1}`,
          });
        },
      });

      updateItem('lang-mode', {
        label: langId,
        onClick: () => handleLanguageClick(editor as any),
      });
      updateItem('eol', {
        label: eol,
        onClick: () => handleEOLClick(editor as any),
      });
      updateItem('indent', {
        label: t(opts.insertSpaces ? 'Spc: {0}' : 'Tab: {0}', opts.tabSize),
        onClick: () => handleIndentClick(editor as any),
      });
      updateItem('encoding', {
        label: getFileEncodingLabel(tabId),
        onClick: () => handleEncodingClick(editor as any),
      });

      if (tabId) {
        useEditorViewStateStore.getState().updateViewState(tabId, {
          cursorLine: pos.lineNumber,
          cursorColumn: pos.column,
          languageId: langId,
          tabSize: opts.tabSize,
          insertSpaces: opts.insertSpaces,
        });
      }
    };

    const updateStatusBarCounts = (allMarkers: readonly monaco.editor.IMarker[]) => {
      let errCount = 0;
      let warnCount = 0;
      for (const m of allMarkers) {
        if (m.severity === monaco.MarkerSeverity.Error) errCount++;
        else if (m.severity === monaco.MarkerSeverity.Warning) warnCount++;
      }
      const errStr = formatNumber(errCount);
      const warnStr = formatNumber(warnCount);
      updateItem('problems', {
        label: `${errStr} ${warnStr}`,
        segments: [
          { icon: 'error', label: errStr, className: 'ms-statusbar-error' },
          { icon: 'warning', label: warnStr, className: 'ms-statusbar-warning' },
        ],
        onClick: openProblemsPanel,
      });
    };

    const syncMarkers = () => {
      const nonLsp = collectNonLspEditorMarkers(editor);
      useProblemsStore.getState().syncEditorMarkers(nonLsp as any);
      updateStatusBarCounts(useProblemsStore.getState().markers);
    };

    const unsubProblems = useProblemsStore.subscribe((state) => {
      updateStatusBarCounts(state.markers);
    });

    const listeners = [
      editor.onDidChangeCursorPosition?.(syncData),
      editor.onDidChangeCursorSelection?.(syncData),
      editor.onDidChangeModelLanguage?.(syncData),
      editor.onDidChangeModel?.(syncData),
      editor.onDidChangeModelOptions?.(syncData),
      editor.onDidChangeConfiguration?.(syncData),
      editor.onDidFocusEditorText?.(syncData),
      editor.onDidChangeMarkers?.(syncMarkers),
      monaco.editor.onDidChangeMarkers?.(syncMarkers),
    ].filter(Boolean);

    syncData();
    syncMarkers();

    return () => {
      unsubProblems();
      for (const l of listeners) {
        try {
          l?.dispose();
        } catch { /* ignore */ }
      }
    };
  }, [editor, activeTabId, updateItem, localeKey]);

  // Also keep problem counts synced when no code editor is active (e.g. while viewing Termis)
  useEffect(() => {
    if (editor) return;
    const syncCounts = (allMarkers: readonly monaco.editor.IMarker[]) => {
      let errCount = 0;
      let warnCount = 0;
      for (const m of allMarkers) {
        if (m.severity === monaco.MarkerSeverity.Error) errCount++;
        else if (m.severity === monaco.MarkerSeverity.Warning) warnCount++;
      }
      const errStr = formatNumber(errCount);
      const warnStr = formatNumber(warnCount);
      updateItem('problems', {
        label: `${errStr} ${warnStr}`,
        segments: [
          { icon: 'error', label: errStr, className: 'ms-statusbar-error' },
          { icon: 'warning', label: warnStr, className: 'ms-statusbar-warning' },
        ],
        onClick: openProblemsPanel,
      });
    };
    syncCounts(useProblemsStore.getState().markers);
    return useProblemsStore.subscribe((state) => syncCounts(state.markers));
  }, [editor, updateItem, localeKey]);

  // Optional ~App RAM item in Status Bar (mscode.processes.showStatusBarRam)
  useEffect(() => {
    if (!showStatusBarRam) {
      removeItem('process-ram');
      return;
    }
    const ramMb = Math.max(0, Math.round(totalAppRamMB || 0));
    const existing = useStatusBarStore.getState().items['process-ram'];
    const payload = {
      id: 'process-ram',
      alignment: 'right' as const,
      priority: 40,
      icon: 'server-process',
      label: `~${formatNumber(ramMb)} MB`,
      color: lowMemory ? 'var(--ms-warning, #cca700)' : undefined,
      tooltip: t('~Total App RAM — Tap to open Process Manager'),
      onClick: () => {
        void commands.executeCommand('mscode.processManager.open');
      },
    };
    if (existing) {
      updateItem('process-ram', payload);
    } else {
      registerItem(payload);
    }
  }, [showStatusBarRam, totalAppRamMB, lowMemory, localeKey, registerItem, updateItem, removeItem]);

  // Optional one-tap LSP master toggle in Status Bar (lsp.statusBar.showToggle)
  useEffect(() => {
    if (!showLspToggle) {
      removeItem('lsp-master');
      return;
    }
    const existing = useStatusBarStore.getState().items['lsp-master'];
    const payload = {
      id: 'lsp-master',
      alignment: 'right' as const,
      priority: 48,
      icon: lspMasterEnabled ? 'zap' : 'circle-slash',
      label: lspMasterEnabled ? 'LSP' : 'LSP Off',
      tooltip: lspMasterEnabled
        ? t('Language Servers: On (click to turn off)')
        : t('Language Servers: Off (click to turn on)'),
      style: lspMasterEnabled ? undefined : { opacity: 0.65 },
      onClick: () => {
        void commands.executeCommand('lsp.toggle');
      },
    };
    if (existing) {
      updateItem('lsp-master', payload);
    } else {
      registerItem(payload);
    }
  }, [showLspToggle, lspMasterEnabled, localeKey, registerItem, updateItem, removeItem]);
}
