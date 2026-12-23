import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { haptic } from '@monostudio/editor';
import './Select.css';
import { Icon } from '../Icon/IconRegistry';
import { getZoomedClientRect, getZoomedViewportSize } from '@/core/display/dpiScale';

/**
 * Defines the structure for an individual option inside the Select component.
 */
export interface SelectOption {
  /** The technical value associated with the option */
  value: string;
  /** The display label shown to the user */
  label: string;
  /** Optional secondary details shown alongside the label */
  description?: string;
  /** Optional element rendered on the left side of the option */
  leftIcon?: React.ReactNode;
  /** Optional element rendered on the right side of the option */
  rightIcon?: React.ReactNode;
  /** Determines if the individual option is interactive */
  disabled?: boolean;
  /** Renders the option label with strikethrough styling (e.g. overridden by another setting) */
  strikethrough?: boolean;
}

/**
 * Properties configuration for the Select component.
 */
interface SelectProps {
  /** List of options to be rendered inside the dropdown */
  options: SelectOption[];
  /** The currently selected value */
  value: string;
  /** Callback triggered when a new option is selected */
  onChange: (value: string) => void;
  /** Inline styles applied directly to the outer container */
  style?: React.CSSProperties;
  /** Custom class names to append to the outer container */
  className?: string;
  /** If true, wraps long text labels instead of truncating them */
  wrapOptions?: boolean;
  /** Controls where the dropdown menu opens relative to the trigger button */
  placement?: 'top' | 'bottom';
  /** If true, disables the entire component and prevents interaction */
  disabled?: boolean;
  /** Renders dropdown in a fixed document.body portal so overflow:hidden containers do not clip it */
  portal?: boolean;
  /** Compact density styling (e.g. for toolbars / Device Mode bar) */
  compact?: boolean;
  /** Accessible label for the trigger */
  ariaLabel?: string;
}

interface PortalPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  fontSize?: string;
  fontWeight?: string;
  fontFamily?: string;
  lineHeight?: string;
}

/**
 * A highly customizable dropdown select component designed for application settings and toolbars.
 */
