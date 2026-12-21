import React, { useCallback, useEffect, useState } from 'react';
import {
  ELASTIC_SNAP_DURATION_MS,
  ELASTIC_SNAP_SETTLE_PROGRESS,
  MonoLogoAnimation,
} from './MonoLogoAnimation';
import {
  DEFAULT_LONG_LOOP_DURATION_MS,
  DEFAULT_SHORT_LOOP_DURATION_MS,
  type AnimationVariant,
  type ScenePhaseId,
} from './animationTimelines';
import {
  getSplashSurfaceTokens,
  resolveSplashTheme,
  type SplashThemeMode,
} from './themeResolver';
import { finalizeBootReport, recordBootMark } from '@/core/diagnostics/bootTrace';
import './startingAnimation.css';

export const FAST_FORWARD_MS = 140;
export const FAST_FORWARD_HOLD_MS = 140;

export interface StartingAnimationProps {
  /** 'startup' (custom non-looping choreography), 'short-loop', or 'long-loop' */
  variant?: AnimationVariant;
  /** 'auto' inspects active app theme / CSS vars / storage / prefers-color-scheme */
  theme?: SplashThemeMode;
  /** Optional active theme ID from theme store (e.g., 'mscode-dark' or 'mscode-light') */
  activeThemeId?: string | null;
  /** Signal from app bootstrap indicating tabs, sidebar, and workspace files finished loading */
  appReady?: boolean;
  /** Determinate boot progress percentage (0..100). Omit for indeterminate bar. */
  progress?: number;
  /** Active loading component description rendered directly below the progress bar */
  loadingLabel?: string;
  /** Delay in ms before surfacing the top-right "Start in Safe Mode" button if startup is taking too long */
  safeModeDelayMs?: number;
  /** Optional explicit override to show the "Start in Safe Mode" corner button immediately */
  showSafeModeButton?: boolean;
  /** Callback when the user clicks "Start in Safe Mode" in the top-right corner */
  onStartSafeMode?: () => void;
  /** Optional cycle duration override in ms */
  durationMs?: number;
  /** Loop override (defaults to false for 'startup', true for loop variants) */
  loop?: boolean;
  /** Keep visible in fullscreen until closed manually (for preview testing) */
  keepOpen?: boolean;
  /** Extra hold beat after M settles before fading out (ms) */
  holdAfterCompleteMs?: number;
  /** Contained mode renders inside a preview box instead of fixed fullscreen */
  contained?: boolean;
  /** Replay counter */
  replayKey?: number;
  /** Scrub normalized progress [0..1] for preview inspection */
  scrubProgress?: number | null;
  /** Show wordmark & loading bar below logo */
  showWordmark?: boolean;
  /** Show brand label */
  brandName?: string;
  /** Optional size override for logo mark */
  logoSize?: number;
  /** Live phase callback for preview telemetry */
  onPhaseChange?: (phase: ScenePhaseId, label: string) => void;
  /** Optional handler shown when previewing fullscreen */
  onCloseFullscreen?: () => void;
  /** Fires after fade-out completes and splash unmounts */
  onFinished?: () => void;
}

export const StartingAnimation: React.FC<StartingAnimationProps> = (props) => {
  return (
    <StartingAnimationInner
      key={`${props.variant ?? 'startup'}-${props.replayKey ?? 0}`}
      {...props}
    />
  );
};

