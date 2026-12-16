// src/features/editor/custom/MarkdownBlockEditor.tsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CustomEditorComponentProps } from '@/core/extensionAPI/registry/editorRegistry';
import { useFileLoader } from '@/features/editor/hooks/useFileLoader';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t } from '@/core/l10n';
import {
  getNextMarkdownLinePrefix,
  parseMarkdownLines,
  toggleMarkdownCheckboxLine,
  tokenizeInlineMarkdown,
  type ParsedMarkdownLine,
} from './markdownBlockUtils';
import './MarkdownBlockEditor.css';

function renderInlineTokens(text: string): React.ReactNode {
  const tokens = tokenizeInlineMarkdown(text);
  if (tokens.length === 0) return text;
  return tokens.map((tok, idx) => {
    switch (tok.type) {
      case 'bold':
        return <strong key={idx}>{renderInlineTokens(tok.text)}</strong>;
      case 'italic':
        return <em key={idx}>{renderInlineTokens(tok.text)}</em>;
      case 'strike':
        return <del key={idx}>{renderInlineTokens(tok.text)}</del>;
      case 'code':
        return (
          <code key={idx} className="ms-md-inline-code">
            {tok.text}
          </code>
        );
      case 'link':
        return (
          <span key={idx} className="ms-md-inline-link" title={tok.url}>
            {tok.text}
          </span>
        );
      default:
        return <React.Fragment key={idx}>{tok.text}</React.Fragment>;
    }
  });
}

