// src/features/termis/components/output/components/OutputPanel.tsx
//
// Uses MemoryCodeEditor (patched Mono Editor) in read-only mode.
// Optimized for large background logs: stable editor instance, lazy channel
// hydration, wordWrap off by default (toggleable), and debounced log filtering.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { editor as monoEditor, Uri, type IStandaloneTextModel } from '@monostudio/editor';
import type * as Monaco from '@/core/mono';
import { MemoryCodeEditor } from '@/features/editor/MemoryCodeEditor';
import {
  useOutputStore,
  getOrCreateModel,
  getChannelText,
  retainOutputChannelViewer,
  subscribeChannelUpdates,
} from '../store/outputStore';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Select } from '@/ui/components/Select/Select';
import { InputBox } from '@/ui/components/InputBox/InputBox';
import { rectToMenuAnchor, useMenuStore } from '@/store/menuStore';
import { ensureLogLanguageRegistered } from '../utils/logTokensProvider';
import { t, useLocale } from '@/core/l10n';
import './OutputPanel.css';

ensureLogLanguageRegistered();

const FILTER_MODEL_URI = Uri.parse('output://filtered-preview');

function getOrCreateFilterModel(): IStandaloneTextModel {
  return (
    monoEditor.getModel(FILTER_MODEL_URI) ??
    monoEditor.createModel('', 'log', FILTER_MODEL_URI)
  );
}

