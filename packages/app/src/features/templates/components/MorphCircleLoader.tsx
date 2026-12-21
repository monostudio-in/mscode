// packages/app/src/features/templates/components/MorphCircleLoader.tsx
// Chrome-style organic morphing circle loader:
// wavy snake-like ring -> tight circle -> horizontally stretched wavy loop -> crisp circle.

import React, { useEffect, useRef } from 'react';

interface MorphCircleLoaderProps {
  size?: number;
  active?: boolean;
  /** Pull progress 0..1 when dragging down manually before refresh starts. */
  pullProgress?: number;
  className?: string;
}

const POINTS = 72;

function buildMorphPath(phase: number, cx: number, cy: number): string {
  // Cycle 0..4:
  // 0..1: loose wavy snake-like circle -> tight crisp circle
  // 1..2: tight crisp circle -> horizontally wavy relaxed loop
  // 2..3: horizontally wavy relaxed loop -> crisp circle
  // 3..4: crisp circle -> loose wavy snake-like circle
  const p = ((phase % 4) + 4) % 4;
  const smooth = (t: number) => t * t * (3 - 2 * t);

  let waveAmp = 0;
  let waveFreq = 5;
  let scaleX = 1;
  let scaleY = 1;
  let baseR = 13;

  if (p < 1) {
    const k = smooth(p);
    waveAmp = 3.2 * (1 - k);
    waveFreq = 6;
    baseR = 14.2 * (1 - k) + 10.6 * k;
    scaleX = 1;
    scaleY = 1;
  } else if (p < 2) {
    const k = smooth(p - 1);
    waveAmp = 2.6 * k;
    waveFreq = 4;
    baseR = 10.6 * (1 - k) + 12.2 * k;
    scaleX = 1 + 0.34 * k;
    scaleY = 1 - 0.16 * k;
  } else if (p < 3) {
    const k = smooth(p - 2);
    waveAmp = 2.6 * (1 - k);
    waveFreq = 4;
    baseR = 12.2 * (1 - k) + 11.4 * k;
    scaleX = 1.34 * (1 - k) + 1 * k;
    scaleY = 0.84 * (1 - k) + 1 * k;
  } else {
    const k = smooth(p - 3);
    waveAmp = 3.2 * k;
    waveFreq = 6;
    baseR = 11.4 * (1 - k) + 14.2 * k;
    scaleX = 1;
    scaleY = 1;
  }

  const rotOffset = phase * Math.PI * 0.65;
  const coords: Array<[number, number]> = [];

  for (let i = 0; i < POINTS; i++) {
    const theta = (i / POINTS) * Math.PI * 2;
    const ripple =
      waveAmp *
      (Math.sin(theta * waveFreq + rotOffset) * 0.72 +
        Math.cos(theta * (waveFreq - 1) - rotOffset * 1.1) * 0.28);
    const r = baseR + ripple;
    const x = cx + Math.cos(theta) * r * scaleX;
    const y = cy + Math.sin(theta) * r * scaleY;
    coords.push([x, y]);
  }

  let d = '';
  for (let i = 0; i < POINTS; i++) {
    const curr = coords[i]!;
    const next = coords[(i + 1) % POINTS]!;
    const midX = (curr[0] + next[0]) * 0.5;
    const midY = (curr[1] + next[1]) * 0.5;
    if (i === 0) {
      const prev = coords[POINTS - 1]!;
      const startX = (prev[0] + curr[0]) * 0.5;
      const startY = (prev[1] + curr[1]) * 0.5;
      d = `M ${startX.toFixed(2)} ${startY.toFixed(2)} Q ${curr[0].toFixed(2)} ${curr[1].toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`;
    } else {
      d += ` Q ${curr[0].toFixed(2)} ${curr[1].toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`;
    }
  }
  return `${d} Z`;
}

export const MorphCircleLoader: React.FC<MorphCircleLoaderProps> = ({
  size = 42,
  active = false,
  pullProgress = 1,
  className = '',
}) => {
  const pathRef = useRef<SVGPathElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const pathEl = pathRef.current;
    const svgEl = svgRef.current;
    if (!pathEl || !svgEl) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (!active || prefersReduced) {
      const staticPhase = pullProgress < 1 ? pullProgress * 1.15 : 1.0;
      pathEl.setAttribute('d', buildMorphPath(staticPhase, 24, 24));
      svgEl.style.transform = `rotate(${Math.round(pullProgress * 220)}deg)`;
      return;
    }

    let rafId = 0;
    const startTs = performance.now();

    const tick = (now: number) => {
      const elapsedSec = (now - startTs) / 1000;
      // Full 4-stage morph every ~2.4s while gently spinning like Chrome refresh
      const phase = elapsedSec * 1.65;
      const angle = elapsedSec * 290;
      pathEl.setAttribute('d', buildMorphPath(phase, 24, 24));
      svgEl.style.transform = `rotate(${angle.toFixed(1)}deg)`;
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [active, pullProgress]);

  return (
    <div
      className={`ms-tpl-morph-loader${className ? ` ${className}` : ''}`}
      style={{
        width: size,
        height: size,
        opacity: Math.max(0.15, Math.min(1, pullProgress)),
        transform: `scale(${0.7 + Math.min(1, pullProgress) * 0.3})`,
      }}
      role="status"
      aria-label="Refreshing templates"
    >
      <svg
        ref={svgRef}
        width={size}
        height={size}
        viewBox="0 0 48 48"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        style={{ willChange: 'transform', overflow: 'visible' }}
      >
        <path
          ref={pathRef}
          d={buildMorphPath(0, 24, 24)}
          stroke="var(--ms-accent, #007acc)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </svg>
    </div>
  );
};
