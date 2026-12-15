// src/features/onboarding/tours/registry.ts
// Central manifest of all Spotlight Onboarding walkthroughs (implemented & planned).
// Add new walkthrough modules under `./tours/` and register them below.

import { useSpotlightStore } from '../spotlightStore';
import type { SpotlightTourDefinition } from '../types';
import { monoBrowserTour } from './monoBrowserTour';

/** Planned tour stubs kept visible here so future onboarding tasks plug straight in. */
export const PLANNED_ONBOARDING_TOURS: SpotlightTourDefinition[] = [
  {
    id: 'first-time-add-folder',
    title: 'Add Workspace Folder',
    feature: 'explorer',
    status: 'planned',
    description: 'Guides new users on opening or adding a project folder in Explorer.',
    steps: [],
  },
  {
    id: 'run-html-file',
    title: 'Run & Preview HTML Files',
    feature: 'runner',
    status: 'planned',
    description: 'Highlights how to launch live HTML previews inside Mono Browser.',
    steps: [],
  },
];

export const READY_ONBOARDING_TOURS: SpotlightTourDefinition[] = [
  monoBrowserTour,
];

export const ALL_ONBOARDING_TOURS: SpotlightTourDefinition[] = [
  ...READY_ONBOARDING_TOURS,
  ...PLANNED_ONBOARDING_TOURS,
];

let registered = false;

export function ensureOnboardingToursRegistered(): void {
  if (registered) return;
  registered = true;
  useSpotlightStore.getState().registerTours(ALL_ONBOARDING_TOURS);
}
