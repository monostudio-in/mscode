// src/features/onboarding/SpotlightOverlay.tsx
// Global Spotlight Onboarding host rendering a dimmed SVG cutout backdrop, pulsing focus ring,
// animated directional arrow, animated gesture cue, and clamped tooltip card.

import React, { useCallback, useEffect, useId, useLayoutEffect, useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useBackButtonStore } from '@/store/backButtonStore';
import { t } from '@/core/l10n';
import { getZoomedClientRect, getZoomedViewportSize } from '@/core/display/dpiScale';
import { useSpotlightStore } from './spotlightStore';
import { ensureOnboardingToursRegistered } from './tours/registry';
import type { SpotlightPlacement } from './types';
import './SpotlightOverlay.css';

export interface SpotlightRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TooltipLayoutResult {
  left: number;
  top: number;
  width: number;
  side: 'above' | 'below';
  arrowLeft: number;
  arrowTop: number;
}

export function computeSpotlightTooltipLayout(params: {
  cutout: SpotlightRect;
  viewportW: number;
  viewportH: number;
  preferredPlacement?: SpotlightPlacement;
  tooltipW?: number;
  tooltipEstH?: number;
}): TooltipLayoutResult {
  const vw = Math.max(240, params.viewportW || 360);
  const vh = Math.max(240, params.viewportH || 640);
  const margin = 12;
  const arrowSize = 22;
  const gap = arrowSize + 8;
  const width = Math.min(params.tooltipW ?? 320, vw - margin * 2);
  const estH = params.tooltipEstH ?? 210;

  const spaceBelow = vh - (params.cutout.y + params.cutout.height) - margin;
  const spaceAbove = params.cutout.y - margin;

  let side: 'above' | 'below' = 'below';
  if (params.preferredPlacement === 'top') {
    side = spaceAbove >= Math.min(estH, 160) || spaceAbove > spaceBelow ? 'above' : 'below';
  } else if (params.preferredPlacement === 'bottom') {
    side = spaceBelow >= Math.min(estH, 160) || spaceBelow >= spaceAbove ? 'below' : 'above';
  } else {
    side = spaceBelow >= spaceAbove ? 'below' : 'above';
  }

  const targetCenterX = params.cutout.x + params.cutout.width / 2;
  const left = Math.max(margin, Math.min(vw - width - margin, targetCenterX - width / 2));

  let top =
    side === 'below'
      ? params.cutout.y + params.cutout.height + gap
      : params.cutout.y - estH - gap;
  top = Math.max(margin, Math.min(vh - estH - margin, top));

  const arrowLeft = Math.max(
    left + 16,
    Math.min(left + width - 16 - arrowSize, targetCenterX - arrowSize / 2),
  );
  const arrowTop =
    side === 'below'
      ? Math.max(params.cutout.y + params.cutout.height + 4, top - arrowSize - 4)
      : Math.min(params.cutout.y - arrowSize - 4, top + estH + 4);

  return { left, top, width, side, arrowLeft, arrowTop };
}

