import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  computeAnimationScene,
  DEFAULT_LONG_LOOP_DURATION_MS,
  DEFAULT_SHORT_LOOP_DURATION_MS,
  DEFAULT_STARTUP_DURATION_MS,
  STARTUP_INITIAL_M_PROGRESS,
  type AnimationVariant,
  type ScenePhaseId,
} from './animationTimelines';
import type { ResolvedSplashTheme } from './themeResolver';
import './startingAnimation.css';

export interface FastForwardConfig {
  target: number;
  durationMs: number;
}

/**
 * Pure monotonic eased catch-up helper used when appReady arrives before the
 * startup logo animation reaches its initial settled M position.
 */
export function computeFastForwardProgress(
  p0: number,
  target: number,
  elapsedMs: number,
  durationMs: number,
): number {
  const safeTarget = Math.max(0, Math.min(1, target));
  const safeStart = Math.max(0, Math.min(1, p0));
  if (safeStart >= safeTarget) return safeStart;
  if (durationMs <= 0) return safeTarget;
  const t = Math.max(0, Math.min(1, elapsedMs / durationMs));
  const eased = 1 - Math.pow(1 - t, 3); // easeOutCubic
  return Math.max(safeStart, Math.min(safeTarget, safeStart + (safeTarget - safeStart) * eased));
}

export interface MonoLogoAnimationProps {
  /** 'startup' (custom modified short choreography -> M 8s -> 10 bounces -> permanent M), 'short-loop', or 'long-loop' */
  variant?: AnimationVariant;
  /** Pixel width and height of the logo canvas */
  size?: number;
  /** Increment to replay from t = 0 */
  replayKey?: number;
  /** Optional duration override in ms */
  durationMs?: number;
  /** Loop override (defaults to false for 'startup', true for loop variants) */
  loop?: boolean;
  /** Optional normalized progress [0..1] to pause and inspect any frame */
  scrubProgress?: number | null;
  /** Optional eased catch-up when app is ready before initial M settles */
  fastForward?: FastForwardConfig | null;
  /** Resolved theme polarity for subtle outline contrast */
  theme?: ResolvedSplashTheme;
  /** Called when phase changes during playback */
  onPhaseChange?: (phase: ScenePhaseId, label: string) => void;
  /** Called once 'startup' reaches its initial settled M (~2.32s) */
  onInitialMSettled?: () => void;
  /** Called once the full sequence reaches permanent final M (or when a loop cycle completes) */
  onAnimationComplete?: () => void;
  className?: string;
}

