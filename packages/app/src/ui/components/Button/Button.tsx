// src/ui/components/Button/Button.tsx
import React, { useCallback } from 'react';
import { haptic } from '@monostudio/editor';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import './Button.css';

type ButtonHapticStyle = NonNullable<Parameters<typeof haptic>[0]>;

export interface ButtonSplitProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className'> {
  icon?: React.ReactNode;
  iconPosition?: 'left' | 'right';
  label?: React.ReactNode;
  className?: string;
  /** Shows a spinner inside this split segment and disables it. */
  loading?: boolean;
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'type1' | 'type2' | 'ghost' | 'danger';
  icon?: React.ReactNode;
  iconPosition?: 'left' | 'right';
  fullWidth?: boolean;
  narrow?: boolean;
  iconOnly?: boolean;
  radius?: string;
  customStyle?: React.CSSProperties;
  /** Shows a spinner inside the button and disables interaction while true. */
  loading?: boolean;
  /** Optional spinner size in px (default: 14). */
  loadingSize?: number;
  /** Disable default Android scale-up press feedback and light haptic. */
  disableFeedback?: boolean;
  /** Haptic intensity on press (default: 'soft'). */
  hapticStyle?: ButtonHapticStyle;

  // Dynamic Split Support
  splits?: ButtonSplitProps[];
  splitRatios?: number[];        // e.g. [6, 1] or [1, 3, 1]
  splitGap?: string | number;    // e.g. '1px'
}

export const Button: React.FC<ButtonProps> = ({
  children,
  variant = 'type2',
  icon,
  iconPosition = 'left',
  fullWidth = false,
  narrow = false,
  iconOnly = false,
  radius,
  customStyle,
  className = '',
  loading = false,
  loadingSize = 14,
  disableFeedback = false,
  hapticStyle = 'soft',
  splits,
  splitRatios,
  splitGap = '1px',
  onPointerDown,
  disabled,
  type = 'button',
  ...props
}) => {
  const triggerFeedback = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>, isDisabled?: boolean) => {
      if (isDisabled || disableFeedback) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      haptic(hapticStyle);
    },
    [disableFeedback, hapticStyle],
  );

  const variantClass =
    variant === 'type1'
      ? 'ms-btn-type-1'
      : variant === 'ghost'
        ? 'ms-btn-ghost'
        : variant === 'danger'
          ? 'ms-btn-danger'
          : 'ms-btn-type-2';

  const renderSpinner = (size = loadingSize) => (
    <Icon name="loading" size={size} className="ms-btn-spinner" />
  );

  // ── Render Split Layout ─────────────────────────────────────────
  if (splits && splits.length > 0) {
    const gridTemplateColumns = splitRatios
      ? splitRatios.map((r) => `${r}fr`).join(' ')
      : splits.map(() => '1fr').join(' ');

    const containerClasses = [
      'ms-btn-split-container',
      variantClass,
      fullWidth ? 'ms-btn-full-width' : '',
      loading ? 'ms-btn--loading' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div
        className={containerClasses}
        aria-busy={loading || undefined}
        style={{
          gridTemplateColumns,
          gap: splitGap,
          borderRadius: radius || (variant === 'type1' ? '1px' : '2px'),
          ...customStyle,
        }}
      >
        {splits.map((split, idx) => {
          const segLoading = Boolean(split.loading || (loading && idx === 0));
          const segDisabled = Boolean(split.disabled || disabled || loading || split.loading);
          const segIcon = segLoading ? renderSpinner() : split.icon;
          const segIconPos = split.iconPosition ?? 'left';
          return (
            <button
              key={idx}
              type={split.type ?? 'button'}
              data-ms-haptic={disableFeedback || segDisabled ? 'none' : 'handled'}
              aria-busy={segLoading || undefined}
              className={[
                'ms-btn-split-segment',
                !disableFeedback ? 'ms-btn--feedback' : '',
                segLoading ? 'ms-btn--loading' : '',
                split.className || '',
              ]
                .filter(Boolean)
                .join(' ')}
              onPointerDown={(e) => {
                triggerFeedback(e, segDisabled);
                split.onPointerDown?.(e);
              }}
              onClick={segDisabled ? undefined : split.onClick}
              disabled={segDisabled}
              title={split.title}
              style={split.style}
            >
              {segIcon && segIconPos !== 'right' && segIcon}
              {split.label}
              {split.children}
              {segIcon && segIconPos === 'right' && segIcon}
            </button>
          );
        })}
      </div>
    );
  }

  // ── Render Normal Button ────────────────────────────────────────
  const effectiveDisabled = Boolean(disabled || loading);
  const classes = [
    'ms-btn',
    variantClass,
    iconOnly ? 'ms-btn-icon-only' : '',
    !disableFeedback ? 'ms-btn--feedback' : '',
    fullWidth ? 'ms-btn-full-width' : '',
    loading ? 'ms-btn--loading' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const defaultPadding = iconOnly
    ? '6px'
    : narrow
      ? '4px 8px'
      : variant === 'ghost' || variant === 'danger'
        ? '6px 10px'
        : '6px 12px';

  const defaultRadius =
    radius || (variant === 'ghost' || variant === 'danger' ? '8px' : variant === 'type1' ? '1px' : '2px');

  const finalStyle: React.CSSProperties = {
    borderRadius: defaultRadius,
    padding: defaultPadding,
    ...customStyle,
  };

  const resolvedIcon = loading ? renderSpinner() : icon;

  return (
    <button
      type={type}
      disabled={effectiveDisabled}
      aria-busy={loading || undefined}
      data-ms-haptic={disableFeedback || effectiveDisabled ? 'none' : 'handled'}
      className={classes}
      style={finalStyle}
      onPointerDown={(e) => {
        triggerFeedback(e, effectiveDisabled);
        onPointerDown?.(e);
      }}
      {...props}
    >
      {iconOnly && loading ? (
        resolvedIcon
      ) : (
        <>
          {resolvedIcon && iconPosition === 'left' && resolvedIcon}
          {children}
          {resolvedIcon && iconPosition === 'right' && resolvedIcon}
        </>
      )}
    </button>
  );
};