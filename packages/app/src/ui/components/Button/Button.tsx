// src/ui/components/Button/Button.tsx
import React, { useCallback } from 'react';
import { haptic } from '@mono/editor';
import './Button.css';

type ButtonHapticStyle = NonNullable<Parameters<typeof haptic>[0]>;

export interface ButtonSplitProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className'> {
  icon?: React.ReactNode;
  iconPosition?: 'left' | 'right';
  label?: React.ReactNode;
  className?: string;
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
  disableFeedback = false,
  hapticStyle = 'soft',
  splits,
  splitRatios,
  splitGap = '1px',
  onPointerDown,
  type = 'button',
  ...props
}) => {
  const triggerFeedback = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>, disabled?: boolean) => {
      if (disabled || disableFeedback) return;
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

  // ── Render Split Layout ─────────────────────────────────────────
  if (splits && splits.length > 0) {
    const gridTemplateColumns = splitRatios
      ? splitRatios.map((r) => `${r}fr`).join(' ')
      : splits.map(() => '1fr').join(' ');

    const containerClasses = [
      'ms-btn-split-container',
      variantClass,
      fullWidth ? 'ms-btn-full-width' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div
        className={containerClasses}
        style={{
          gridTemplateColumns,
          gap: splitGap,
          borderRadius: radius || (variant === 'type1' ? '1px' : '2px'),
          ...customStyle,
        }}
      >
        {splits.map((split, idx) => {
          const segDisabled = Boolean(split.disabled || props.disabled);
          return (
            <button
              key={idx}
              type={split.type ?? 'button'}
              data-ms-haptic={disableFeedback ? 'none' : 'handled'}
              className={[
                'ms-btn-split-segment',
                !disableFeedback ? 'ms-btn--feedback' : '',
                split.className || '',
              ]
                .filter(Boolean)
                .join(' ')}
              onPointerDown={(e) => {
                triggerFeedback(e, segDisabled);
                split.onPointerDown?.(e);
              }}
              onClick={split.onClick}
              disabled={segDisabled}
              title={split.title}
              style={split.style}
            >
              {split.icon && split.iconPosition !== 'right' && split.icon}
              {split.label}
              {split.children}
              {split.icon && split.iconPosition === 'right' && split.icon}
            </button>
          );
        })}
      </div>
    );
  }

  // ── Render Normal Button ────────────────────────────────────────
  const classes = [
    'ms-btn',
    variantClass,
    iconOnly ? 'ms-btn-icon-only' : '',
    !disableFeedback ? 'ms-btn--feedback' : '',
    fullWidth ? 'ms-btn-full-width' : '',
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

  return (
    <button
      type={type}
      data-ms-haptic={disableFeedback ? 'none' : 'handled'}
      className={classes}
      style={finalStyle}
      onPointerDown={(e) => {
        triggerFeedback(e, props.disabled);
        onPointerDown?.(e);
      }}
      {...props}
    >
      {icon && iconPosition === 'left' && icon}
      {children}
      {icon && iconPosition === 'right' && icon}
    </button>
  );
};