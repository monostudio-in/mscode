// src/features/explorer/components/FileTree/components/ExplorerNameInput.tsx
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fs } from '@/core/fileSystem';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { getZoomedClientRect, getZoomedViewportSize } from '@/core/display/dpiScale';
import {
  computeExplorerSuggestions,
  computeGhostSuffix,
  getCachedShallowDir,
  matchNameFuzzy,
  setCachedShallowDir,
  type ExplorerInputKind,
  type ExplorerSuggestionItem,
  type SimpleDirEntry,
} from '../../../utils/explorerInputSuggestions';
import { isVirtualOrInternalPath } from '../../../utils/explorerTargetPath';
import {
  decodeSafDocumentPath,
  isSafUri,
} from '@/features/workspace/workspacePathResolver';
import { t } from '@/core/l10n';
import './ExplorerNameInput.css';

export interface ExplorerNameInputProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  onCancel?: () => void;
  kind: ExplorerInputKind;
  parentPath: string;
  initialValue?: string;
  placeholder?: string;
  autoFocus?: boolean;
  selectBaseName?: boolean;
  /** 'inline' blurs to cancel/submit; 'modal' keeps open on blur until explicit submit/close. */
  variant?: 'inline' | 'modal';
  className?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  /** Renders an embedded right-side SVG paste button inside the input field. */
  showPasteButton?: boolean;
  /** Shows a spinning loader SVG inside the paste button while analyzing clipboard content. */
  pastingLoading?: boolean;
  /** Shows a brief check flash SVG immediately after paste analysis succeeds. */
  pastingDoneFlash?: boolean;
  /** Visual hint when pasted code content is staged and ready to be written on create. */
  pasteHasContentReady?: boolean;
  /** Triggered when the embedded paste button is clicked. */
  onPasteClick?: () => void;
  /** Ranked filename suggestions derived from pasted clipboard content. */
  pasteSuggestions?: ExplorerSuggestionItem[];
  /** Auto-filled top suggestion string so all ranked alternatives stay visible until edited. */
  pasteAutoFilledValue?: string | null;
}

function renderHighlightedLabel(label: string, indices: number[]): React.ReactNode {
  if (!indices.length) return label;
  const set = new Set(indices);
  const parts: React.ReactNode[] = [];
  let buf = '';
  let bufMatch = false;

  const flush = (key: number) => {
    if (!buf) return;
    parts.push(
      bufMatch ? (
        <span key={key} className="ms-explorer-suggest-match">
          {buf}
        </span>
      ) : (
        <React.Fragment key={key}>{buf}</React.Fragment>
      ),
    );
    buf = '';
  };

  for (let i = 0; i < label.length; i++) {
    const isMatch = set.has(i);
    if (i === 0) {
      bufMatch = isMatch;
      buf = label[i]!;
    } else if (isMatch === bufMatch) {
      buf += label[i]!;
    } else {
      flush(i);
      bufMatch = isMatch;
      buf = label[i]!;
    }
  }
  flush(label.length);
  return parts;
}

const PasteClipboardSvg: React.FC = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <path
      d="M5.5 2.25A1.25 1.25 0 0 1 6.75 1h2.5A1.25 1.25 0 0 1 10.5 2.25V3h1.25A1.25 1.25 0 0 1 13 4.25v9.5A1.25 1.25 0 0 1 11.75 15h-7.5A1.25 1.25 0 0 1 3 13.75v-9.5A1.25 1.25 0 0 1 4.25 3H5.5v-.75ZM6.75 2a.25.25 0 0 0-.25.25v1h3v-1a.25.25 0 0 0-.25-.25h-2.5ZM4.25 4a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-9.5A.25.25 0 0 0 11.75 4H10.5v.25a.5.5 0 0 1-.5.5H6a.5.5 0 0 1-.5-.5V4H4.25Z"
      fill="currentColor"
    />
    <path
      d="M5.75 7.5a.5.5 0 0 1 .5-.5h3.5a.5.5 0 0 1 0 1h-3.5a.5.5 0 0 1-.5-.5Zm0 2.5a.5.5 0 0 1 .5-.5h2.5a.5.5 0 0 1 0 1h-2.5a.5.5 0 0 1-.5-.5Z"
      fill="currentColor"
    />
  </svg>
);