export const MonoLogoAnimation: React.FC<MonoLogoAnimationProps> = ({
  variant = 'startup',
  size = 156,
  replayKey = 0,
  durationMs,
  loop,
  scrubProgress = null,
  fastForward = null,
  theme = 'dark',
  onPhaseChange,
  onInitialMSettled,
  onAnimationComplete,
  className = '',
}) => {
  const uid = useId().replace(/:/g, '');
  const leftClipId = `ms-left-clip-${uid}`;
  const rightClipId = `ms-right-clip-${uid}`;
  const rightArmClipId = `ms-right-arm-clip-${uid}`;
  const penCapsuleClipId = `ms-pen-clip-${uid}`;

  const effectiveLoop = loop ?? variant !== 'startup';
  const resolvedDurationMs =
    durationMs ??
    (variant === 'long-loop'
      ? DEFAULT_LONG_LOOP_DURATION_MS
      : variant === 'short-loop'
        ? DEFAULT_SHORT_LOOP_DURATION_MS
        : DEFAULT_STARTUP_DURATION_MS);

  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const [liveProgress, setLiveProgress] = useState(0);

  const onCompleteRef = useRef(onAnimationComplete);
  const onInitialMRef = useRef(onInitialMSettled);
  const onPhaseChangeRef = useRef(onPhaseChange);
  const fastForwardRef = useRef<FastForwardConfig | null>(fastForward);

  useEffect(() => {
    onCompleteRef.current = onAnimationComplete;
  }, [onAnimationComplete]);

  useEffect(() => {
    onInitialMRef.current = onInitialMSettled;
  }, [onInitialMSettled]);

  useEffect(() => {
    onPhaseChangeRef.current = onPhaseChange;
  }, [onPhaseChange]);

  useEffect(() => {
    fastForwardRef.current = fastForward;
  }, [fastForward]);

  const isScrubbing = typeof scrubProgress === 'number';

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    if (isScrubbing || reducedMotion) {
      if (reducedMotion) {
        onInitialMRef.current?.();
        onCompleteRef.current?.();
      }
      return;
    }

    let rafId = 0;
    let startTime: number | null = null;
    let ffStartTime: number | null = null;
    let ffStartProgress = 0;
    let lastProgress = 0;
    let initialMFired = false;
    let completedFired = false;
    let lastCycle = 0;

    const tick = (now: number) => {
      if (startTime === null) {
        startTime = now;
      }
      const elapsed = now - startTime;
      const safeDuration = Math.max(600, resolvedDurationMs);
      const rawCycles = elapsed / safeDuration;

      if (effectiveLoop) {
        const currentCycle = Math.floor(rawCycles);
        if (currentCycle > lastCycle) {
          lastCycle = currentCycle;
          onCompleteRef.current?.();
        }
        setLiveProgress(rawCycles - currentCycle);
        rafId = window.requestAnimationFrame(tick);
      } else {
        const targetEnd = variant === 'startup' ? 1.0 : 0.25;
        const ff = variant === 'startup' ? fastForwardRef.current : null;
        let p: number;

        if (ff && !initialMFired && lastProgress < ff.target) {
          if (ffStartTime === null) {
            ffStartTime = now;
            ffStartProgress = lastProgress;
          }
          p = computeFastForwardProgress(ffStartProgress, ff.target, now - ffStartTime, ff.durationMs);
          p = Math.max(lastProgress, p);
        } else {
          p = Math.max(lastProgress, Math.min(targetEnd, rawCycles));
        }

        lastProgress = p;
        setLiveProgress(p);

        if (variant === 'startup' && p >= STARTUP_INITIAL_M_PROGRESS && !initialMFired) {
          initialMFired = true;
          onInitialMRef.current?.();
        }

        if (p >= targetEnd) {
          if (!initialMFired) {
            initialMFired = true;
            onInitialMRef.current?.();
          }
          if (!completedFired) {
            completedFired = true;
            onCompleteRef.current?.();
          }
        } else {
          rafId = window.requestAnimationFrame(tick);
        }
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [variant, replayKey, resolvedDurationMs, effectiveLoop, isScrubbing, reducedMotion]);

  const effectiveT = reducedMotion
    ? variant === 'startup'
      ? 1.0
      : 0.24
    : isScrubbing
      ? Math.min(1, Math.max(0, scrubProgress))
      : liveProgress;

  const scene = useMemo(
    () => computeAnimationScene(variant, effectiveT),
    [variant, effectiveT],
  );

  useEffect(() => {
    onPhaseChangeRef.current?.(scene.phase, scene.phaseLabel);
  }, [scene.phase, scene.phaseLabel]);

  const { centerPillar, leftPillar, rightPillar, rightUpArm, penEraser, toolMode } = scene;

  const penSpan = penEraser.spanLength;
  const penBodyHeight = penSpan + 42;
  const penTopRectY = -penSpan - 21;
  const sleeveCenterY = -penSpan * (1 - penEraser.sleeveCenterRatio);
  const halfSleeve = penEraser.sleeveLength / 2;
  const sleeveTopY = sleeveCenterY - halfSleeve;
  const sleeveBotY = sleeveCenterY + halfSleeve;

  const penOutlineColor =
    toolMode === 'pen'
      ? theme === 'light'
        ? 'rgba(0, 118, 222, 0.72)'
        : 'rgba(125, 211, 252, 0.78)'
      : theme === 'light'
        ? `rgba(12, 36, 72, ${(0.28 * penEraser.borderStrength).toFixed(3)})`
        : `rgba(186, 230, 253, ${(0.42 * penEraser.borderStrength).toFixed(3)})`;

  const ferruleLineColor =
    theme === 'light'
      ? `rgba(12, 36, 72, ${(0.24 * penEraser.borderStrength).toFixed(3)})`
      : `rgba(224, 242, 254, ${(0.36 * penEraser.borderStrength).toFixed(3)})`;

  const showFerruleSeams =
    penEraser.sleeveLength > 2.5 && penEraser.borderStrength > 0.08;

  return (
    <div className={['ms-logo-wrap', className].filter(Boolean).join(' ')}>
      <svg
        width={size}
        height={Math.round(size * (252 / 288))}
        viewBox="-24 0 288 252"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="ms-logo-svg"
        role="img"
        aria-label="Mono Studio animated logo"
      >
        <defs>
          <clipPath id={leftClipId}>
            <rect
              x={leftPillar.x - 24}
              y={leftPillar.eraseClipTopY}
              width="48"
              height={Math.max(0, 228 - leftPillar.eraseClipTopY)}
            />
          </clipPath>

          <clipPath id={rightClipId}>
            <rect
              x={rightPillar.x - 24}
              y={rightPillar.eraseClipTopY}
              width="48"
              height={Math.max(0, 228 - rightPillar.eraseClipTopY)}
            />
          </clipPath>

          <clipPath id={rightArmClipId}>
            <rect
              x="-24"
              y="-24"
              width="48"
              height={Math.max(0, 152 * (1 - rightUpArm.eraseProgress))}
            />
          </clipPath>

          <clipPath id={penCapsuleClipId}>
            <rect
              x="-21"
              y={penTopRectY}
              width="42"
              height={penBodyHeight}
              rx="21"
            />
          </clipPath>
        </defs>

        {centerPillar.visible && (
          <g
            transform={`translate(120, ${centerPillar.bottomY}) scale(${centerPillar.scaleX}, 1)`}
            opacity={centerPillar.opacity}
          >
            <rect
              x="-21"
              y={centerPillar.topY - centerPillar.bottomY - 21}
              width="42"
              height={Math.max(42, centerPillar.bottomY - centerPillar.topY + 42)}
              rx="21"
              fill="#0076de"
            />
          </g>
        )}

        {rightUpArm.visible && (
          <g
            transform={`translate(${rightUpArm.hingeX}, ${rightUpArm.hingeY}) rotate(${rightUpArm.angleDeg}) scale(1, ${rightUpArm.scaleY})`}
            opacity={rightUpArm.opacity}
            clipPath={`url(#${rightArmClipId})`}
          >
            <rect x="-21" y="-21" width="42" height="147.4" rx="21" fill="#009dff" />
          </g>
        )}

        {rightPillar.visible && (
          <g clipPath={`url(#${rightClipId})`} opacity={rightPillar.opacity}>
            <rect
              x={rightPillar.x - 21}
              y="17"
              width="42"
              height="206"
              rx="21"
              fill="#0076de"
            />
          </g>
        )}

        {leftPillar.visible && (
          <g clipPath={`url(#${leftClipId})`} opacity={leftPillar.opacity}>
            <rect
              x={leftPillar.x - 21}
              y="17"
              width="42"
              height="206"
              rx="21"
              fill="#009dff"
            />
          </g>
        )}

        {penEraser.visible && (
          <g
            transform={`translate(${penEraser.pivotX}, ${penEraser.pivotY}) rotate(${penEraser.angleDeg}) scale(${penEraser.scaleX}, ${penEraser.scaleY})`}
            opacity={penEraser.opacity}
          >
            <g clipPath={`url(#${penCapsuleClipId})`}>
              <rect
                x="-24"
                y={penTopRectY - 2}
                width="48"
                height={penBodyHeight + 4}
                fill="#0060ad"
              />
              <rect
                x="-24"
                y={penTopRectY - 2}
                width="48"
                height={Math.max(0, sleeveTopY - (penTopRectY - 2))}
                fill={toolMode === 'pen' ? '#009dff' : '#0076de'}
              />
              <rect
                x="-24"
                y={sleeveBotY}
                width="48"
                height={Math.max(0, 23 - sleeveBotY)}
                fill="#0076de"
              />
              {showFerruleSeams && (
                <>
                  <line
                    x1="-21"
                    y1={sleeveTopY}
                    x2="21"
                    y2={sleeveTopY}
                    stroke={ferruleLineColor}
                    strokeWidth="1.25"
                  />
                  <line
                    x1="-21"
                    y1={sleeveBotY}
                    x2="21"
                    y2={sleeveBotY}
                    stroke={ferruleLineColor}
                    strokeWidth="1.25"
                  />
                </>
              )}
            </g>

            {penEraser.borderStrength > 0.04 && (
              <rect
                x="-20.4"
                y={penTopRectY + 0.6}
                width="40.8"
                height={Math.max(40.8, penBodyHeight - 1.2)}
                rx="20.4"
                fill="none"
                stroke={penOutlineColor}
                strokeWidth="1.35"
              />
            )}
          </g>
        )}
      </svg>
    </div>
  );
};
