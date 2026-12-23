import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { getZoomedClientRect, getZoomedViewportSize } from '@/core/display/dpiScale';
import { t, useLocale } from '@/core/l10n';
import './SuggestPalette.css';

export interface SuggestPaletteItem {
  id: string;
  label: string;
  description?: string;
  detail?: string;
  icon?: string | React.ReactNode;
  matchIndices?: number[];
  insertText?: string;
}

export interface SuggestPaletteProps {
  open: boolean;
  items: SuggestPaletteItem[];
  selectedIndex: number;
  anchorRef?: React.RefObject<HTMLElement | null>;
  anchorEl?: HTMLElement | null;
  placement?: 'auto' | 'top' | 'bottom';
  footerHint?: string;
  ariaLabel?: string;
  onSelectIndex?: (index: number) => void;
  onAccept: (item: SuggestPaletteItem, index: number) => void;
  onInteractStart?: () => void;
}

function renderHighlighted(label: string, indices?: number[]) {
  if (!indices || indices.length === 0) return label;
  const set = new Set(indices);
  return (
    <>
      {Array.from(label).map((ch, idx) =>
        set.has(idx) ? (
          <span key={idx} className="ms-suggest-palette-match">
            {ch}
          </span>
        ) : (
          <React.Fragment key={idx}>{ch}</React.Fragment>
        ),
      )}
    </>
  );
}

export const SuggestPalette: React.FC<SuggestPaletteProps> = ({
  open,
  items,
  selectedIndex,
  anchorRef,
  anchorEl,
  placement = 'top',
  footerHint,
  ariaLabel,
  onSelectIndex,
  onAccept,
  onInteractStart,
}) => {
  useLocale();
  const resolvedFooterHint = footerHint ?? t('Tab to insert · Enter to run');
  const resolvedAriaLabel = ariaLabel ?? t('Suggestions');
  const paletteRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; above: boolean } | null>(null);

  const safeIndex = items.length > 0 ? Math.max(0, Math.min(selectedIndex, items.length - 1)) : 0;

  useLayoutEffect(() => {
    if (!open || items.length === 0 || typeof window === 'undefined') {
      setPos(null);
      return;
    }

    const update = () => {
      const target = anchorEl ?? anchorRef?.current;
      if (!target) return;
      const rect = getZoomedClientRect(target);
      const viewport = getZoomedViewportSize();
      const estHeight = Math.min(256, items.length * 28 + 34);
      const spaceBelow = viewport.height - rect.bottom - 10;
      const spaceAbove = rect.top - 10;
      const above =
        placement === 'top'
          ? spaceAbove >= Math.min(120, estHeight) || spaceAbove >= spaceBelow
          : placement === 'bottom'
            ? false
            : spaceBelow < estHeight && spaceAbove > spaceBelow;
      const width = Math.max(200, Math.min(360, Math.max(rect.width, 220)));
      let left = rect.left;
      if (left + width > viewport.width - 8) {
        left = Math.max(8, viewport.width - width - 8);
      }
      const top = above ? Math.max(8, rect.top - estHeight - 4) : rect.bottom + 4;
      setPos({ left, top, width, above });
    };

    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, items.length, anchorEl, anchorRef, placement]);

  useEffect(() => {
    if (!open || !paletteRef.current) return;
    const el = paletteRef.current.querySelector<HTMLElement>(`[data-ms-suggest-idx="${safeIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [open, safeIndex]);

  if (!open || items.length === 0 || !pos || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={paletteRef}
      className={`ms-suggest-palette${pos.above ? ' ms-suggest-palette--above' : ''}`}
      role="listbox"
      aria-label={resolvedAriaLabel}
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        width: `${pos.width}px`,
      }}
      onMouseDown={(e) => {
        e.preventDefault();
        onInteractStart?.();
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        onInteractStart?.();
      }}
    >
      <div className="ms-suggest-palette-list">
        {items.map((item, idx) => {
          const active = idx === safeIndex;
          return (
            <div
              key={item.id}
              data-ms-suggest-idx={idx}
              role="option"
              aria-selected={active}
              className={`ms-suggest-palette-row${active ? ' is-focused' : ''}`}
              onMouseEnter={() => onSelectIndex?.(idx)}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onAccept(item, idx);
              }}
            >
              {item.icon !== undefined && (
                <span className="ms-suggest-palette-icon">
                  {typeof item.icon === 'string' ? <Icon name={item.icon as any} size={13} /> : item.icon}
                </span>
              )}
              <span className="ms-suggest-palette-main">
                <span className="ms-suggest-palette-label">
                  {renderHighlighted(item.label, item.matchIndices)}
                </span>
                {item.description && (
                  <span className="ms-suggest-palette-desc">{item.description}</span>
                )}
              </span>
              {item.detail && <span className="ms-suggest-palette-detail">{item.detail}</span>}
            </div>
          );
        })}
      </div>
      <div className="ms-suggest-palette-footer">
        <span>
          <Icon name="sparkle" size={11} />
          <span>{resolvedFooterHint}</span>
        </span>
        <span className="ms-suggest-palette-count">
          {safeIndex + 1}/{items.length}
        </span>
      </div>
    </div>,
    document.body,
  );
};
