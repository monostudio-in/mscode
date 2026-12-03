// src/features/termis/components/output/components/OutputPanel.tsx
//
// Uses MemoryCodeEditor (patched Monaco) in read-only mode.
// Menu: Copy + Select All only.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type * as Monaco from '@/core/mono';
import { MemoryCodeEditor } from '@/features/editor/MemoryCodeEditor';
import { useOutputStore, getOrCreateModel, flushChannel } from '../store/outputStore';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Select } from '@/ui/components/Select/Select';
import { InputBox } from '@/ui/components/InputBox/InputBox';
import { useMenuStore } from '@/store/menuStore';
import './OutputPanel.css';

export const OutputPanel: React.FC = () => {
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
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const autoScrollRef = useRef(true);
  const scrollDisposableRef = useRef<{ dispose(): void } | null>(null);
  const contentDisposableRef = useRef<{ dispose(): void } | null>(null);
  const scrollRafRef = useRef<number | null>(null);

  const channelOptions = channels.map(ch => ({ value: ch, label: ch }));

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
    (editor: Monaco.editor.IStandaloneCodeEditor, ch: string) => {
      contentDisposableRef.current?.dispose();
      contentDisposableRef.current = null;
      flushChannel(ch);
      const model = getOrCreateModel(ch);
      editor.setModel(model);
      if (autoScrollRef.current) editor.revealLine(model.getLineCount());
      contentDisposableRef.current = model.onDidChangeContent(scheduleRevealBottom);
    },
    [scheduleRevealBottom],
  );

  const onEditorMount = useCallback(
    (editor: Monaco.editor.IStandaloneCodeEditor) => {
      editorRef.current = editor;
      scrollDisposableRef.current?.dispose();
      scrollDisposableRef.current = editor.onDidScrollChange(e => {
        const total = editor.getScrollHeight();
        const bot = e.scrollTop + editor.getLayoutInfo().height;
        autoScrollRef.current = total - bot < 50;
      });
      attachChannelModel(editor, useOutputStore.getState().activeChannel);
    },
    [attachChannelModel],
  );

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    attachChannelModel(editor, activeChannel);
  }, [activeChannel, attachChannelModel]);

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

  const handleMoreClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const items: any[] = [
      {
        id: 'open-editor',
        label: 'Open Log in Editor',
        icon: 'file-code',
        onClick: () => openInEditor(activeChannel),
      },
      {
        id: 'save-log',
        label: 'Save Output Logs',
        icon: 'save',
        onClick: () => saveLog(activeChannel),
      },
    ];
    if (killHandlers[activeChannel]) {
      items.push({ id: 'sep-kill', type: 'separator' });
      items.push({
        id: 'kill-process',
        label: 'Kill Process',
        icon: 'circle-slash',
        onClick: () => triggerKill(activeChannel),
      });
    }
    openMenu('output/context', rect.left - 150, rect.bottom + 8, items);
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
            placeholder="Filter logs..."
            leftInsideIcon={<Icon name="filter" size={13} color="var(--ms-text-faded)" />}
          />
        </div>
        <div className="ms-output-actions">
          {killHandlers[activeChannel] && (
            <button
              className="ms-output-stop-btn"
              title={`Stop ${activeChannel}`}
              onClick={() => triggerKill(activeChannel)}
            >
              <Icon name="circle-slash" size={14} />
              <span>Stop</span>
            </button>
          )}
          <button title="Clear Output" onClick={() => clearChannel(activeChannel)}>
            <Icon name="clear-all" size={14} />
          </button>
          <button title="Save Output Logs" onClick={() => saveLog(activeChannel)}>
            <Icon name="save" size={14} />
          </button>
          <button title="More Actions..." onClick={handleMoreClick}>
            <Icon name="more" size={14} />
          </button>
        </div>
      </div>

      <div className="ms-output-editor-container">
        <MemoryCodeEditor
          instanceId={`output-${activeChannel}`}
          language="log"
          value=""
          onChange={() => {}}
          readOnly
          menuEnabled
          allowedMenuIds={['copy', 'selectAll']}
          teardrops={false}
          theme="log-color-theme"
          options={{
            lineNumbers: 'off',
            minimap: { enabled: false },
            wordWrap: 'on',
            folding: false,
            renderLineHighlight: 'none',
            fontSize: 12,
            fontFamily: "'Fira Code', 'Cascadia Code', Consolas, monospace",
            scrollBeyondLastLine: false,
            contextMenu: { enabled: true },
          }}
          onEditorMount={onEditorMount}
        />
      </div>
    </div>
  );
};
