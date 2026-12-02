// packages/app/src/core/l10n/l10nStore.ts

import { create } from 'zustand';

export interface L10nState {
  localeSetting: string;
  locale: string;
  isRtl: boolean;
  version: number;
}

export const useL10nStore = create<L10nState>(() => ({
  localeSetting: 'auto',
  locale: 'en',
  isRtl: false,
  version: 0,
}));
