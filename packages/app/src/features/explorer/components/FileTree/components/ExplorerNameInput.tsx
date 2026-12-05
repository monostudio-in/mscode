// src/features/explorer/components/FileTree/components/ExplorerNameInput.tsx
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fs } from '@/core/fileSystem';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import {
  computeExplorerSuggestions,
  computeGhostSuffix,
  getCachedShallowDir,
  setCachedShallowDir,
  type ExplorerInputKind,
  type ExplorerSuggestionItem,
  type SimpleDirEntry,
} from '../../../utils/explorerInputSuggestions';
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

  const [extraDirEntries, setExtraDirEntries] = useState<SimpleDirEntry[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [paletteDismissed, setPaletteDismissed] = useState(false);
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
    return cleanParent === '/' ? `/${rel}` : `${cleanParent}/${rel}`;
  }, [parentPath, value, kind]);

  useEffect(() => {
    if (!suggestionsEnabled || !resolvedTargetDir) {
      setExtraDirEntries([]);
      return;
    }

    const alreadyLoaded =
      loadedDirEntries[resolvedTargetDir] ||
      loadedDirEntries[`${resolvedTargetDir}/`] ||
      getCachedShallowDir(resolvedTargetDir);

    if (alreadyLoaded) {
      setExtraDirEntries(alreadyLoaded);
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
          setExtraDirEntries(mapped);
        })
        .catch(() => {
          if (!cancelled) setExtraDirEntries([]);
        });
    }, 90);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [suggestionsEnabled, resolvedTargetDir, loadedDirEntries]);

  const suggestions = useMemo<ExplorerSuggestionItem[]>(() => {
    if (!suggestionsEnabled) return [];
    return computeExplorerSuggestions({
      query: value,
      kind,
      parentPath,
      initialValue,
      loadedDirEntries,
      extraDirEntries,
      maxResults: 8,
    });
  }, [suggestionsEnabled, value, kind, parentPath, initialValue, loadedDirEntries, extraDirEntries]);

  // Keep selected index clamped when list updates
  useEffect(() => {
    setSelectedIndex(0);
    setPaletteDismissed(false);
  }, [value]);

  const safeSelectedIndex =
    suggestions.length > 0 ? Math.max(0, Math.min(selectedIndex, suggestions.length - 1)) : 0;
  const activeSuggestion = suggestions[safeSelectedIndex];

  const showGhost =
    suggestionsEnabled &&
    isFocused &&
    (suggestionStyle === 'both' || suggestionStyle === 'ghost');
  const showPalette =
    suggestionsEnabled &&
    isFocused &&
    !paletteDismissed &&
    suggestions.length > 0 &&
    (suggestionStyle === 'both' || suggestionStyle === 'palette') &&
    (value.trim().length > 0 || variant === 'modal');

  const ghostSuffix = useMemo(() => {
    if (!showGhost || !activeSuggestion) return '';
    return computeGhostSuffix(value, activeSuggestion.insertText);
  }, [showGhost, value, activeSuggestion]);

  const updatePalettePosition = useCallback(() => {
    const anchor = wrapRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const estHeight = Math.min(248, suggestions.length * 26 + 34);
    const spaceBelow = window.innerHeight - rect.bottom - 10;
    const above = spaceBelow < estHeight && rect.top > spaceBelow;
    const width = Math.max(220, Math.min(340, Math.max(rect.width, 250)));
    let left = rect.left;
    if (left + width > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - width - 8);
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
          el.setSelectionRange(len, len);
        }
      });
    },
    [onChange, inputRef],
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

  return (
    <div
      ref={wrapRef}
      className={`ms-explorer-name-input-wrap ms-explorer-name-input-wrap--${variant} ${className}`.trim()}
    >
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
