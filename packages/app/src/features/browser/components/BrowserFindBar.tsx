// src/features/browser/components/BrowserFindBar.tsx

import React, { useEffect, useRef } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import type { BrowserFindState } from '../types';

interface BrowserFindBarProps {
  findState: BrowserFindState;
  onQueryChange: (query: string) => void;
  onToggleCase: () => void;
  onToggleWholeWord: () => void;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}

export const BrowserFindBar: React.FC<BrowserFindBarProps> = ({
  findState,
  onQueryChange,
  onToggleCase,
  onToggleWholeWord,
  onPrev,
  onNext,
  onClose,
}) => {
  useLocale();
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (findState.open) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [findState.open]);

  if (!findState.open) return null;

  return (
    <div className="ms-browser-findbar" role="search" aria-label={t('Find in page')}>
      <input
        ref={inputRef}
        type="text"
        className="ms-browser-find-input"
        value={findState.query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (e.shiftKey) onPrev();
            else onNext();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
        placeholder={t('Find in page…')}
      />
      <span className="ms-browser-find-count">
        {findState.matchCount > 0 ? `${findState.activeIndex}/${findState.matchCount}` : '0/0'}
      </span>
      <button
        type="button"
        className={`ms-browser-icon-btn ${findState.caseSensitive ? 'is-active' : ''}`}
        style={{ width: 28, height: 28, minWidth: 28 }}
        onClick={onToggleCase}
        title={t('Match Case')}
        aria-label={t('Match Case')}
      >
        <Icon name="case-sensitive" size={14} />
      </button>
      <button
        type="button"
        className={`ms-browser-icon-btn ${findState.wholeWord ? 'is-active' : ''}`}
        style={{ width: 28, height: 28, minWidth: 28 }}
        onClick={onToggleWholeWord}
        title={t('Match Whole Word')}
        aria-label={t('Match Whole Word')}
      >
        <Icon name="whole-word" size={14} />
      </button>
      <button
        type="button"
        className="ms-browser-icon-btn"
        style={{ width: 28, height: 28, minWidth: 28 }}
        onClick={onPrev}
        title={t('Previous Match')}
        aria-label={t('Previous Match')}
      >
        <Icon name="chevron-up" size={15} />
      </button>
      <button
        type="button"
        className="ms-browser-icon-btn"
        style={{ width: 28, height: 28, minWidth: 28 }}
        onClick={onNext}
        title={t('Next Match')}
        aria-label={t('Next Match')}
      >
        <Icon name="chevron-down" size={15} />
      </button>
      <button
        type="button"
        className="ms-browser-icon-btn"
        style={{ width: 28, height: 28, minWidth: 28 }}
        onClick={onClose}
        title={t('Close Find')}
        aria-label={t('Close Find')}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
};