export const MarkdownBlockEditor: React.FC<CustomEditorComponentProps> = ({
  tabId,
  filePath,
  tab,
}) => {
  const { initialContent, isLoading, handleEditorChange } = useFileLoader({ tabId, filePath });
  const [content, setContent] = useState('');
  const [activeLine, setActiveLine] = useState<number>(1);
  const [sourceMode, setSourceMode] = useState<boolean>(false);
  const isReadOnly = Boolean(tab?.readOnly);

  const activeInputRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingSelectionRef = useRef<{ line: number; start: number; end: number } | null>(null);
  const lastLoadedRef = useRef<string | null>(null);

  useEffect(() => {
    if (isLoading) return;
    if (lastLoadedRef.current !== `${tabId}:${initialContent}`) {
      lastLoadedRef.current = `${tabId}:${initialContent}`;
      setContent(initialContent);
    }
  }, [initialContent, isLoading, tabId]);

  const parsedLines = useMemo(() => parseMarkdownLines(content), [content]);

  const updateDocument = useCallback(
    (nextText: string) => {
      if (isReadOnly) return;
      lastLoadedRef.current = `${tabId}:${nextText}`;
      setContent(nextText);
      handleEditorChange(nextText);
    },
    [handleEditorChange, isReadOnly, tabId],
  );

  // Sync textarea auto-height & focus when active line changes
  useEffect(() => {
    if (sourceMode) return;
    const el = activeInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(24, el.scrollHeight)}px`;

    const pending = pendingSelectionRef.current;
    if (pending && pending.line === activeLine) {
      pendingSelectionRef.current = null;
      const len = el.value.length;
      const start = Math.max(0, Math.min(len, pending.start));
      const end = Math.max(0, Math.min(len, pending.end));
      el.focus();
      try {
        el.setSelectionRange(start, end);
      } catch {
        /* ignore */
      }
    }
  }, [activeLine, content, sourceMode]);

  const focusLine = useCallback((lineNumber: number, cursorOffset?: number) => {
    const targetLine = Math.max(1, lineNumber);
    pendingSelectionRef.current = {
      line: targetLine,
      start: cursorOffset ?? 999999,
      end: cursorOffset ?? 999999,
    };
    setActiveLine(targetLine);
  }, []);

  const handleLineChange = useCallback(
    (lineIndex: number, nextLineValue: string) => {
      // Handle pasted multi-line blocks cleanly
      const rawLines = content.split(/\r?\n/);
      if (nextLineValue.includes('\n')) {
        const pasted = nextLineValue.split(/\r?\n/);
        rawLines.splice(lineIndex, 1, ...pasted);
        const merged = rawLines.join('\n');
        updateDocument(merged);
        focusLine(lineIndex + pasted.length, pasted[pasted.length - 1]!.length);
        return;
      }
      rawLines[lineIndex] = nextLineValue;
      updateDocument(rawLines.join('\n'));
    },
    [content, focusLine, updateDocument],
  );

  const handleLineKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>, lineIndex: number, rawLine: string) => {
      const el = e.currentTarget;
      const selStart = el.selectionStart ?? 0;
      const selEnd = el.selectionEnd ?? 0;
      const rawLines = content.split(/\r?\n/);

      if (e.key === 'ArrowUp' && !e.shiftKey) {
        const beforeCursor = rawLine.slice(0, selStart);
        if (!beforeCursor.includes('\n') && lineIndex > 0) {
          e.preventDefault();
          focusLine(lineIndex, selStart);
        }
        return;
      }

      if (e.key === 'ArrowDown' && !e.shiftKey) {
        const afterCursor = rawLine.slice(selEnd);
        if (!afterCursor.includes('\n') && lineIndex < rawLines.length - 1) {
          e.preventDefault();
          focusLine(lineIndex + 2, selStart);
        }
        return;
      }

      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const before = rawLine.slice(0, selStart);
        const after = rawLine.slice(selEnd);
        const prefix = getNextMarkdownLinePrefix(rawLine);

        // If pressing Enter on an empty list marker (e.g. "- "), exit the list cleanly
        if (prefix && rawLine.trim() === prefix.trim() && after.length === 0) {
          rawLines[lineIndex] = '';
          updateDocument(rawLines.join('\n'));
          focusLine(lineIndex + 1, 0);
          return;
        }

        rawLines.splice(lineIndex, 1, before, `${prefix}${after}`);
        updateDocument(rawLines.join('\n'));
        focusLine(lineIndex + 2, prefix.length);
        return;
      }

      if (e.key === 'Backspace' && selStart === 0 && selEnd === 0 && lineIndex > 0) {
        e.preventDefault();
        const prevLine = rawLines[lineIndex - 1] ?? '';
        const mergeCursor = prevLine.length;
        rawLines.splice(lineIndex - 1, 2, `${prevLine}${rawLine}`);
        updateDocument(rawLines.join('\n'));
        focusLine(lineIndex, mergeCursor);
        return;
      }

      if (e.key === 'Tab') {
        e.preventDefault();
        const nextLine = `${rawLine.slice(0, selStart)}  ${rawLine.slice(selEnd)}`;
        rawLines[lineIndex] = nextLine;
        updateDocument(rawLines.join('\n'));
        pendingSelectionRef.current = {
          line: lineIndex + 1,
          start: selStart + 2,
          end: selStart + 2,
        };
      }
    },
    [content, focusLine, updateDocument],
  );

  const applyLinePrefix = useCallback(
    (prefix: string) => {
      const rawLines = content.split(/\r?\n/);
      const idx = Math.max(0, Math.min(rawLines.length - 1, activeLine - 1));
      const cur = rawLines[idx] ?? '';
      rawLines[idx] = cur.startsWith(prefix) ? cur.slice(prefix.length) : `${prefix}${cur}`;
      updateDocument(rawLines.join('\n'));
      focusLine(idx + 1);
    },
    [activeLine, content, focusLine, updateDocument],
  );

  const wrapSelectionOrLine = useCallback(
    (left: string, right: string) => {
      const rawLines = content.split(/\r?\n/);
      const idx = Math.max(0, Math.min(rawLines.length - 1, activeLine - 1));
      const el = activeInputRef.current;
      const cur = rawLines[idx] ?? '';
      if (el && document.activeElement === el) {
        const s = el.selectionStart ?? cur.length;
        const end = el.selectionEnd ?? cur.length;
        const selected = cur.slice(s, end) || 'text';
        rawLines[idx] = `${cur.slice(0, s)}${left}${selected}${right}${cur.slice(end)}`;
        updateDocument(rawLines.join('\n'));
        focusLine(idx + 1, s + left.length + selected.length);
      } else {
        rawLines[idx] = `${left}${cur || 'text'}${right}`;
        updateDocument(rawLines.join('\n'));
        focusLine(idx + 1);
      }
    },
    [activeLine, content, focusLine, updateDocument],
  );

  const stats = useMemo(() => {
    const words = content.trim() ? content.trim().split(/\s+/).length : 0;
    return { lines: parsedLines.length, words };
  }, [content, parsedLines.length]);

  const renderPreviewLine = (item: ParsedMarkdownLine) => {
    switch (item.kind) {
      case 'empty':
        return (
          <div className="ms-md-preview-line is-empty">
            {item.lineNumber === 1 && content.length === 0 ? (
              <span style={{ color: 'var(--ms-text-faded)', fontStyle: 'italic' }}>
                {t('Start typing Markdown... (active cursor line shows raw source)')}
              </span>
            ) : null}
          </div>
        );
      case 'heading': {
        const lvl = Math.min(6, Math.max(1, item.headingLevel || 1));
        return (
          <div className={`ms-md-preview-line ms-md-h${lvl}`}>
            {renderInlineTokens(item.headingText || '')}
          </div>
        );
      }
      case 'hr':
        return <div className="ms-md-hr" />;
      case 'blockquote':
        return (
          <div className="ms-md-preview-line ms-md-blockquote">
            {renderInlineTokens(item.blockquoteText || '')}
          </div>
        );
      case 'task':
        return (
          <div
            className="ms-md-preview-line ms-md-list"
            style={{ paddingLeft: `${(item.listIndent?.length || 0) * 8 + 6}px` }}
          >
            <input
              type="checkbox"
              className="ms-md-checkbox"
              checked={Boolean(item.checked)}
              onClick={(e) => e.stopPropagation()}
              onChange={() => {
                if (isReadOnly) return;
                updateDocument(toggleMarkdownCheckboxLine(content, item.lineNumber));
              }}
            />
            <span className={item.checked ? 'ms-md-task-done' : ''}>
              {renderInlineTokens(item.listText || '')}
            </span>
          </div>
        );
      case 'ul':
        return (
          <div
            className="ms-md-preview-line ms-md-list"
            style={{ paddingLeft: `${(item.listIndent?.length || 0) * 8 + 6}px` }}
          >
            <span className="ms-md-list-marker">•</span>
            <span>{renderInlineTokens(item.listText || '')}</span>
          </div>
        );
      case 'ol':
        return (
          <div
            className="ms-md-preview-line ms-md-list"
            style={{ paddingLeft: `${(item.listIndent?.length || 0) * 8 + 6}px` }}
          >
            <span className="ms-md-list-marker">{item.listMarker}</span>
            <span>{renderInlineTokens(item.listText || '')}</span>
          </div>
        );
      case 'fence-open':
        return (
          <div className="ms-md-preview-line ms-md-code-block">
            <span className="ms-md-fence-pill">{item.fenceLang || 'code'}</span>
          </div>
        );
      case 'fence-close':
        return (
          <div className="ms-md-preview-line ms-md-code-block">
            <span className="ms-md-fence-pill">end</span>
          </div>
        );
      case 'code-line':
        return (
          <div className="ms-md-preview-line ms-md-code-block">
            {item.raw || ' '}
          </div>
        );
      case 'table':
        return <div className="ms-md-preview-line ms-md-table-line">{item.raw}</div>;
      default:
        return (
          <div className="ms-md-preview-line">{renderInlineTokens(item.raw)}</div>
        );
    }
  };

  if (isLoading) {
    return (
      <div className="ms-md-editor" style={{ justifyContent: 'center', alignItems: 'center' }}>
        <span className="ms-md-meta">{t('Loading...')}</span>
      </div>
    );
  }

  return (
    <div className="ms-md-editor">
      <div className="ms-md-toolbar">
        <div className="ms-md-toolbar-group">
          <button
            type="button"
            className="ms-md-tool-btn"
            title={t('Heading')}
            onClick={() => applyLinePrefix('# ')}
          >
            H1
          </button>
          <button
            type="button"
            className="ms-md-tool-btn"
            title={t('Bold')}
            onClick={() => wrapSelectionOrLine('**', '**')}
          >
            B
          </button>
          <button
            type="button"
            className="ms-md-tool-btn"
            title={t('Italic')}
            onClick={() => wrapSelectionOrLine('*', '*')}
          >
            I
          </button>
          <button
            type="button"
            className="ms-md-tool-btn"
            title={t('Inline Code')}
            onClick={() => wrapSelectionOrLine('`', '`')}
          >
            {'</>'}
          </button>
          <button
            type="button"
            className="ms-md-tool-btn"
            title={t('Task List')}
            onClick={() => applyLinePrefix('- [ ] ')}
          >
            [ ]
          </button>
          <button
            type="button"
            className="ms-md-tool-btn"
            title={t('Quote')}
            onClick={() => applyLinePrefix('> ')}
          >
            &gt;
          </button>
        </div>
        <div className="ms-md-toolbar-group">
          <span className="ms-md-meta">
            {t('{0} lines · {1} words', stats.lines, stats.words)}
          </span>
          <button
            type="button"
            className={`ms-md-tool-btn${!sourceMode ? ' active' : ''}`}
            onClick={() => setSourceMode(false)}
            title={t('Live Preview (active line edits raw Markdown)')}
          >
            <Icon name="eye" size={13} />
            <span>{t('Live')}</span>
          </button>
          <button
            type="button"
            className={`ms-md-tool-btn${sourceMode ? ' active' : ''}`}
            onClick={() => setSourceMode(true)}
            title={t('Raw Markdown Source')}
          >
            <Icon name="code" size={13} />
            <span>{t('Source')}</span>
          </button>
        </div>
      </div>

      {sourceMode ? (
        <textarea
          className="ms-md-full-source"
          value={content}
          readOnly={isReadOnly}
          onChange={(e) => updateDocument(e.target.value)}
          spellCheck={false}
        />
      ) : (
        <div className="ms-md-scroll">
          <div className="ms-md-canvas">
            {parsedLines.map((item, idx) => {
              const isLineActive = activeLine === item.lineNumber;
              return (
                <div
                  key={item.lineNumber}
                  className={`ms-md-line-row${isLineActive ? ' is-active' : ''}`}
                  onClick={() => {
                    if (!isLineActive) {
                      focusLine(item.lineNumber);
                    }
                  }}
                >
                  <div className="ms-md-gutter">{item.lineNumber}</div>
                  <div className="ms-md-line-content">
                    {isLineActive && !isReadOnly ? (
                      <textarea
                        ref={activeInputRef}
                        rows={1}
                        className="ms-md-source-input"
                        value={item.raw}
                        onChange={(e) => handleLineChange(idx, e.target.value)}
                        onKeyDown={(e) => handleLineKeyDown(e, idx, item.raw)}
                        spellCheck={false}
                      />
                    ) : (
                      renderPreviewLine(item)
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