export const SpotlightOverlay: React.FC = () => {
  ensureOnboardingToursRegistered();

  const activeTourId = useSpotlightStore((s) => s.activeTourId);
  const stepIndex = useSpotlightStore((s) => s.stepIndex);
  const tours = useSpotlightStore((s) => s.tours);
  const nextStep = useSpotlightStore((s) => s.nextStep);
  const prevStep = useSpotlightStore((s) => s.prevStep);
  const skipTour = useSpotlightStore((s) => s.skipTour);

  const rawMaskId = useId();
  const maskId = `ms-spotlight-mask-${rawMaskId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const activeTour = activeTourId ? tours[activeTourId] : undefined;
  const activeStep = activeTour?.steps?.[stepIndex];

  const [cutout, setCutout] = useState<SpotlightRect | null>(null);
  const [tooltipHeight, setTooltipHeight] = useState<number>(210);
  const tooltipElRef = React.useRef<HTMLDivElement | null>(null);

  const measureTarget = useCallback(() => {
    if (!activeStep || typeof document === 'undefined') {
      setCutout(null);
      return;
    }
    const target = document.querySelector(activeStep.targetSelector) as HTMLElement | null;
    if (!target) {
      setCutout(null);
      return;
    }
    const rect = getZoomedClientRect(target);
    if (rect.width <= 0 && rect.height <= 0) {
      setCutout(null);
      return;
    }
    const pad = activeStep.padding ?? 6;
    const viewport = getZoomedViewportSize();
    const vw = viewport.width || 1024;
    const vh = viewport.height || 768;
    const x = Math.max(2, rect.left - pad);
    const y = Math.max(2, rect.top - pad);
    const width = Math.min(vw - x - 2, rect.width + pad * 2);
    const height = Math.min(vh - y - 2, rect.height + pad * 2);
    setCutout({ x, y, width, height });
  }, [activeStep]);

  useLayoutEffect(() => {
    if (!activeStep) {
      setCutout(null);
      return;
    }
    measureTarget();
    const raf = requestAnimationFrame(measureTarget);
    const retryTimer = window.setTimeout(measureTarget, 120);

    const target = document.querySelector(activeStep.targetSelector) as HTMLElement | null;
    let resizeObs: ResizeObserver | null = null;
    if (target && typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(measureTarget);
      resizeObs.observe(target);
    }

    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, true);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(retryTimer);
      resizeObs?.disconnect();
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget, true);
    };
  }, [activeStep, measureTarget]);

  useLayoutEffect(() => {
    if (!tooltipElRef.current) return;
    const h = getZoomedClientRect(tooltipElRef.current).height;
    if (h > 0 && Math.abs(h - tooltipHeight) > 2) {
      setTooltipHeight(h);
    }
  }, [activeStep, cutout, tooltipHeight]);

  // Escape & hardware back button support
  useEffect(() => {
    if (!activeTour || !activeStep) return;
    const handlerId = 'spotlight-onboarding-overlay';
    useBackButtonStore.getState().push(handlerId, () => {
      skipTour();
      return true;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        skipTour();
      } else if (e.key === 'Enter' || e.key === 'ArrowRight') {
        e.preventDefault();
        nextStep();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        prevStep();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      useBackButtonStore.getState().remove(handlerId);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [activeTour, activeStep, skipTour, nextStep, prevStep]);

  if (!activeTour || !activeStep || !cutout) return null;

  const viewport = typeof window !== 'undefined' ? getZoomedViewportSize() : { width: 1024, height: 768 };
  const vw = viewport.width || 1024;
  const vh = viewport.height || 768;
  const radius = activeStep.borderRadius ?? 4;
  const layout = computeSpotlightTooltipLayout({
    cutout,
    viewportW: vw,
    viewportH: vh,
    preferredPlacement: activeStep.placement,
    tooltipW: 320,
    tooltipEstH: tooltipHeight,
  });

  const isFirst = stepIndex === 0;
  const isLast = stepIndex + 1 >= activeTour.steps.length;

  return (
    <div
      className="ms-spotlight-root"
      role="dialog"
      aria-modal="true"
      aria-label={activeStep.title}
    >
      {/* Dimmed Backdrop with transparent SVG Spotlight Cutout */}
      <svg
        className="ms-spotlight-backdrop-svg"
        width={vw}
        height={vh}
        viewBox={`0 0 ${vw} ${vh}`}
        onClick={(e) => {
          e.stopPropagation();
          nextStep();
        }}
      >
        <defs>
          <mask id={maskId}>
            <rect x={0} y={0} width={vw} height={vh} fill="white" />
            <rect
              x={cutout.x}
              y={cutout.y}
              width={cutout.width}
              height={cutout.height}
              rx={radius}
              ry={radius}
              fill="black"
            />
          </mask>
        </defs>
        <rect
          x={0}
          y={0}
          width={vw}
          height={vh}
          fill="rgba(4, 6, 10, 0.72)"
          mask={`url(#${maskId})`}
        />
      </svg>

      {/* Highlighted Cutout Ring */}
      <div
        className="ms-spotlight-ring"
        style={{
          left: cutout.x,
          top: cutout.y,
          width: cutout.width,
          height: cutout.height,
          borderRadius: radius,
        }}
      />

      {/* Animated Directional Arrow */}
      <div
        className={`ms-spotlight-arrow-wrap ${layout.side === 'below' ? 'point-up' : 'point-down'}`}
        style={{
          left: layout.arrowLeft,
          top: layout.arrowTop,
          width: 22,
          height: 22,
        }}
        aria-hidden="true"
      >
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{
            transform: layout.side === 'below' ? 'rotate(0deg)' : 'rotate(180deg)',
          }}
        >
          <line x1="12" y1="20" x2="12" y2="5" />
          <polyline points="6 11 12 5 18 11" />
        </svg>
      </div>

      {/* Tooltip Card */}
      <div
        ref={tooltipElRef}
        className="ms-spotlight-tooltip"
        style={{
          left: layout.left,
          top: layout.top,
          width: layout.width,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ms-spotlight-tooltip-head">
          <span className="ms-spotlight-step-badge">
            {t('Tip {0} of {1}', stepIndex + 1, activeTour.steps.length)}
          </span>
          <button
            type="button"
            className="ms-spotlight-close-btn"
            onClick={skipTour}
            aria-label={t('Skip tutorial')}
            title={t('Skip tutorial')}
          >
            <Icon name="close" size={14} />
          </button>
        </div>

        <h3 className="ms-spotlight-title">{activeStep.title}</h3>
        <p className="ms-spotlight-desc">{activeStep.description}</p>

        {(activeStep.gestureHint === 'swipe-down' || activeStep.gestureHint === 'swipe-up') && (
          <div className="ms-spotlight-gesture-cue" aria-hidden="true">
            <div className="ms-spotlight-gesture-track">
              <span
                className={`ms-spotlight-gesture-dot ${
                  activeStep.gestureHint === 'swipe-down' ? 'is-swipe-down' : 'is-swipe-up'
                }`}
              />
            </div>
            <span className="ms-spotlight-gesture-label">
              {activeStep.gestureHint === 'swipe-down'
                ? t('Swipe down on the toolbar to open')
                : t('Swipe up on the top bar to hide')}
            </span>
          </div>
        )}

        <div className="ms-spotlight-footer">
          <button
            type="button"
            className="ms-spotlight-btn-ghost"
            onClick={skipTour}
          >
            {t('Skip')}
          </button>

          <div className="ms-spotlight-actions">
            {!isFirst && (
              <button
                type="button"
                className="ms-spotlight-btn-ghost"
                onClick={prevStep}
              >
                {t('Back')}
              </button>
            )}
            <button
              type="button"
              className="ms-spotlight-btn-primary"
              onClick={nextStep}
            >
              {isLast ? t('Got it') : t('Next')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
