import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_LONG_LOOP_DURATION_MS,
  DEFAULT_SHORT_LOOP_DURATION_MS,
  type AnimationVariant,
  type ScenePhaseId,
} from './animationTimelines';
import type { ResolvedSplashTheme } from './themeResolver';
import './startingAnimation.css';

export const ELASTIC_SNAP_DURATION_MS = 1500;
export const ELASTIC_SNAP_SETTLE_PROGRESS = 1.0;

export interface FastForwardConfig {
  target: number;
  durationMs: number;
}

/**
 * Pure monotonic eased catch-up helper used when appReady arrives before the
 * startup logo animation reaches its settled M position.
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

// High-tension "Pro IDE" spring parameters (1.50s total):
//   0.00s - 0.40s: The Snap (sharp taut flick & slight stretch)
//   0.40s - 1.20s: The Ripple (tight guitar-string damped wobble)
//   1.20s - 1.50s: The Settle (rock-solid lock into final M)
const SPRING_OMEGA = 27.5;
const SPRING_DECAY = 4.5;
const WING_AMP = 29;
const BOW_AMP = 17;
const STRETCH_AMP = 0.085;
const INNER_LAG_SEC = 0.036;
const VALLEY_AMP = 19;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const easeOutCubic = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);
const easeOutQuint = (t: number): number => 1 - Math.pow(1 - clamp01(t), 5);
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

function dampedWave(tSec: number, omega: number, decay: number): number {
  if (tSec <= 0) return 0;
  const lockWindow = 1 - smoothstep(1.0, 1.24, tSec);
  return Math.exp(-decay * tSec) * Math.sin(omega * tSec) * lockWindow;
}

function initialSnap(tSec: number, omega: number, decay: number): number {
  if (tSec <= 0) return -1;
  const lockWindow = 1 - smoothstep(0.95, 1.22, tSec);
  return -Math.exp(-(decay * 1.15) * tSec) * Math.cos(omega * 0.86 * tSec) * lockWindow;
}

// Exact normalized coordinates measured from the new origami M brand logo (512x512 viewBox)
function buildLeftLegPath(shiftX: number, bow: number, topDrop: number, stretchY: number): string {
  const cY = 260;
  const yOf = (y: number) => cY + (y - cY) * (1 + stretchY) + topDrop * (1 - (y - 68) / 385);

  const outerX = 64.4 + shiftX;
  const innerX = 137.5 + shiftX * 0.72;
  const midOuterX = outerX + bow;
  const midInnerX = innerX + bow * 0.82;

  const yTopOuter = yOf(124);
  const yTopSlopeStart = yOf(107);
  const yTopPeak = yOf(68.2);
  const yBotOuter = yOf(404);
  const yBotSlopeEnd = yOf(421);
  const yBotTip = yOf(452.2);

  return [
    `M ${outerX.toFixed(2)} ${yTopOuter.toFixed(2)}`,
    `Q ${outerX.toFixed(2)} ${yOf(112).toFixed(2)} ${(outerX + 10.5).toFixed(2)} ${yTopSlopeStart.toFixed(2)}`,
    `L ${(innerX - 7.5).toFixed(2)} ${yOf(70.5).toFixed(2)}`,
    `Q ${(innerX - 2.2).toFixed(2)} ${yTopPeak.toFixed(2)} ${innerX.toFixed(2)} ${yOf(74.5).toFixed(2)}`,
    `C ${midInnerX.toFixed(2)} ${yOf(190).toFixed(2)}, ${midInnerX.toFixed(2)} ${yOf(330).toFixed(2)}, ${innerX.toFixed(2)} ${yOf(444.5).toFixed(2)}`,
    `Q ${innerX.toFixed(2)} ${yBotTip.toFixed(2)} ${(innerX - 8.5).toFixed(2)} ${yOf(449.5).toFixed(2)}`,
    `L ${(outerX + 10.5).toFixed(2)} ${yBotSlopeEnd.toFixed(2)}`,
    `Q ${outerX.toFixed(2)} ${yOf(416).toFixed(2)} ${outerX.toFixed(2)} ${yBotOuter.toFixed(2)}`,
    `C ${midOuterX.toFixed(2)} ${yOf(330).toFixed(2)}, ${midOuterX.toFixed(2)} ${yOf(190).toFixed(2)}, ${outerX.toFixed(2)} ${yTopOuter.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function buildRightLegPath(shiftX: number, bow: number, topDrop: number, stretchY: number): string {
  const cY = 260;
  const yOf = (y: number) => cY + (y - cY) * (1 + stretchY) + topDrop * (1 - (y - 68) / 385);

  const outerX = 443.4 + shiftX;
  const innerX = 370.1 + shiftX * 0.72;
  const midOuterX = outerX + bow;
  const midInnerX = innerX + bow * 0.82;

  const yTopOuter = yOf(124);
  const yTopSlopeStart = yOf(107);
  const yTopPeak = yOf(68.2);
  const yBotOuter = yOf(404);
  const yBotSlopeEnd = yOf(421);
  const yBotTip = yOf(452.2);

  return [
    `M ${outerX.toFixed(2)} ${yTopOuter.toFixed(2)}`,
    `Q ${outerX.toFixed(2)} ${yOf(112).toFixed(2)} ${(outerX - 10.5).toFixed(2)} ${yTopSlopeStart.toFixed(2)}`,
    `L ${(innerX + 7.5).toFixed(2)} ${yOf(70.5).toFixed(2)}`,
    `Q ${(innerX + 2.2).toFixed(2)} ${yTopPeak.toFixed(2)} ${innerX.toFixed(2)} ${yOf(74.5).toFixed(2)}`,
    `C ${midInnerX.toFixed(2)} ${yOf(190).toFixed(2)}, ${midInnerX.toFixed(2)} ${yOf(330).toFixed(2)}, ${innerX.toFixed(2)} ${yOf(444.5).toFixed(2)}`,
    `Q ${innerX.toFixed(2)} ${yBotTip.toFixed(2)} ${(innerX + 8.5).toFixed(2)} ${yOf(449.5).toFixed(2)}`,
    `L ${(outerX - 10.5).toFixed(2)} ${yBotSlopeEnd.toFixed(2)}`,
    `Q ${outerX.toFixed(2)} ${yOf(416).toFixed(2)} ${outerX.toFixed(2)} ${yBotOuter.toFixed(2)}`,
    `C ${midOuterX.toFixed(2)} ${yOf(330).toFixed(2)}, ${midOuterX.toFixed(2)} ${yOf(190).toFixed(2)}, ${outerX.toFixed(2)} ${yTopOuter.toFixed(2)}`,
    'Z',
  ].join(' ');
}

// Single continuous inner royal-blue V-ribbon tucked cleanly behind the front legs
// so zero gap or dark patch ever appears at either fold during elastic motion.
function buildInnerVPath(
  leftShiftX: number,
  rightShiftX: number,
  valleyDropY: number,
  topDrop: number,
  diagBow: number,
  leftBow: number,
  rightBow: number,
): string {
  const cx = 253.9;
  const lPeakX = 148.0 + leftShiftX * 0.72;
  const rPeakX = 359.8 + rightShiftX * 0.72;
  const lTuckX = 122.0 + leftShiftX * 0.72 + Math.min(0, leftBow * 0.65);
  const rTuckX = 385.8 + rightShiftX * 0.72 + Math.max(0, rightBow * 0.65);

  const yTopL = 69.0 + topDrop;
  const yTopR = 69.0 + topDrop;
  const yLowL = 172.0 + topDrop * 0.85;
  const yLowR = 172.0 + topDrop * 0.85;

  const notchY = 181.5 + valleyDropY;
  const botTipY = 283.2 + valleyDropY;

  return [
    `M ${(lTuckX + 10).toFixed(2)} ${(yTopL + 14).toFixed(2)}`,
    `Q ${(lPeakX - 10).toFixed(2)} ${(yTopL - 2).toFixed(2)} ${lPeakX.toFixed(2)} ${yTopL.toFixed(2)}`,
    `Q ${(198 + leftShiftX * 0.36 + diagBow).toFixed(2)} ${(122 + valleyDropY * 0.45).toFixed(2)} ${(cx - 19).toFixed(2)} ${(notchY - 12).toFixed(2)}`,
    `Q ${cx.toFixed(2)} ${(notchY + 12).toFixed(2)} ${(cx + 19).toFixed(2)} ${(notchY - 12).toFixed(2)}`,
    `Q ${(310 + rightShiftX * 0.36 - diagBow).toFixed(2)} ${(122 + valleyDropY * 0.45).toFixed(2)} ${rPeakX.toFixed(2)} ${yTopR.toFixed(2)}`,
    `Q ${(rPeakX + 10).toFixed(2)} ${(yTopR - 2).toFixed(2)} ${(rTuckX - 10).toFixed(2)} ${(yTopR + 14).toFixed(2)}`,
    `L ${rTuckX.toFixed(2)} ${yLowR.toFixed(2)}`,
    `Q ${(318 + rightShiftX * 0.32 - diagBow * 0.8).toFixed(2)} ${(226 + valleyDropY * 0.65).toFixed(2)} ${(cx + 17).toFixed(2)} ${(botTipY - 15).toFixed(2)}`,
    `Q ${cx.toFixed(2)} ${(botTipY + 5).toFixed(2)} ${(cx - 17).toFixed(2)} ${(botTipY - 15).toFixed(2)}`,
    `Q ${(190 + leftShiftX * 0.32 + diagBow * 0.8).toFixed(2)} ${(226 + valleyDropY * 0.65).toFixed(2)} ${lTuckX.toFixed(2)} ${yLowL.toFixed(2)}`,
    'Z',
  ].join(' ');
}

export interface MonoLogoAnimationProps {
  /** 'startup' (1.5s Elastic Snap -> rock-solid M), 'short-loop', or 'long-loop' */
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
  /** Optional eased catch-up when app is ready before M settles */
  fastForward?: FastForwardConfig | null;
  /** Resolved theme polarity */
  theme?: ResolvedSplashTheme;
  /** Called when phase changes during playback */
  onPhaseChange?: (phase: ScenePhaseId, label: string) => void;
  /** Called once 'startup' settles into final M */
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
  onPhaseChange,
  onInitialMSettled,
  onAnimationComplete,
  className = '',
}) => {
  const uid = useId().replace(/:/g, '');
  const frontGradId = `ms-es-front-${uid}`;
  const innerGradId = `ms-es-inner-${uid}`;
  const creaseGradId = `ms-es-crease-${uid}`;
  const sheenGradId = `ms-es-sheen-${uid}`;
  const innerClipId = `ms-es-inner-clip-${uid}`;
  const legsClipId = `ms-es-legs-clip-${uid}`;

  const effectiveLoop = loop ?? variant !== 'startup';
  const resolvedDurationMs =
    durationMs ??
    (variant === 'long-loop'
      ? DEFAULT_LONG_LOOP_DURATION_MS
      : variant === 'short-loop'
        ? DEFAULT_SHORT_LOOP_DURATION_MS
        : ELASTIC_SNAP_DURATION_MS);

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
      const safeDuration = Math.max(400, resolvedDurationMs);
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
        const targetEnd = 1.0;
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

        if (variant === 'startup' && p >= ELASTIC_SNAP_SETTLE_PROGRESS && !initialMFired) {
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
    ? 1.0
    : isScrubbing
      ? Math.min(1, Math.max(0, scrubProgress))
      : liveProgress;

  // Map normalized progress [0..1] onto the exact 1.50s Elastic Snap physics timeline
  // (for loop previews, repeat a crisp snap inside the first 1.50s of each cycle)
  const elapsedMs = effectiveLoop
    ? Math.min(ELASTIC_SNAP_DURATION_MS, effectiveT * resolvedDurationMs)
    : effectiveT * ELASTIC_SNAP_DURATION_MS;
  const tSec = elapsedMs / 1000;

  const phaseMeta = useMemo<{ phase: ScenePhaseId; label: string }>(() => {
    if (elapsedMs < 400) {
      return { phase: 'ball-stretch', label: 'Elastic snap' };
    }
    if (elapsedMs < 1200) {
      return { phase: 'wings-unfold', label: 'Ribbon ripple' };
    }
    if (elapsedMs < ELASTIC_SNAP_DURATION_MS) {
      return { phase: 'm-hold', label: 'Settling into M' };
    }
    return { phase: 'final-m-hold', label: 'Mono Studio ready' };
  }, [elapsedMs]);

  useEffect(() => {
    onPhaseChangeRef.current?.(phaseMeta.phase, phaseMeta.label);
  }, [phaseMeta.phase, phaseMeta.label]);

  // Crisp fast opacity entrance so the snap feels instantaneous & professional
  const entryOpacity = reducedMotion ? 1 : easeOutQuint(clamp01(elapsedMs / 65));

  const wingWave = dampedWave(tSec, SPRING_OMEGA, SPRING_DECAY);
  const snapImpulse = initialSnap(tSec, SPRING_OMEGA, SPRING_DECAY);
  const innerWave = dampedWave(
    Math.max(0, tSec - INNER_LAG_SEC),
    SPRING_OMEGA * 0.96,
    SPRING_DECAY * 1.03,
  );

  const wingShift = WING_AMP * (wingWave * 0.85 + snapImpulse * 0.48);
  const leftShiftX = -wingShift;
  const rightShiftX = wingShift;

  const leftBow = -BOW_AMP * dampedWave(tSec, SPRING_OMEGA * 1.18, SPRING_DECAY * 0.95);
  const rightBow = -leftBow;

  const stretchY = STRETCH_AMP * dampedWave(tSec, SPRING_OMEGA * 1.04, SPRING_DECAY * 1.1);
  const topDrop = -8 * snapImpulse * (1 - smoothstep(0.35, 1.0, tSec));

  const valleyDropY = VALLEY_AMP * innerWave;
  const diagBow = BOW_AMP * 0.38 * innerWave;

  const baseScale = lerp(0.88, 1.0, easeOutCubic(clamp01(elapsedMs / 190)));
  const lockWindow = 1 - smoothstep(0.95, 1.24, tSec);
  const markScale = reducedMotion ? 1 : baseScale + 0.045 * wingWave * lockWindow;

  const sheenP = clamp01((elapsedMs - 140) / 460);
  const sheenOpacity = sheenP > 0 && sheenP < 1 ? Math.sin(sheenP * Math.PI) * 0.4 : 0;

  const leftLegPath = buildLeftLegPath(leftShiftX, leftBow, topDrop, stretchY);
  const rightLegPath = buildRightLegPath(rightShiftX, rightBow, topDrop, stretchY);
  const innerVPath = buildInnerVPath(
    leftShiftX,
    rightShiftX,
    valleyDropY,
    topDrop,
    diagBow,
    leftBow,
    rightBow,
  );

  const bx1 = 158.0 + leftShiftX * 0.56;
  const by1 = 191.5 + valleyDropY * 0.56 + topDrop * 0.35;
  const bx2 = 207.5 + leftShiftX * 0.36;
  const by2 = 133.5 + valleyDropY * 0.42 + topDrop * 0.48;
  const bx3 = 232.0 + leftShiftX * 0.25;
  const by3 = 161.0 + valleyDropY * 0.58 + topDrop * 0.38;
  const bx4 = 183.5 + leftShiftX * 0.45;
  const by4 = 219.5 + valleyDropY * 0.72 + topDrop * 0.24;
  const creasePath = `M ${bx1.toFixed(1)} ${by1.toFixed(1)} L ${bx2.toFixed(1)} ${by2.toFixed(1)} L ${bx3.toFixed(1)} ${by3.toFixed(1)} L ${bx4.toFixed(1)} ${by4.toFixed(1)} Z`;

  const leftPeakHighlight = `M ${(126 + leftShiftX * 0.78).toFixed(1)} ${(75 + topDrop).toFixed(1)} Q ${(138 + leftShiftX * 0.74).toFixed(1)} ${(64.5 + topDrop).toFixed(1)} ${(151.5 + leftShiftX * 0.7).toFixed(1)} ${(71.5 + topDrop).toFixed(1)}`;
  const rightPeakHighlight = `M ${(381.8 + rightShiftX * 0.78).toFixed(1)} ${(75 + topDrop).toFixed(1)} Q ${(369.8 + rightShiftX * 0.74).toFixed(1)} ${(64.5 + topDrop).toFixed(1)} ${(356.3 + rightShiftX * 0.7).toFixed(1)} ${(71.5 + topDrop).toFixed(1)}`;

  return (
    <div
      className={['ms-logo-wrap', className].filter(Boolean).join(' ')}
      style={{
        opacity: entryOpacity,
        transform: `scale(${markScale.toFixed(4)})`,
        willChange: 'transform, opacity',
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 512 512"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="ms-logo-svg"
        role="img"
        aria-label="Mono Studio animated logo"
      >
        <defs>
          <linearGradient id={frontGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22ADF0" />
            <stop offset="52%" stopColor="#20A6EF" />
            <stop offset="100%" stopColor="#1B9DF0" />
          </linearGradient>

          <linearGradient id={innerGradId} x1="0" y1="0" x2="1" y2="0.15">
            <stop offset="0%" stopColor="#0072B6" />
            <stop offset="22%" stopColor="#0076BA" />
            <stop offset="50%" stopColor="#0074B8" />
            <stop offset="78%" stopColor="#0076BA" />
            <stop offset="100%" stopColor="#0072B6" />
          </linearGradient>

          <linearGradient id={creaseGradId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#0882CA" stopOpacity="0.62" />
            <stop offset="100%" stopColor="#0076BA" stopOpacity="0.28" />
          </linearGradient>

          <linearGradient id={sheenGradId} x1="0" y1="0" x2="1" y2="0.35">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
            <stop offset="50%" stopColor="#ffffff" stopOpacity="0.82" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>

          <clipPath id={innerClipId}>
            <path d={innerVPath} />
          </clipPath>

          <clipPath id={legsClipId}>
            <path d={leftLegPath} />
            <path d={rightLegPath} />
          </clipPath>
        </defs>

        <g>
          {/* Inner back V-fold ribbon */}
          <path d={innerVPath} fill={`url(#${innerGradId})`} />

          {/* Signature left diagonal overlapping ribbon band clipped strictly inside V */}
          <g clipPath={`url(#${innerClipId})`}>
            <path d={creasePath} fill={`url(#${creaseGradId})`} />
          </g>

          {/* Front bright azure left & right vertical legs */}
          <path d={leftLegPath} fill={`url(#${frontGradId})`} />
          <path d={rightLegPath} fill={`url(#${frontGradId})`} />

          {/* Smooth curved top peak fold highlight bridges */}
          <path
            d={leftPeakHighlight}
            fill="none"
            stroke="#22ADF0"
            strokeWidth="4.8"
            strokeLinecap="round"
          />
          <path
            d={rightPeakHighlight}
            fill="none"
            stroke="#22ADF0"
            strokeWidth="4.8"
            strokeLinecap="round"
          />

          {/* Subtle specular flash across front legs right after the snap */}
          {sheenOpacity > 0 && (
            <g clipPath={`url(#${legsClipId})`} opacity={sheenOpacity}>
              <rect
                x={lerp(-140, 520, sheenP)}
                y="0"
                width="115"
                height="512"
                fill={`url(#${sheenGradId})`}
                transform="skewX(-18)"
              />
            </g>
          )}
        </g>
      </svg>
    </div>
  );
};
