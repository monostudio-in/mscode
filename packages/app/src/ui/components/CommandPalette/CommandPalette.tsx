// src/ui/components/CommandPalette/CommandPalette.tsx

import React, { useState, useEffect, useRef, useMemo } from 'react';
import './CommandPalette.css';
import { usePaletteStore, type QuickPickItem, type PaletteProvider } from '@/store/paletteStore';
import { Icon } from '../Icon/IconRegistry';
import { FileIcon } from '../FileIcon/DefaultIconTheme';
import { fileIconRegistry } from '@/core/extensionAPI/registry/FileIconRegistry';
import { useBackButtonStore } from '@/store/backButtonStore';
import { t, useLocale } from '@/core/l10n';

/**
 * Renders the authentic language icon from the active File Icon Theme
 * (supports TTF/WOFF font glyphs, SVG/PNG image themes, and filename fallback).
 */
const PaletteLanguageIcon: React.FC<{ langId: string; fallbackFileName?: string }> = ({
  langId,
  fallbackFileName,
}) => {
  const icon = fileIconRegistry.getLanguageIcon(langId, fallbackFileName);
  if (icon.type === 'font') {
    return (
      <span
        className="ms-file-icon-glyph"
        aria-hidden="true"
        style={{
          fontFamily: icon.fontFamily,
          color: icon.color || 'inherit',
          fontSize: icon.fontSize || '15px',
          fontWeight: icon.fontWeight || 'normal',
          fontStyle: icon.fontStyle || 'normal',
          lineHeight: 1,
        }}
      >
        {icon.character}
      </span>
    );
  }
  if (icon.type === 'svg') {
    const uri = `data:image/svg+xml;utf8,${encodeURIComponent(icon.value)}`;
    return (
      <img
        src={uri}
        alt={langId}
        style={{ width: 15, height: 15, objectFit: 'contain', display: 'inline-block' }}
      />
    );
  }
  if (fallbackFileName) {
    return <FileIcon name={fallbackFileName} isDir={false} />;
  }
  if (icon.type === 'class') {
    return <div className={`ms-file-icon ${icon.value}`} style={{ width: 15, height: 15 }} />;
  }
  return <Icon name="code" size={14} />;
};

function matchPaletteProvider(
  query: string,
  providers: Record<string, PaletteProvider>,
): { provider: PaletteProvider | undefined; prefix: string; searchWord: string } {
  const prefixes = Object.keys(providers)
    .filter((p) => p.length > 0)
    .sort((a, b) => b.length - a.length);

  for (const p of prefixes) {
    if (query.startsWith(p)) {
      return { provider: providers[p], prefix: p, searchWord: query.slice(p.length) };
    }
  }

  return { provider: providers[''], prefix: '', searchWord: query };
}

