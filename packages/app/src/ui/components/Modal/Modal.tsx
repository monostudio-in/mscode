// src/ui/components/Modal/Modal.tsx
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon/IconRegistry';
import type { IconName } from '../Icon/IconRegistry';
import { Button } from '../Button/Button';
import './Modal.css';

export type ModalPresentation = 'modal' | 'page';

/**
 * Configuration schema for the MS Code Native Modal Component.
 */
export interface ModalProps {
  /** Controls the visibility state of the modal viewport overlay. */
  isOpen: boolean;

  /** Primary header title string displayed at the top left of the modal wrapper. */
  title: string;

  /**
   * Optional icon token from the Codicon registry to be positioned right before the header title.
   * @example 'info', 'gear', 'warning'
   */
  iconName?: IconName | string;

  /**
   * Triggers immediately when clicking the close (X) icon button or hitting the `Escape` key.
   * Use this boundary frame callback to revert the `isOpen` state flag to false.
   */
  onClose: () => void;

  /** Inside markup nodes rendered straight within the scrollable content container body view layer. */
  children: React.ReactNode;

  /** Optional icon actions rendered in the top-right header directly beside the Close button. */
  headerActions?: React.ReactNode;

  /**
   * Target action components (like Buttons) to append sequentially inside the sticky lower bottom panel zone.
   */
  footerActions?: React.ReactNode;

  /**
   * Presentation mode:
   * - `'modal'` (default) — centered dialog card
   * - `'page'` — full-screen surface with Android activity-style slide
   */
  type?: ModalPresentation;

  /**
   * Dialog size preset (ignored in `type="page"` which is always full-screen).
   * - `'auto'` (default) — existing 540px dialog width
   * - `'large'` — wide content dialog (up to 920px × 720px)
   * - `'fullscreen'` — nearly full-viewport dialog
   */
  size?: 'auto' | 'large' | 'fullscreen';

  /** Whether clicking the backdrop closes dialog mode. Defaults to `true` for backward compatibility. */
  closeOnBackdrop?: boolean;

  /** Whether pressing Escape closes the modal. Defaults to `true`. */
  closeOnEscape?: boolean;

  /** Optional extra class on the dialog/page shell. */
  className?: string;

  /** Optional extra class on the modal body container (e.g., non-scrolling canvas host). */
  bodyClassName?: string;
}

const PAGE_EXIT_MS = 210;
const DIALOG_EXIT_MS = 180;

const CloseSvgIcon: React.FC = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </svg>
);

/**
 * Native MS Code Modal / Page overlay.
 * Portaled into `document.body` so ancestor transforms/containment never trap `position: fixed`.
 * Uses theme CSS variables (`--ms-bg-main`, `--ms-border-light`, …).
 */
export const Modal: React.FC<ModalProps> = ({
  isOpen,
  title,
  iconName,
  onClose,
  children,
  headerActions,
  footerActions,
  type = 'modal',
  size = 'auto',
  closeOnBackdrop = true,
  closeOnEscape = true,
  className = '',
  bodyClassName = '',
}) => {
  const [mounted, setMounted] = useState(isOpen);
  const [closing, setClosing] = useState(false);
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);

  useEffect(() => {
    if (isOpen) {
      setMounted(true);
      setClosing(false);
      return;
    }
    if (!mounted) return;
    setClosing(true);
    const exitMs = type === 'page' ? PAGE_EXIT_MS : DIALOG_EXIT_MS;
    const t = setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, exitMs);
    return () => clearTimeout(t);
  }, [isOpen, type]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!mounted || !closeOnEscape) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen && !closing) onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [mounted, isOpen, closing, closeOnEscape, onClose]);

  // Keyboard-aware height tracking via window.visualViewport for page/fullscreen modals
  useEffect(() => {
    if (!mounted || type !== 'page' || typeof window === 'undefined' || !window.visualViewport) {
      return;
    }
    const vv = window.visualViewport;
    const sync = () => setViewportHeight(Math.round(vv.height));
    vv.addEventListener('resize', sync);
    const raf = requestAnimationFrame(sync);
    return () => {
      cancelAnimationFrame(raf);
      vv.removeEventListener('resize', sync);
    };
  }, [mounted, type]);

  if (!mounted) return null;

  const isPage = type === 'page';
  const sizeClass =
    !isPage && size === 'large'
      ? 'ms-modal-dialog--large'
      : !isPage && size === 'fullscreen'
        ? 'ms-modal-dialog--fullscreen'
        : '';
  const shellClass = isPage
    ? `ms-modal-page${closing ? ' ms-modal-page--closing' : ''} ${className}`.trim()
    : `ms-modal-dialog ${sizeClass}${closing ? ' ms-modal-dialog--closing' : ''} ${className}`.trim();

  const stopBubble = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const modalNode = (
    <div
      className={[
        'ms-modal-backdrop',
        isPage ? 'ms-modal-backdrop--page' : '',
        closing ? 'ms-modal-backdrop--closing' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={isPage && viewportHeight ? { height: `${viewportHeight}px` } : undefined}
      onMouseDown={(e) => {
        e.stopPropagation();
        // click outside closes only for dialog mode when closeOnBackdrop is true
        if (!isPage && closeOnBackdrop && e.target === e.currentTarget && !closing) onClose();
      }}
      onClick={stopBubble}
      onTouchStart={stopBubble}
      onTouchMove={stopBubble}
      onTouchEnd={stopBubble}
      onTouchCancel={stopBubble}
      onContextMenu={stopBubble}
    >
      <div
        className={shellClass}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="ms-modal-header">
          <div className="ms-modal-title">
            {iconName && <Icon name={iconName as any} size={16} />}
            <span>{title}</span>
          </div>
          <div className="ms-modal-header-actions">
            {headerActions}
            <Button
              variant="ghost"
              iconOnly
              className="ms-modal-header-btn"
              onClick={() => !closing && onClose()}
              title="Close"
              aria-label="Close"
            >
              <CloseSvgIcon />
            </Button>
          </div>
        </div>

        <div className={`ms-modal-body ${bodyClassName}`.trim()}>{children}</div>

        {footerActions && <div className="ms-modal-footer">{footerActions}</div>}
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
};
