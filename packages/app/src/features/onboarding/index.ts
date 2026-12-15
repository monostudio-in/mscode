// src/features/onboarding/index.ts
// Public entrypoint for the modular Spotlight Onboarding walkthrough system.

export type {
  SpotlightPlacement,
  SpotlightGestureHint,
  SpotlightTourStatus,
  SpotlightStep,
  SpotlightTourDefinition,
} from './types';

export { useSpotlightStore } from './spotlightStore';
export { SpotlightOverlay, computeSpotlightTooltipLayout } from './SpotlightOverlay';
export type { SpotlightRect, TooltipLayoutResult } from './SpotlightOverlay';

export {
  MONO_BROWSER_NAV_TOUR_ID,
  monoBrowserTour,
} from './tours/monoBrowserTour';

export {
  READY_ONBOARDING_TOURS,
  PLANNED_ONBOARDING_TOURS,
  ALL_ONBOARDING_TOURS,
  ensureOnboardingToursRegistered,
} from './tours/registry';