export const CommandPalette: React.FC = () => {
  const {
    isOpen,
    query,
    setQuery,
    closePalette,
    providers,
    isQuickPick,
    quickPickItems,
    quickPickItemsGenerator,
    quickPickPlaceholder,
    onQuickPickSelect,
    isInputBox,
    inputBoxPlaceholder,
    onInputBoxSubmit,
  } = usePaletteStore();
  useLocale();

  const [items, setItems] = useState<QuickPickItem[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const activeMatch = useMemo(() => matchPaletteProvider(query, providers), [query, providers]);

  useEffect(() => {
    if (isOpen && items.length > 0 && items[selectedIndex]) {
      const currentItem = items[selectedIndex];
      if (currentItem.onFocus && typeof currentItem.onFocus === 'function') {
        currentItem.onFocus();
      }
    }
  }, [selectedIndex, items, isOpen]);

  // Keep selected palette row scrolled into view on keyboard navigation
  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    const selectedEl = listRef.current.querySelector('.ms-palette-item.selected') as HTMLElement | null;
    if (selectedEl && typeof selectedEl.scrollIntoView === 'function') {
      selectedEl.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex, isOpen, items.length]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      const handlerId = 'command-palette-close-handler';
      useBackButtonStore.getState().push(handlerId, () => {
        closePalette();
        return true;
      });
      return () => {
        useBackButtonStore.getState().remove(handlerId);
      };
    }
  }, [isOpen, closePalette]);

  // ── Query Parsing & Dynamic UI ─────────────────────────────
  useEffect(() => {
    if (!isOpen) return;

    if (isInputBox) {
      setItems([]);
      return;
    }

    if (isQuickPick) {
      let next: QuickPickItem[];
      if (quickPickItemsGenerator) {
        next = quickPickItemsGenerator(query);
      } else {
        const txt = query.trim().toLowerCase();
        if (!txt) {
          next = quickPickItems;
        } else {
          next = quickPickItems.filter(
            (i) =>
              i.type === 'separator' ||
              i.label.toLowerCase().includes(txt) ||
              i.inlineDetail?.toLowerCase().includes(txt) ||
              i.description?.toLowerCase().includes(txt),
          );
        }
      }
      setItems(next);
      const firstSelectable = next.findIndex((i) => i.type !== 'separator' && !i.readonly);
      setSelectedIndex(firstSelectable >= 0 ? firstSelectable : 0);
      return;
    }

    let alive = true;
    const { provider, prefix, searchWord } = activeMatch;
    if (!provider) {
      setItems([]);
      return;
    }

    setIsLoading(true);
    Promise.resolve(provider.provideItems(searchWord))
      .then((res) => {
        if (alive) {
          setItems(res);
          const firstSelectable = res.findIndex((i) => i.type !== 'separator' && !i.readonly);
          setSelectedIndex(firstSelectable >= 0 ? firstSelectable : 0);
        }
      })
      .catch((err) => console.error(`[Palette] Provider '${prefix}' crash:`, err))
      .finally(() => {
        if (alive) setIsLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [
    query,
    isOpen,
    activeMatch,
    isQuickPick,
    quickPickItems,
    quickPickItemsGenerator,
    isInputBox,
  ]);

  // ── Keyboard Navigation Controls ──────────────────────────────
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      closePalette();
      e.preventDefault();
      return;
    }

    if (isInputBox) {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (onInputBoxSubmit && query.trim()) {
          const submitFn = onInputBoxSubmit;
          const val = query.trim();
          closePalette();
          submitFn(val);
        }
      }
      return;
    }

    const selectableItems = items.filter((i) => i.type !== 'separator');
    const currentSelectableIndex = selectableItems.indexOf(items[selectedIndex]);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (selectableItems.length === 0) return;
      const nextSelectableIdx = (currentSelectableIndex + 1) % selectableItems.length;
      const actualIdx = items.indexOf(selectableItems[nextSelectableIdx]);
      setSelectedIndex(actualIdx);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (selectableItems.length === 0) return;
      const prevSelectableIdx =
        (currentSelectableIndex - 1 + selectableItems.length) % selectableItems.length;
      const actualIdx = items.indexOf(selectableItems[prevSelectableIdx]);
      setSelectedIndex(actualIdx);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const activeItem = items[selectedIndex];
      if (activeItem && !activeItem.readonly && activeItem.type !== 'separator') {
        handleItemSelect(activeItem);
      }
    }
  };

  const handleItemSelect = (item: QuickPickItem) => {
    if (!item.keepOpen) closePalette();
    if (isQuickPick && onQuickPickSelect) onQuickPickSelect(item);
    else if (item.onSelect) item.onSelect();
  };

  if (!isOpen) return null;

  const placeholderText = isInputBox
    ? inputBoxPlaceholder
    : isQuickPick
      ? quickPickPlaceholder
      : activeMatch.provider?.placeholder ||
        t("Search files by name (type '>' commands, '/' recent, ':' line, '@' symbols, '?' help)");

  return (
    <div className="ms-palette-overlay" onClick={closePalette}>
      <div className="ms-palette-container" onClick={(e) => e.stopPropagation()}>
        <div className="ms-palette-input-wrapper">
          <input
            ref={inputRef}
            type="text"
            className="ms-palette-input"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder={placeholderText}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
          />
        </div>

        <div className="ms-palette-body">
          {isLoading && <div className="ms-palette-loading">{t('Loading operations…')}</div>}

          {isInputBox ? (
            <div
              style={{
                padding: '12px 16px',
                color: 'var(--ms-text-faded)',
                fontSize: '12.5px',
                borderTop: '1px solid var(--ms-border-dark, #242424)',
              }}
            >
              {t('Press')}{' '}
              <span style={{ color: 'var(--ms-accent)', fontWeight: 'bold', fontFamily: 'monospace' }}>
                Enter
              </span>{' '}
              {t('to confirm input or')}{' '}
              <span
                style={{ color: 'var(--ms-text-bright)', fontWeight: 'bold', fontFamily: 'monospace' }}
              >
                Esc
              </span>{' '}
              {t('to dismiss.')}
            </div>
          ) : (
            <div className="ms-palette-list" ref={listRef}>
              {items.map((item, index) => {
                if (item.type === 'separator') {
                  if (item.label) {
                    return (
                      <div key={item.id || index} className="ms-palette-separator-header">
                        {item.label}
                      </div>
                    );
                  }
                  return <div key={item.id || index} className="ms-palette-separator" />;
                }

                const isSelected = index === selectedIndex;
                return (
                  <div
                    key={item.id || index}
                    className={`ms-palette-item ${isSelected ? 'selected' : ''}`}
                    onClick={() => !item.readonly && handleItemSelect(item)}
                    onMouseEnter={() => setSelectedIndex(index)}
                  >
                    <div className="ms-palette-left">
                      {item.languageIconId ? (
                        <div className="ms-palette-icon-left">
                          <PaletteLanguageIcon
                            langId={item.languageIconId}
                            fallbackFileName={item.fileIconName}
                          />
                        </div>
                      ) : item.fileIconName ? (
                        <div className="ms-palette-icon-left">
                          <FileIcon
                            name={item.fileIconName}
                            isDir={Boolean(item.fileIconIsDir)}
                            filePath={item.fileIconPath}
                          />
                        </div>
                      ) : item.iconClass ? (
                        <div className="ms-palette-icon-left">
                          <i className={item.iconClass}></i>
                        </div>
                      ) : item.leftIcon ? (
                        <div className="ms-palette-icon-left">
                          <Icon name={item.leftIcon} size={14} />
                        </div>
                      ) : null}

                      <span
                        className="ms-palette-label"
                        style={item.readonly ? { opacity: 0.6, fontStyle: 'italic' } : {}}
                      >
                        {item.label}
                      </span>

                      {item.inlineDetail && (
                        <span
                          style={{
                            color: 'var(--ms-text-faded)',
                            marginInlineStart: '6px',
                            fontSize: '12px',
                          }}
                        >
                          {item.inlineDetail}
                        </span>
                      )}
                      {item.suffix && (
                        <span
                          style={{
                            color: 'var(--ms-text-faded)',
                            fontStyle: 'italic',
                            marginInlineStart: '6px',
                            fontSize: '12px',
                            opacity: 0.7,
                          }}
                        >
                          {item.suffix}
                        </span>
                      )}
                      {item.description && (
                        <span className="ms-palette-description">{item.description}</span>
                      )}
                    </div>

                    <div className="ms-palette-right">
                      {item.shortcut ? (
                        <span className="ms-palette-shortcut">{item.shortcut}</span>
                      ) : item.rightIcon ? (
                        <div
                          className="ms-palette-icon-right"
                          onClick={(e) => {
                            e.stopPropagation();
                            item.onRightIconClick?.(e);
                          }}
                        >
                          <Icon name={item.rightIcon} size={14} />
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}

              {!isLoading && items.length === 0 && (
                <div className="ms-palette-no-results">{t('No matching results found')}</div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};