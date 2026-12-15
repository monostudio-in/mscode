// src/features/onboarding/types.ts
// Core contracts for the reusable Spotlight Onboarding & Guided Walkthrough system.

export type SpotlightPlacement = 'auto' | 'top' | 'bottom' | 'left' | 'right';

export type SpotlightGestureHint = 'swipe-down' | 'swipe-up' | 'tap' | 'pinch' | null;

export type SpotlightTourStatus = 'ready' | 'planned';

export interface SpotlightStep {
  /** Unique step identifier within the tour. */
  id: string;
  /** CSS selector locating the highlighted element (prefers `data-spotlight-id`). */
  targetSelector: string;
  /** Short plain-language heading for the tooltip. */
  title: string;
  /** Concise explanation shown inside the tooltip card. */
  description: string;
  /** Preferred side for tooltip placement relative to the spotlight cutout. */
  placement?: SpotlightPlacement;
  /** Extra padding (px) around the highlighted element bounds. */
  padding?: number;
  /** Corner radius (px) for the spotlight cutout hole. */
  borderRadius?: number;
  /** Optional animated gesture cue displayed inside the tooltip. */
  gestureHint?: SpotlightGestureHint;
}

export interface SpotlightTourDefinition {
  /** Stable persisted ID (never rename once shipped). */
  id: string;
  /** Human-readable name displayed in tour registries/inspectors. */
  title: string;
  /** Product area / feature owning this walkthrough (e.g. 'mono-browser', 'explorer', 'runner'). */
  feature: string;
  /** Readiness state so upcoming walkthroughs are clearly tracked in one registry. */
  status: SpotlightTourStatus;
  /** Short summary of what this walkthrough teaches. */
  description: string;
  /** Ordered sequence of spotlight steps. */
  steps: SpotlightStep[];
}
