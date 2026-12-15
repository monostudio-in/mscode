// src/features/onboarding/tours/monoBrowserTour.ts
// First-time walkthrough for Mono Browser's swipeable Top Navigation drawer.

import { t } from '@/core/l10n';
import type { SpotlightTourDefinition } from '../types';

export const MONO_BROWSER_NAV_TOUR_ID = 'mono-browser-nav';

export const monoBrowserTour: SpotlightTourDefinition = {
  id: MONO_BROWSER_NAV_TOUR_ID,
  title: 'Mono Browser Navigation Drawer',
  feature: 'mono-browser',
  status: 'ready',
  description: 'Explains how to swipe down/up on the browser toolbar to show or hide the top tab & navigation bar.',
  steps: [
    {
      id: 'swipe-down-reveal',
      targetSelector: '[data-spotlight-id="browser-toolbar"]',
      title: t('Swipe Down for Browser Tabs'),
      description: t('Swipe down on the address toolbar anytime to reveal the top tab strip and fullscreen controls.'),
      placement: 'bottom',
      padding: 6,
      borderRadius: 4,
      gestureHint: 'swipe-down',
    },
    {
      id: 'swipe-up-hide',
      targetSelector: '[data-spotlight-id="browser-toolbar"]',
      title: t('Swipe Up to Maximize View'),
      description: t('Swipe up on the tab strip when done to smoothly tuck it away and reclaim screen space.'),
      placement: 'bottom',
      padding: 6,
      borderRadius: 4,
      gestureHint: 'swipe-up',
    },
  ],
};