export const Select: React.FC<SelectProps> = ({
  options,
  value,
  onChange,
  style,
  className = '',
  wrapOptions = false,
  placement = 'bottom',
  disabled = false,
  portal = false,
  compact = false,
  ariaLabel,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [portalPos, setPortalPos] = useState<PortalPosition | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const updatePortalPosition = useCallback(() => {
    if (!portal || !triggerRef.current || typeof window === 'undefined') return;
    const rect = getZoomedClientRect(triggerRef.current);
    const viewport = getZoomedViewportSize();
    const vw = viewport.width || 360;
    const vh = viewport.height || 640;
    const width = Math.max(rect.width, 160);
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    const spaceBelow = Math.max(0, vh - rect.bottom - 12);
    const spaceAbove = Math.max(0, rect.top - 12);
    const effectivePlacement: 'top' | 'bottom' =
      placement === 'top'
        ? spaceAbove < 140 && spaceBelow > spaceAbove
          ? 'bottom'
          : 'top'
        : spaceBelow < 180 && spaceAbove > spaceBelow
          ? 'top'
          : 'bottom';

    const labelEl = triggerRef.current.querySelector('.ms-select-trigger-label') as HTMLElement | null;
    const cs = window.getComputedStyle(labelEl || triggerRef.current);
    const typography = {
      fontSize: cs.fontSize || undefined,
      fontWeight: cs.fontWeight || undefined,
      fontFamily: cs.fontFamily || undefined,
      lineHeight: cs.lineHeight || undefined,
    };

    if (effectivePlacement === 'top') {
      setPortalPos({
        left,
        width,
        bottom: vh - rect.top + 4,
        maxHeight: Math.max(100, Math.min(250, spaceAbove)),
        ...typography,
      });
    } else {
      setPortalPos({
        left,
        width,
        top: rect.bottom + 4,
        maxHeight: Math.max(100, Math.min(250, spaceBelow)),
        ...typography,
      });
    }
  }, [portal, placement]);

  // Closes the dropdown menu automatically when clicking outside both trigger and dropdown portal
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (event: MouseEvent | PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (dropdownRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    document.addEventListener('pointerdown', handleClickOutside, true);
    document.addEventListener('mousedown', handleClickOutside, true);
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside, true);
      document.removeEventListener('mousedown', handleClickOutside, true);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !portal) return;
    updatePortalPosition();
    window.addEventListener('resize', updatePortalPosition);
    window.addEventListener('scroll', updatePortalPosition, true);
    return () => {
      window.removeEventListener('resize', updatePortalPosition);
      window.removeEventListener('scroll', updatePortalPosition, true);
    };
  }, [isOpen, portal, updatePortalPosition]);

  const selectedOption = options.find((opt) => opt.value === value) || options[0];

  const dropdownContent = (
    <div
      ref={dropdownRef}
      className={`ms-select-dropdown ${placement} ${compact ? 'compact' : ''} ${portal ? 'portal' : ''}`}
      style={
        portal && portalPos
          ? {
              position: 'fixed',
              left: portalPos.left,
              width: portalPos.width,
              top: portalPos.top,
              bottom: portalPos.bottom,
              maxHeight: portalPos.maxHeight,
              fontSize: portalPos.fontSize,
              fontWeight: portalPos.fontWeight,
              fontFamily: portalPos.fontFamily,
              lineHeight: portalPos.lineHeight,
              zIndex: 200100,
            }
          : undefined
      }
      role="listbox"
    >
      {options.map((opt) => (
        <div
          key={opt.value}
          role="option"
          aria-selected={opt.value === value}
          className={`ms-select-option ${opt.value === value ? 'selected' : ''} ${wrapOptions ? 'wrap' : 'nowrap'} ${opt.disabled ? 'disabled' : ''}`}
          onClick={() => {
            if (opt.disabled) return;
            haptic('selection');
            onChange(opt.value);
            setIsOpen(false);
          }}
        >
          {opt.leftIcon && <span className="ms-select-icon">{opt.leftIcon}</span>}

          <span
            className={`ms-select-option-label${opt.strikethrough ? ' strikethrough' : ''}`}
            title={opt.label}
            style={{ maxWidth: wrapOptions ? 'none' : opt.description ? '80%' : '100%' }}
          >
            {opt.label}
          </span>

          {opt.description && (
            <span className="ms-select-option-desc" title={opt.description}>
              {opt.description}
            </span>
          )}

          {opt.rightIcon && <span className="ms-select-icon right">{opt.rightIcon}</span>}
        </div>
      ))}
    </div>
  );

  return (
    <div
      className={`ms-select-container ${className} ${compact ? 'compact' : ''} ${disabled ? 'disabled' : ''}`}
      ref={containerRef}
      style={style}
    >
      {/* Trigger Button */}
      <div
        ref={triggerRef}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        className={`ms-select-trigger ${isOpen ? 'active' : ''} ${disabled ? 'disabled' : ''}`}
        onClick={() => {
          if (disabled) return;
          haptic('selection');
          if (!isOpen && portal) {
            updatePortalPosition();
          }
          setIsOpen((prev) => !prev);
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            haptic('selection');
            if (!isOpen && portal) updatePortalPosition();
            setIsOpen((prev) => !prev);
          } else if (e.key === 'Escape' && isOpen) {
            e.stopPropagation();
            setIsOpen(false);
          }
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', overflow: 'hidden' }}>
          {selectedOption?.leftIcon && <span className="ms-select-icon">{selectedOption.leftIcon}</span>}
          <span
            className={`ms-select-trigger-label${selectedOption?.strikethrough ? ' strikethrough' : ''}`}
            title={selectedOption?.label}
          >
            {selectedOption?.label}
          </span>
        </div>
        <Icon name="chevron-down" size={14} />
      </div>

      {/* Dropdown Menu */}
      {isOpen &&
        !disabled &&
        (portal && typeof document !== 'undefined'
          ? createPortal(dropdownContent, document.body)
          : dropdownContent)}
    </div>
  );
};