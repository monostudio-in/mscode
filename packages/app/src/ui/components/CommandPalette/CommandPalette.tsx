// src/ui/components/CommandPalette/CommandPalette.tsx

import React, { useState, useEffect, useRef, useMemo, useLayoutEffect } from 'react';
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

/**
 * Renders the faded description/information text inside a Command Palette row.
 * By default it stays stationary with ellipsis so the label is always protected first.
 * When `active` is true (on touch-hold or mouse hover) AND the text overflows its box,
 * it smoothly infinite-scrolls to the left without ellipsis so the user can read everything.
 */
const MarqueeDescription: React.FC<{ text: string; active: boolean }> = ({ text, active }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [durationSec, setDurationSec] = useState(6);

  useLayoutEffect(() => {
    if (!active) {
      setOverflowing(false);
      return;
    }
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;

    const textWidth = measure.scrollWidth;
    const boxWidth = container.clientWidth;
    if (textWidth > boxWidth + 1) {
      setOverflowing(true);
      // Smooth, readable scroll speed (~46px/sec)
      setDurationSec(Math.max(4.2, (textWidth + 28) / 46));
    } else {
      setOverflowing(false);
    }
  }, [active, text]);

  const showMarquee = active && overflowing;

  return (
    <div
      ref={containerRef}
      className={`ms-palette-description-wrap ${showMarquee ? 'is-marquee' : ''}`}
    >
      {/* Hidden/inline measurement span when active, or normal static text */}
      {showMarquee ? (
        <span
          className="ms-palette-description-marquee-track"
          style={{ animationDuration: `${durationSec}s` }}
        >
          <span className="ms-palette-description-marquee-copy">{text}</span>
          <span className="ms-palette-description-marquee-copy" aria-hidden="true">
            {text}
          </span>
        </span>
      ) : (
        <span ref={measureRef} className="ms-palette-description">
          {text}
        </span>
      )}
    </div>
  );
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

function isSeparatorItem(item: QuickPickItem | undefined): boolean {
  if (!item) return false;
  return item.type === 'separator' || (item as { kind?: string }).kind === 'separator';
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
  const [marqueeIndex, setMarqueeIndex] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const holdTimerRef = useRef<number | null>(null);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  const activeMatch = useMemo(() => matchPaletteProvider(query, providers), [query, providers]);

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  // Stop marquee immediately when palette closes, query changes, or item list updates
  useEffect(() => {
    setMarqueeIndex(null);
    clearHoldTimer();
  }, [isOpen, query, items]);

  // Stop infinite marquee immediately whenever the user touches anywhere else
  useEffect(() => {
    if (marqueeIndex === null) return;
    const stopOnTouchElsewhere = (e: Event) => {
      const target = e.target as HTMLElement | null;
      const row = target?.closest?.('[data-palette-index]') as HTMLElement | null;
      const idxAttr = row?.getAttribute('data-palette-index');
      if (idxAttr === null || idxAttr === undefined || Number(idxAttr) !== marqueeIndex) {
        setMarqueeIndex(null);
      }
    };
    document.addEventListener('touchstart', stopOnTouchElsewhere, { capture: true, passive: true });
    document.addEventListener('pointerdown', stopOnTouchElsewhere, { capture: true, passive: true });
    return () => {
      document.removeEventListener('touchstart', stopOnTouchElsewhere, { capture: true });
      document.removeEventListener('pointerdown', stopOnTouchElsewhere, { capture: true });
    };
  }, [marqueeIndex]);

  useEffect(() => {
    return () => clearHoldTimer();
  }, []);

  useEffect(() => {
    if (isOpen && items.length > 0 && items[selectedIndex]) {
      const currentItem = items[selectedIndex];
      if (isSeparatorItem(currentItem) || currentItem.readonly) return;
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
      if (document.activeElement instanceof HTMLElement && document.activeElement !== inputRef.current) {
        document.activeElement.blur?.();
      }
      inputRef.current?.focus();
      const tId = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(tId);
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
              isSeparatorItem(i) ||
              i.label.toLowerCase().includes(txt) ||
              i.inlineDetail?.toLowerCase().includes(txt) ||
              i.description?.toLowerCase().includes(txt),
          );
        }
      }
      setItems(next);
      const firstSelectable = next.findIndex((i) => !isSeparatorItem(i) && !i.readonly);
      setSelectedIndex(firstSelectable >= 0 ? firstSelectable : -1);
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
          const firstSelectable = res.findIndex((i) => !isSeparatorItem(i) && !i.readonly);
          setSelectedIndex(firstSelectable >= 0 ? firstSelectable : -1);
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

    const selectableItems = items.filter((i) => !isSeparatorItem(i) && !i.readonly);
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
      if (activeItem && !activeItem.readonly && !isSeparatorItem(activeItem)) {
        handleItemSelect(activeItem);
      }
    }
  };

  const handleItemSelect = (item: QuickPickItem) => {
    if (!item.keepOpen) closePalette();
    if (isQuickPick && onQuickPickSelect) onQuickPickSelect(item);
    else if (item.onSelect) item.onSelect();
  };

  const handleRowTouchStart = (index: number, item: QuickPickItem, e: React.TouchEvent) => {
    clearHoldTimer();
    suppressNextClickRef.current = false;
    if (marqueeIndex !== null && marqueeIndex !== index) {
      setMarqueeIndex(null);
    }
    const touch = e.touches[0];
    if (!touch) return;
    touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };

    if (!item.description) return;
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      suppressNextClickRef.current = true;
      setMarqueeIndex(index);
    }, 260);
  };

  const handleRowTouchMove = (e: React.TouchEvent) => {
    if (!touchStartPosRef.current || holdTimerRef.current === null) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dx = Math.abs(touch.clientX - touchStartPosRef.current.x);
    const dy = Math.abs(touch.clientY - touchStartPosRef.current.y);
    if (dx > 8 || dy > 8) {
      clearHoldTimer();
    }
  };

  const handleRowTouchEnd = () => {
    clearHoldTimer();
    touchStartPosRef.current = null;
    if (suppressNextClickRef.current) {
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 360);
    }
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
            onPaste={(e) => e.stopPropagation()}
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
                if (isSeparatorItem(item)) {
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
                const isMarqueeActive = index === marqueeIndex;
                return (
                  <div
                    key={item.id || index}
                    data-palette-index={index}
                    className={`ms-palette-item ${isSelected ? 'selected' : ''} ${isMarqueeActive ? 'marquee-active' : ''}`}
                    onClick={() => {
                      if (suppressNextClickRef.current) {
                        suppressNextClickRef.current = false;
                        return;
                      }
                      if (!item.readonly) handleItemSelect(item);
                    }}
                    onTouchStart={(e) => handleRowTouchStart(index, item, e)}
                    onTouchMove={handleRowTouchMove}
                    onTouchEnd={handleRowTouchEnd}
                    onTouchCancel={handleRowTouchEnd}
                    onContextMenu={(e) => {
                      if (item.description) e.preventDefault();
                    }}
                    onPointerEnter={(e) => {
                      if (e.pointerType === 'mouse' && item.description) {
                        setMarqueeIndex(index);
                      }
                    }}
                    onPointerLeave={(e) => {
                      if (e.pointerType === 'mouse') {
                        setMarqueeIndex((cur) => (cur === index ? null : cur));
                      }
                    }}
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
                        <span className="ms-palette-inline-detail">
                          {item.inlineDetail}
                        </span>
                      )}
                      {item.suffix && (
                        <span className="ms-palette-suffix">
                          {item.suffix}
                        </span>
                      )}
                      {item.description && (
                        <MarqueeDescription
                          text={item.description}
                          active={isMarqueeActive}
                        />
                      )}
                    </div>

                    {(item.shortcut || item.rightIcon) && (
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
                    )}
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