export const OutputPanel: React.FC = () => {
  useLocale();
  const {
    channels,
    activeChannel,
    setActiveChannel,
    clearChannel,
    killHandlers,
    triggerKill,
    saveLog,
    openInEditor,
  } = useOutputStore();

  const { openMenu } = useMenuStore();
  const [filter, setFilter] = useState('');
  const [debouncedFilter, setDebouncedFilter] = useState('');
  const [wordWrap, setWordWrap] = useState(false);

  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const autoScrollRef = useRef(true);
  const scrollDisposableRef = useRef<{ dispose(): void } | null>(null);
  const contentDisposableRef = useRef<{ dispose(): void } | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const activeChannelRef = useRef(activeChannel);
  const debouncedFilterRef = useRef(debouncedFilter);

  activeChannelRef.current = activeChannel;
  debouncedFilterRef.current = debouncedFilter;

  const channelOptions = useMemo(
    () => channels.map((ch) => ({ value: ch, label: ch })),
    [channels],
  );

  // Debounce filter typing so filtering large logs never lags keystrokes
  useEffect(() => {
    const trimmed = filter.trim();
    if (!trimmed) {
      setDebouncedFilter('');
      return;
    }
    const timer = setTimeout(() => setDebouncedFilter(trimmed), 140);
    return () => clearTimeout(timer);
  }, [filter]);

  // Retain active viewer on the currently visible channel so background channels stay zero-cost
  useEffect(() => {
    return retainOutputChannelViewer(activeChannel);
  }, [activeChannel]);

  const scheduleRevealBottom = useCallback(() => {
    if (!autoScrollRef.current || scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const ed = editorRef.current;
      const m = ed?.getModel?.();
      if (ed && m) ed.revealLine(m.getLineCount());
    });
  }, []);

  const attachChannelModel = useCallback(
    (editor: Monaco.editor.IStandaloneCodeEditor, ch: string, query: string) => {
      contentDisposableRef.current?.dispose();
      contentDisposableRef.current = null;

      if (query) {
        const filterModel = getOrCreateFilterModel();
        filterModel.setValue(getChannelText(ch, query));
        editor.setModel(filterModel as unknown as Monaco.editor.ITextModel);
        if (autoScrollRef.current) editor.revealLine(filterModel.getLineCount());
        return;
      }

      const model = getOrCreateModel(ch);
      editor.setModel(model as unknown as Monaco.editor.ITextModel);
      if (autoScrollRef.current) editor.revealLine(model.getLineCount());
      contentDisposableRef.current = model.onDidChangeContent(scheduleRevealBottom);
    },
    [scheduleRevealBottom],
  );

  const onEditorMount = useCallback(
    (editor: Monaco.editor.IStandaloneCodeEditor) => {
      editorRef.current = editor;
      scrollDisposableRef.current?.dispose();
      scrollDisposableRef.current = editor.onDidScrollChange((e) => {
        const total = editor.getScrollHeight();
        const bot = e.scrollTop + editor.getLayoutInfo().height;
        autoScrollRef.current = total - bot < 50;
      });
      attachChannelModel(editor, activeChannelRef.current, debouncedFilterRef.current);
    },
    [attachChannelModel],
  );

  const onBeforeDispose = useCallback((editor: Monaco.editor.IStandaloneCodeEditor) => {
    contentDisposableRef.current?.dispose();
    contentDisposableRef.current = null;
    scrollDisposableRef.current?.dispose();
    scrollDisposableRef.current = null;
    try {
      const scratchUri = Uri.parse(`inmemory://output-dispose/${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
      const scratch = monoEditor.createModel('', 'plaintext', scratchUri);
      editor.setModel(scratch as unknown as Monaco.editor.ITextModel);
    } catch {
      /* ignore teardown errors */
    }
    editorRef.current = null;
  }, []);

  // Switch model cleanly on channel or filter change (without remounting the editor)
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    attachChannelModel(editor, activeChannel, debouncedFilter);
  }, [activeChannel, debouncedFilter, attachChannelModel]);

  // Keep filtered model live-updated when new logs arrive on the active channel
  useEffect(() => {
    if (!debouncedFilter) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeChannelUpdates(activeChannel, () => {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        const editor = editorRef.current;
        if (!editor) return;
        const filterModel = getOrCreateFilterModel();
        const nextText = getChannelText(activeChannel, debouncedFilter);
        if (filterModel.getValue() !== nextText) {
          filterModel.setValue(nextText);
          scheduleRevealBottom();
        }
      }, 180);
    });
    return () => {
      unsubscribe();
      if (timer !== null) clearTimeout(timer);
    };
  }, [activeChannel, debouncedFilter, scheduleRevealBottom]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      contentDisposableRef.current?.dispose();
      contentDisposableRef.current = null;
      scrollDisposableRef.current?.dispose();
      scrollDisposableRef.current = null;
    };
  }, []);

  const editorOptions = useMemo(
    () => ({
      lineNumbers: 'off' as const,
      minimap: { enabled: false },
      wordWrap: (wordWrap ? 'on' : 'off') as 'on' | 'off',
      folding: false,
      renderLineHighlight: 'none' as const,
      fontSize: 12,
      fontFamily: "'Fira Code', 'Cascadia Code', Consolas, monospace",
      scrollBeyondLastLine: false,
      maxTokenizationLineLength: 1000,
      contextMenu: { enabled: true },
    }),
    [wordWrap],
  );

  const handleMoreClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const items: any[] = [
      {
        id: 'toggle-wrap',
        label: wordWrap ? t('Disable Word Wrap') : t('Enable Word Wrap'),
        icon: 'word-wrap',
        onClick: () => setWordWrap((w) => !w),
      },
      {
        id: 'open-editor',
        label: t('Open Log in Editor'),
        icon: 'file-code',
        onClick: () => openInEditor(activeChannel),
      },
      {
        id: 'save-log',
        label: t('Save Output Logs'),
        icon: 'save',
        onClick: () => saveLog(activeChannel),
      },
    ];
    if (killHandlers[activeChannel]) {
      items.push({ id: 'sep-kill', type: 'separator' });
      items.push({
        id: 'kill-process',
        label: t('Kill Process'),
        icon: 'circle-slash',
        onClick: () => triggerKill(activeChannel),
      });
    }
    openMenu('output/context', rect.left - 150, rect.top, items, 'top-right', {
      anchorRect: rectToMenuAnchor(rect),
    });
  };

  return (
    <div className="ms-output-panel">
      <div className="ms-output-toolbar">
        <div className="ms-output-toolbar-left">
          <Select
            options={channelOptions}
            value={activeChannel}
            onChange={setActiveChannel}
            style={{ width: 'auto' }}
          />
        </div>
        <div className="ms-output-toolbar-middle">
          <InputBox
            value={filter}
            onChange={setFilter}
            placeholder={t('Filter logs...')}
            leftInsideIcon={<Icon name="filter" size={13} color="var(--ms-text-faded)" />}
          />
        </div>
        <div className="ms-output-actions">
          {killHandlers[activeChannel] && (
            <button
              className="ms-output-stop-btn"
              title={t('Stop {0}', activeChannel)}
              onClick={() => triggerKill(activeChannel)}
            >
              <Icon name="circle-slash" size={14} />
              <span>{t('Stop')}</span>
            </button>
          )}
          <button
            title={wordWrap ? t('Disable Word Wrap') : t('Enable Word Wrap')}
            onClick={() => setWordWrap((w) => !w)}
            style={wordWrap ? { color: 'var(--ms-accent)' } : undefined}
          >
            <Icon name="word-wrap" size={14} />
          </button>
          <button title={t('Clear Output')} onClick={() => clearChannel(activeChannel)}>
            <Icon name="clear-all" size={14} />
          </button>
          <button title={t('Save Output Logs')} onClick={() => saveLog(activeChannel)}>
            <Icon name="save" size={14} />
          </button>
          <button title={t('More Actions...')} onClick={handleMoreClick}>
            <Icon name="more" size={14} />
          </button>
        </div>
      </div>

      <div className="ms-output-editor-container">
        <MemoryCodeEditor
          instanceId="output-panel-viewer"
          language="log"
          readOnly
          menuEnabled
          allowedMenuIds={['copy', 'selectAll']}
          teardrops={false}
          options={editorOptions}
          onEditorMount={onEditorMount}
          onBeforeDispose={onBeforeDispose}
        />
      </div>
    </div>
  );
};