const PasteLoaderSvg: React.FC = () => (
  <svg
    className="ms-explorer-paste-spinner"
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <circle
      cx="8"
      cy="8"
      r="5.5"
      stroke="currentColor"
      strokeOpacity="0.22"
      strokeWidth="1.75"
    />
    <path
      d="M13.5 8A5.5 5.5 0 0 0 8 2.5"
      stroke="var(--ms-accent)"
      strokeWidth="1.75"
      strokeLinecap="round"
    />
  </svg>
);

const PasteDoneSvg: React.FC = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <path
      d="M3.2 8.4L6.4 11.6L12.8 4.8"
      stroke="var(--ms-accent)"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const ExplorerNameInput: React.FC<ExplorerNameInputProps> = ({
  value,
  onChange,
  onSubmit,
  onCancel,
  kind,
  parentPath,
  initialValue = '',
  placeholder,
  autoFocus = true,
  selectBaseName = false,
  variant = 'inline',
  className = '',
  inputRef: externalInputRef,
  showPasteButton = false,
  pastingLoading = false,
  pastingDoneFlash = false,
  pasteHasContentReady = false,
  onPasteClick,
  pasteSuggestions = [],
  pasteAutoFilledValue = null,
}) => {
  const internalRef = useRef<HTMLInputElement>(null);
  const inputRef = externalInputRef ?? internalRef;
  const wrapRef = useRef<HTMLDivElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  const interactingWithPaletteRef = useRef(false);

  const loadedDirEntries = useExplorerStore((s) => s.loadedDirEntries);
  const suggestionsEnabled = useSettingsStore(
    (s) => s.settings['workbench.explorer.inputSuggestions.enabled'] !== false,
  );
  const suggestionStyle = useSettingsStore((s) => {
    const raw = s.settings['workbench.explorer.inputSuggestions.style'];
    return raw === 'palette' || raw === 'ghost' ? raw : 'both';
  });

  const [fetchedDirState, setFetchedDirState] = useState<{
    dir: string;
    entries: SimpleDirEntry[];
  } | null>(null);
  const [selectionState, setSelectionState] = useState<{
    key: string;
    index: number;
    dismissed: boolean;
  }>({ key: '', index: 0, dismissed: false });
  const [isFocused, setIsFocused] = useState(autoFocus);
  const [palettePos, setPalettePos] = useState<{
    left: number;
    top: number;
    width: number;
    above: boolean;
  } | null>(null);

  // Focus & optional basename selection on mount
  useEffect(() => {
    if (!autoFocus) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    if (selectBaseName && initialValue) {
      const dotIndex = initialValue.lastIndexOf('.');
      if (dotIndex > 0) {
        el.setSelectionRange(0, dotIndex);
      } else {
        el.select();
      }
    }
  }, [autoFocus, selectBaseName, initialValue, inputRef]);

  // Lazily fetch shallow listing for current parentPath or nested path prefix (LRU-bounded)
  const resolvedTargetDir = useMemo(() => {
    const cleanParent = (parentPath || '/').replace(/\\/g, '/').replace(/\/+$/, '') || '/';
    if (kind === 'rename') return cleanParent;
    const normVal = value.replace(/\\/g, '/');
    const lastSlash = normVal.lastIndexOf('/');
    if (lastSlash < 0) return cleanParent;
    const rel = normVal.slice(0, lastSlash).replace(/^\/+/, '').replace(/\/+$/, '');
    if (!rel) return cleanParent;
    if (isSafUri(cleanParent)) {
      const docMatch = cleanParent.match(/^(content:\/\/[^?#]*\/document\/)([^?#]+)(.*)$/);
      if (docMatch) {
        const decodedBase = decodeSafDocumentPath(cleanParent);
        if (decodedBase) {
          return `${docMatch[1]}${encodeURIComponent(`${decodedBase}/${rel}`)}${docMatch[3] ?? ''}`;
        }
      }
      const treeMatch = cleanParent.match(/^(content:\/\/[^?#]*\/tree\/)([^/?#]+)$/);
      if (treeMatch) {
        const decodedBase = decodeSafDocumentPath(cleanParent);
        if (decodedBase) {
          return `${cleanParent}/document/${encodeURIComponent(`${decodedBase}/${rel}`)}`;
        }
      }
    }
    return cleanParent === '/' ? `/${rel}` : `${cleanParent}/${rel}`;
  }, [parentPath, value, kind]);

  const cachedOrLoadedDirEntries = useMemo(() => {
    if (!suggestionsEnabled || !resolvedTargetDir || isVirtualOrInternalPath(resolvedTargetDir)) {
      return [];
    }
    return (
      loadedDirEntries[resolvedTargetDir] ||
      loadedDirEntries[`${resolvedTargetDir}/`] ||
      getCachedShallowDir(resolvedTargetDir) ||
      null
    );
  }, [suggestionsEnabled, resolvedTargetDir, loadedDirEntries]);

  useEffect(() => {
    if (
      !suggestionsEnabled ||
      !resolvedTargetDir ||
      isVirtualOrInternalPath(resolvedTargetDir) ||
      cachedOrLoadedDirEntries !== null
    ) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      fs.readDir(resolvedTargetDir)
        .then((stats) => {
          if (cancelled) return;
          const mapped: SimpleDirEntry[] = stats.map((s) => ({
            path: s.path,
            isDirectory: s.isDirectory,
          }));
          setCachedShallowDir(resolvedTargetDir, mapped);
          setFetchedDirState({ dir: resolvedTargetDir, entries: mapped });
        })
        .catch(() => {
          if (!cancelled) {
            setFetchedDirState({ dir: resolvedTargetDir, entries: [] });
          }
        });
    }, 90);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [suggestionsEnabled, resolvedTargetDir, cachedOrLoadedDirEntries]);

  const extraDirEntries = useMemo<SimpleDirEntry[]>(() => {
    if (!suggestionsEnabled || !resolvedTargetDir || isVirtualOrInternalPath(resolvedTargetDir)) {
      return [];
    }
    if (cachedOrLoadedDirEntries !== null) {
      return cachedOrLoadedDirEntries;
    }
    return fetchedDirState?.dir === resolvedTargetDir ? fetchedDirState.entries : [];
  }, [suggestionsEnabled, resolvedTargetDir, cachedOrLoadedDirEntries, fetchedDirState]);

  const suggestions = useMemo<ExplorerSuggestionItem[]>(() => {
    const hasPasteSuggestions = pasteSuggestions.length > 0;
    if (!suggestionsEnabled && !hasPasteSuggestions) return [];

    const baseSuggestions = suggestionsEnabled
      ? computeExplorerSuggestions({
          query: value,
          kind,
          parentPath,
          initialValue,
          loadedDirEntries,
          extraDirEntries,
          maxResults: 8,
        })
      : [];

    if (!hasPasteSuggestions) {
      return baseSuggestions;
    }

    const trimmedQuery = value.trim();
    const keepUnfilteredPasteRank =
      trimmedQuery.length === 0 ||
      (pasteAutoFilledValue != null &&
        trimmedQuery.toLowerCase() === pasteAutoFilledValue.trim().toLowerCase());

    const rankedPasteItems: ExplorerSuggestionItem[] = [];
    for (const item of pasteSuggestions) {
      if (keepUnfilteredPasteRank) {
        rankedPasteItems.push(item);
      } else {
        const match = matchNameFuzzy(trimmedQuery, item.label);
        if (match) {
          rankedPasteItems.push({
            ...item,
            matchIndices: match.indices,
            score: item.score + match.score,
          });
        }
      }
    }

    const seen = new Set(rankedPasteItems.map((i) => i.insertText.toLowerCase()));
    const merged = [...rankedPasteItems];
    for (const item of baseSuggestions) {
      if (!seen.has(item.insertText.toLowerCase())) {
        seen.add(item.insertText.toLowerCase());
        merged.push(item);
      }
    }

    return merged.slice(0, 10);
  }, [
    suggestionsEnabled,
    pasteSuggestions,
    pasteAutoFilledValue,
    value,
    kind,
    parentPath,
    initialValue,
    loadedDirEntries,
    extraDirEntries,
  ]);

  const selectionContextKey = useMemo(
    () => `${value}\0${pasteSuggestions.length}\0${pasteSuggestions[0]?.insertText ?? ''}`,
    [value, pasteSuggestions],
  );

  const selectedIndex =
    selectionState.key === selectionContextKey ? selectionState.index : 0;
  const paletteDismissed =
    selectionState.key === selectionContextKey ? selectionState.dismissed : false;

  const setSelectedIndex = useCallback(
    (updater: number | ((prev: number) => number)) => {
      setSelectionState((prev) => {
        const curIdx = prev.key === selectionContextKey ? prev.index : 0;
        const curDismissed = prev.key === selectionContextKey ? prev.dismissed : false;
        const nextIdx = typeof updater === 'function' ? updater(curIdx) : updater;
        return { key: selectionContextKey, index: nextIdx, dismissed: curDismissed };
      });
    },
    [selectionContextKey],
  );

  const setPaletteDismissed = useCallback(
    (dismissed: boolean) => {
      setSelectionState((prev) => ({
        key: selectionContextKey,
        index: prev.key === selectionContextKey ? prev.index : 0,
        dismissed,
      }));
    },
    [selectionContextKey],
  );

  const safeSelectedIndex =
    suggestions.length > 0 ? Math.max(0, Math.min(selectedIndex, suggestions.length - 1)) : 0;
  const activeSuggestion = suggestions[safeSelectedIndex];

  const hasPasteList = pasteSuggestions.length > 0;
  const showGhost =
    (suggestionsEnabled || hasPasteList) &&
    isFocused &&
    (suggestionStyle === 'both' || suggestionStyle === 'ghost');
  const showPalette =
    (suggestionsEnabled || hasPasteList) &&
    isFocused &&
    !paletteDismissed &&
    suggestions.length > 0 &&
    (suggestionStyle === 'both' || suggestionStyle === 'palette' || hasPasteList) &&
    (value.trim().length > 0 || variant === 'modal');

  const ghostSuffix = useMemo(() => {
    if (!showGhost || !activeSuggestion) return '';
    return computeGhostSuffix(value, activeSuggestion.insertText);
  }, [showGhost, value, activeSuggestion]);

  const updatePalettePosition = useCallback(() => {
    const anchor = wrapRef.current;
    if (!anchor) return;
    const rect = getZoomedClientRect(anchor);
    const viewport = getZoomedViewportSize();
    const estHeight = Math.min(248, suggestions.length * 26 + 34);
    const spaceBelow = viewport.height - rect.bottom - 10;
    const above = spaceBelow < estHeight && rect.top > spaceBelow;
    const width = Math.max(220, Math.min(340, Math.max(rect.width, 250)));
    let left = rect.left;
    if (left + width > viewport.width - 8) {
      left = Math.max(8, viewport.width - width - 8);
    }
    const top = above ? Math.max(8, rect.top - estHeight - 4) : rect.bottom + 4;
    setPalettePos({ left, top, width, above });
  }, [suggestions.length]);

  useLayoutEffect(() => {
    if (!showPalette) return;
    updatePalettePosition();
    window.addEventListener('resize', updatePalettePosition);
    window.addEventListener('scroll', updatePalettePosition, true);
    return () => {
      window.removeEventListener('resize', updatePalettePosition);
      window.removeEventListener('scroll', updatePalettePosition, true);
    };
  }, [showPalette, updatePalettePosition]);

  // Keep active row scrolled into view inside palette
  useEffect(() => {
    if (!showPalette || !paletteRef.current) return;
    const activeEl = paletteRef.current.querySelector<HTMLElement>(
      `[data-suggest-idx="${safeSelectedIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [safeSelectedIndex, showPalette]);

  const acceptSuggestion = useCallback(
    (item: ExplorerSuggestionItem) => {
      onChange(item.insertText);
      if (!item.insertText.endsWith('/')) {
        setPaletteDismissed(true);
      }
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          el.focus();
          const len = item.insertText.length;
          const dotIdx = item.insertText.lastIndexOf('.');
          const caret = dotIdx > 0 && !item.isDirectory ? dotIdx : len;
          el.setSelectionRange(caret, caret);
        }
      });
    },
    [onChange, inputRef, setPaletteDismissed],
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && showPalette && suggestions.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      setSelectedIndex((prev) => (prev + 1) % suggestions.length);
      return;
    }

    if (e.key === 'ArrowUp' && showPalette && suggestions.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      setSelectedIndex((prev) => (prev - 1 + suggestions.length) % suggestions.length);
      return;
    }

    if (e.key === 'Tab' && activeSuggestion && (showPalette || ghostSuffix)) {
      e.preventDefault();
      e.stopPropagation();
      acceptSuggestion(activeSuggestion);
      return;
    }

    if (e.key === 'ArrowRight' && ghostSuffix && activeSuggestion) {
      const el = inputRef.current;
      if (el && el.selectionStart === value.length && el.selectionEnd === value.length) {
        e.preventDefault();
        e.stopPropagation();
        acceptSuggestion(activeSuggestion);
        return;
      }
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      onSubmit(value);
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (showPalette) {
        setPaletteDismissed(true);
      } else {
        onCancel?.();
      }
    }
  };

  const handleBlur = () => {
    if (interactingWithPaletteRef.current) {
      interactingWithPaletteRef.current = false;
      return;
    }
    setIsFocused(false);
    if (variant === 'inline') {
      onSubmit(value);
    }
  };

  const wrapClassName = [
    'ms-explorer-name-input-wrap',
    `ms-explorer-name-input-wrap--${variant}`,
    showPasteButton ? 'ms-explorer-name-input-wrap--has-paste' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div ref={wrapRef} className={wrapClassName}>
      {/* Aligned ghost/shadow completion layer */}
      {ghostSuffix && (
        <div className="ms-explorer-ghost-layer" aria-hidden="true">
          <span className="ms-explorer-ghost-typed">{value}</span>
          <span className="ms-explorer-ghost-suffix">{ghostSuffix}</span>
        </div>
      )}

      <input
        ref={inputRef}
        type="text"
        className="ms-explorer-name-input"
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        onFocus={() => setIsFocused(true)}
        onBlur={handleBlur}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        onClick={(e) => e.stopPropagation()}
      />

      {showPasteButton && (
        <button
          type="button"
          className={`ms-explorer-input-paste-btn${pasteHasContentReady ? ' is-ready' : ''}`}
          disabled={pastingLoading}
          aria-busy={pastingLoading}
          aria-label={t('Paste from clipboard and suggest file name')}
          title={
            pastingLoading
              ? t('Analyzing pasted content...')
              : pasteHasContentReady
                ? t('Pasted content staged — click to paste again')
                : t('Paste from clipboard')
          }
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!pastingLoading) {
              onPasteClick?.();
            }
          }}
        >
          {pastingLoading ? (
            <PasteLoaderSvg />
          ) : pastingDoneFlash ? (
            <PasteDoneSvg />
          ) : (
            <PasteClipboardSvg />
          )}
        </button>
      )}

      {/* MonoEditor-style floating completion palette (portal-mounted so sidebar never clips it) */}
      {showPalette &&
        palettePos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={paletteRef}
            className={`ms-explorer-suggest-widget${palettePos.above ? ' ms-explorer-suggest-widget--above' : ''}`}
            role="listbox"
            aria-label={t('File and folder name suggestions')}
            style={{
              left: `${palettePos.left}px`,
              top: `${palettePos.top}px`,
              width: `${palettePos.width}px`,
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              interactingWithPaletteRef.current = true;
            }}
            onPointerDown={(e) => {
              e.preventDefault();
              interactingWithPaletteRef.current = true;
            }}
          >
            <div className="ms-explorer-suggest-list">
              {suggestions.map((item, idx) => {
                const isSelected = idx === safeSelectedIndex;
                return (
                  <div
                    key={`${item.isDirectory ? 'd' : 'f'}:${item.insertText}`}
                    data-suggest-idx={idx}
                    role="option"
                    aria-selected={isSelected}
                    className={`ms-explorer-suggest-row${isSelected ? ' is-focused' : ''}`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      interactingWithPaletteRef.current = false;
                      acceptSuggestion(item);
                    }}
                  >
                    <span className="ms-explorer-suggest-icon">
                      <FileIcon
                        name={item.label.replace(/\/$/, '')}
                        isDir={item.isDirectory}
                        isOpen={false}
                        scale={item.isDirectory ? 1.05 : 0.95}
                      />
                    </span>
                    <span className="ms-explorer-suggest-label">
                      {renderHighlightedLabel(item.label, item.matchIndices)}
                    </span>
                    {item.exists && (
                      <span className="ms-explorer-suggest-exists">{t('exists')}</span>
                    )}
                    <span className="ms-explorer-suggest-detail">{item.detail}</span>
                  </div>
                );
              })}
            </div>
            <div className="ms-explorer-suggest-footer">
              <span>
                <Icon name="sparkle" size={11} />
                <span>{t('Tab to insert · Enter to confirm')}</span>
              </span>
              <span className="ms-explorer-suggest-count">
                {safeSelectedIndex + 1}/{suggestions.length}
              </span>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
