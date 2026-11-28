// src/ui/components/ImageSelect/ImageSelect.tsx

import React, { memo, useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import './ImageSelect.css';

export interface ImageSelectOption {
  value: string | number | boolean;
  label: string;
  image?: string;
  description?: string;
  markdownDescription?: string;
}

export interface ImageSelectProps {
  options: ImageSelectOption[];
  value: string | number | boolean;
  onChange: (value: string | number | boolean) => void;
  ariaLabel?: string;
}

/**
 * Resolves an option image source:
 * - Full URLs (`https://...`, `http://...`, `data:...`, `blob:...`) are used as-is.
 * - Leading-slash paths (`/settings-icons/...`) are used as-is.
 * - Bare filenames or relative paths (`menu.png`, `settings-icons/menu.png`) resolve under `/settings-icons/`.
 */
export function resolveSettingImageUrl(src?: string): string | null {
  if (!src || !src.trim()) return null;
  const trimmed = src.trim();
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }
  if (trimmed.startsWith('settings-icons/')) {
    return `/${trimmed}`;
  }
  return `/settings-icons/${trimmed}`;
}

function isSameOptionValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'boolean' || typeof b === 'boolean') {
    return String(a) === String(b);
  }
  return String(a) === String(b);
}

const ImageSelectCard: React.FC<{
  option: ImageSelectOption;
  selected: boolean;
  onSelect: () => void;
}> = memo(({ option, selected, onSelect }) => {
  const [failed, setFailed] = useState(false);
  const resolvedSrc = resolveSettingImageUrl(option.image);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect();
    }
  };

  return (
    <div
      role="radio"
      aria-checked={selected}
      tabIndex={0}
      className={`ms-image-select-card${selected ? ' ms-image-select-card--selected' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      onKeyDown={handleKeyDown}
      title={option.label}
    >
      <div className="ms-image-select-thumb">
        {resolvedSrc && !failed ? (
          <img
            className="ms-image-select-img"
            src={resolvedSrc}
            alt={option.label}
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={() => setFailed(true)}
          />
        ) : (
          <div className="ms-image-select-fallback">
            <Icon name="file-media" size={26} />
            <span>{option.label}</span>
          </div>
        )}

        {selected && (
          <div className="ms-image-select-check" aria-hidden="true">
            <Icon name="check" size={13} color="#ffffff" />
          </div>
        )}
      </div>

      <span className="ms-image-select-label">{option.label}</span>
    </div>
  );
});

export const ImageSelect: React.FC<ImageSelectProps> = memo(
  ({ options, value, onChange, ariaLabel }) => {
    return (
      <div
        role="radiogroup"
        aria-label={ariaLabel}
        className="ms-image-select-strip"
      >
        {options.map((opt, idx) => {
          const selected = isSameOptionValue(value, opt.value);
          return (
            <ImageSelectCard
              key={`${String(opt.value)}-${idx}`}
              option={opt}
              selected={selected}
              onSelect={() => onChange(opt.value)}
            />
          );
        })}
      </div>
    );
  },
);