const StartingAnimationInner: React.FC<StartingAnimationProps> = ({
  variant = 'startup',
  theme = 'auto',
  activeThemeId = null,
  appReady = true,
  progress,
  loadingLabel,
  safeModeDelayMs = 7000,
  showSafeModeButton = false,
  onStartSafeMode,
  durationMs,
  loop,
  keepOpen = false,
  holdAfterCompleteMs = 280,
  contained = false,
  replayKey = 0,
  scrubProgress = null,
  showWordmark = true,
  brandName = 'Mono Studio',
  logoSize = 156,
  onPhaseChange,
  onCloseFullscreen,
  onFinished,
}) => {
  const [resolvedTheme, setResolvedTheme] = useState(() =>
    resolveSplashTheme(theme, activeThemeId),
  );
  const [initialMSettled, setInitialMSettled] = useState(false);
  const [animationDone, setAnimationDone] = useState(false);
  const [safeModeTimedOut, setSafeModeTimedOut] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [unmounted, setUnmounted] = useState(false);

  const isScrubbing = typeof scrubProgress === 'number';
  const effectiveDurationMs =
    durationMs ??
    (variant === 'long-loop'
      ? DEFAULT_LONG_LOOP_DURATION_MS
      : variant === 'short-loop'
        ? DEFAULT_SHORT_LOOP_DURATION_MS
        : ELASTIC_SNAP_DURATION_MS);

  const handleInitialMSettled = useCallback(() => {
    setInitialMSettled(true);
  }, []);

  const handleAnimationComplete = useCallback(() => {
    setAnimationDone(true);
  }, []);

  useEffect(() => {
    const updateTheme = () => {
      setResolvedTheme(resolveSplashTheme(theme, activeThemeId));
    };
    updateTheme();

    if (theme !== 'auto' || typeof MutationObserver === 'undefined') {
      return;
    }

    const observer = new MutationObserver(updateTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'style', 'class'],
    });

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: light)')
        : null;
    mediaQuery?.addEventListener?.('change', updateTheme);

    return () => {
      observer.disconnect();
      mediaQuery?.removeEventListener?.('change', updateTheme);
    };
  }, [theme, activeThemeId]);

  useEffect(() => {
    if (contained || appReady || !onStartSafeMode) {
      return;
    }
    const timer = window.setTimeout(() => {
      setSafeModeTimedOut(true);
    }, Math.max(0, safeModeDelayMs));
    return () => window.clearTimeout(timer);
  }, [contained, appReady, onStartSafeMode, safeModeDelayMs]);

  useEffect(() => {
    if (contained) return;
    const raf = window.requestAnimationFrame(() => {
      const staticSplash = document.getElementById('ms-boot-splash');
      if (staticSplash) staticSplash.remove();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [contained]);

  useEffect(() => {
    if (!contained && variant === 'startup' && appReady && !initialMSettled && !animationDone) {
      recordBootMark('splash-ff-start');
    }
  }, [contained, variant, appReady, initialMSettled, animationDone]);

  useEffect(() => {
    const settled = initialMSettled || animationDone;
    if (contained || keepOpen || isScrubbing || !settled || !appReady) {
      return;
    }

    const effectiveHoldMs =
      variant === 'startup' ? Math.min(holdAfterCompleteMs, FAST_FORWARD_HOLD_MS) : holdAfterCompleteMs;
    const holdTimer = window.setTimeout(() => {
      setExiting(true);
    }, effectiveHoldMs);

    return () => window.clearTimeout(holdTimer);
  }, [contained, keepOpen, isScrubbing, initialMSettled, animationDone, appReady, holdAfterCompleteMs, variant]);

  useEffect(() => {
    if (!exiting) return;
    const unmountTimer = window.setTimeout(() => {
      setUnmounted(true);
      if (!contained && variant === 'startup') {
        recordBootMark('splash-gone');
        finalizeBootReport();
      }
      onFinished?.();
    }, 175);
    return () => window.clearTimeout(unmountTimer);
  }, [exiting, onFinished, contained, variant]);

  if (unmounted) {
    return null;
  }

  const tokens = getSplashSurfaceTokens(resolvedTheme);

  const cssVars = {
    '--ms-splash-bg': tokens.background,
    '--ms-splash-fg': tokens.foreground,
    '--ms-splash-muted': tokens.mutedForeground,
    '--ms-splash-track': tokens.trackBackground,
    '--ms-splash-accent': tokens.accent,
  } as React.CSSProperties;

  const hasDeterminateProgress = typeof progress === 'number' && Number.isFinite(progress);
  const clampedProgress = hasDeterminateProgress
    ? Math.max(0, Math.min(100, progress))
    : undefined;

  const displaySafeModeBtn =
    Boolean(onStartSafeMode) &&
    !contained &&
    (showSafeModeButton || (safeModeTimedOut && !appReady));

  const statusText =
    loadingLabel !== undefined
      ? loadingLabel
      : !appReady
        ? 'Loading components...'
        : '';

  return (
    <div
      className={[
        'ms-splash-overlay',
        contained ? 'ms-splash-overlay--contained' : '',
        exiting ? 'ms-splash-overlay--exiting' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={cssVars}
      data-splash-theme={resolvedTheme}
      role="status"
      aria-live="polite"
      aria-label={`Loading ${brandName}`}
    >
      {((!contained && onCloseFullscreen) || displaySafeModeBtn) && (
        <div className="ms-splash-top-actions">
          {displaySafeModeBtn && (
            <button
              type="button"
              className="ms-splash-corner-btn ms-splash-corner-btn--safe-mode"
              onClick={onStartSafeMode}
            >
              Start in Safe Mode
            </button>
          )}
          {!contained && onCloseFullscreen && (
            <button
              type="button"
              className="ms-splash-corner-btn"
              onClick={onCloseFullscreen}
            >
              Exit Fullscreen
            </button>
          )}
        </div>
      )}

      <div className="ms-splash-stage">
        <MonoLogoAnimation
          variant={variant}
          size={logoSize}
          replayKey={replayKey}
          durationMs={effectiveDurationMs}
          loop={loop}
          scrubProgress={scrubProgress}
          fastForward={
            !contained && !keepOpen && !isScrubbing && variant === 'startup' && appReady && !initialMSettled && !animationDone
              ? { target: ELASTIC_SNAP_SETTLE_PROGRESS, durationMs: FAST_FORWARD_MS }
              : null
          }
          theme={resolvedTheme}
          onPhaseChange={onPhaseChange}
          onInitialMSettled={handleInitialMSettled}
          onAnimationComplete={handleAnimationComplete}
        />

        {showWordmark && (
          <div className="ms-splash-wordmark-wrap">
            <p className="ms-splash-wordmark">{brandName}</p>
            <div
              className="ms-splash-progress-track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={clampedProgress !== undefined ? Math.round(clampedProgress) : undefined}
              aria-label="Startup progress"
            >
              <div
                className={
                  clampedProgress !== undefined
                    ? 'ms-splash-progress-bar'
                    : 'ms-splash-progress-bar ms-splash-progress-bar--indeterminate'
                }
                style={
                  clampedProgress !== undefined ? { width: `${clampedProgress}%` } : undefined
                }
              />
            </div>
            {statusText && <p className="ms-splash-status">{statusText}</p>}
          </div>
        )}
      </div>
    </div>
  );
};
