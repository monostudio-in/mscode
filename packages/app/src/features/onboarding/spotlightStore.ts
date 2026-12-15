// src/features/onboarding/spotlightStore.ts
// Persisted state & registry controller for guided Spotlight Onboarding walkthroughs.

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { SpotlightStep, SpotlightTourDefinition } from './types';

interface SpotlightStoreState {
  /** Tour IDs that the user has completed or skipped. */
  completedTours: Record<string, boolean>;
  /** Registered walkthrough definitions keyed by tour ID. */
  tours: Record<string, SpotlightTourDefinition>;
  /** Currently active tour ID, or null when idle. */
  activeTourId: string | null;
  /** Zero-based index into active tour steps. */
  stepIndex: number;

  registerTour: (tour: SpotlightTourDefinition) => void;
  registerTours: (tours: SpotlightTourDefinition[]) => void;
  startTour: (tourId: string, opts?: { force?: boolean }) => boolean;
  startTourIfFirstTime: (tourId: string) => boolean;
  nextStep: () => void;
  prevStep: () => void;
  skipTour: () => void;
  completeTour: () => void;
  resetTour: (tourId: string) => void;
  resetAllTours: () => void;
  listTours: () => SpotlightTourDefinition[];
  getActiveStep: () => { tour: SpotlightTourDefinition; step: SpotlightStep; index: number; total: number } | null;
}

export const useSpotlightStore = create<SpotlightStoreState>()(
  persist(
    (set, get) => ({
      completedTours: {},
      tours: {},
      activeTourId: null,
      stepIndex: 0,

      registerTour: (tour) => {
        set((state) => ({
          tours: { ...state.tours, [tour.id]: tour },
        }));
      },

      registerTours: (tours) => {
        set((state) => {
          const next = { ...state.tours };
          for (const tour of tours) {
            next[tour.id] = tour;
          }
          return { tours: next };
        });
      },

      startTour: (tourId, opts) => {
        const state = get();
        const tour = state.tours[tourId];
        if (!tour || tour.status !== 'ready' || tour.steps.length === 0) return false;
        if (!opts?.force && state.completedTours[tourId]) return false;
        // Avoid interrupting an already running tour unless forced
        if (!opts?.force && state.activeTourId && state.activeTourId !== tourId) return false;
        set({ activeTourId: tourId, stepIndex: 0 });
        return true;
      },

      startTourIfFirstTime: (tourId) => {
        return get().startTour(tourId, { force: false });
      },

      nextStep: () => {
        const state = get();
        if (!state.activeTourId) return;
        const tour = state.tours[state.activeTourId];
        if (!tour) {
          set({ activeTourId: null, stepIndex: 0 });
          return;
        }
        if (state.stepIndex + 1 >= tour.steps.length) {
          get().completeTour();
        } else {
          set({ stepIndex: state.stepIndex + 1 });
        }
      },

      prevStep: () => {
        const state = get();
        if (!state.activeTourId || state.stepIndex <= 0) return;
        set({ stepIndex: state.stepIndex - 1 });
      },

      skipTour: () => {
        const { activeTourId, completedTours } = get();
        if (!activeTourId) return;
        set({
          completedTours: { ...completedTours, [activeTourId]: true },
          activeTourId: null,
          stepIndex: 0,
        });
      },

      completeTour: () => {
        const { activeTourId, completedTours } = get();
        if (!activeTourId) return;
        set({
          completedTours: { ...completedTours, [activeTourId]: true },
          activeTourId: null,
          stepIndex: 0,
        });
      },

      resetTour: (tourId) => {
        set((state) => {
          const nextCompleted = { ...state.completedTours };
          delete nextCompleted[tourId];
          return {
            completedTours: nextCompleted,
            ...(state.activeTourId === tourId ? { activeTourId: null, stepIndex: 0 } : {}),
          };
        });
      },

      resetAllTours: () => {
        set({ completedTours: {}, activeTourId: null, stepIndex: 0 });
      },

      listTours: () => Object.values(get().tours),

      getActiveStep: () => {
        const { activeTourId, stepIndex, tours } = get();
        if (!activeTourId) return null;
        const tour = tours[activeTourId];
        if (!tour || !tour.steps.length) return null;
        const clamped = Math.max(0, Math.min(tour.steps.length - 1, stepIndex));
        const step = tour.steps[clamped];
        if (!step) return null;
        return { tour, step, index: clamped, total: tour.steps.length };
      },
    }),
    {
      name: 'ms-spotlight-onboarding-v1',
      partialize: (state) => ({
        completedTours: state.completedTours,
      }),
    },
  ),
);
