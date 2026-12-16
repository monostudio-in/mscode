// src/core/extensionAPI/modules/systemModule.ts
// Extension API: mscode.system — live RAM/CPU snapshot & Android memory pressure tier events.

import {
  getCurrentSystemResourceSnapshot,
  subscribeResourcePressure,
  useProcessRegistryStore,
} from '@/core/processes/processRegistryStore';
import type {
  Disposable,
  ResourcePressureEvent,
  SystemResourceSnapshot,
} from '@/core/processes/types';

export function createSystemModule(_extId: string) {
  return {
    /**
     * Refresh and return a snapshot of current app RAM, available device memory,
     * CPU load, and recommended performance tier (`'LOW' | 'BALANCED' | 'HIGH'`).
     */
    async getResources(): Promise<SystemResourceSnapshot> {
      await useProcessRegistryStore.getState().refreshMetricsOnce();
      return getCurrentSystemResourceSnapshot();
    },

    /**
     * Subscribe to real-time performance tier changes triggered by Android
     * `onTrimMemory`, device low-memory thresholds, or recovery hysteresis.
     */
    onResourcePressure(
      listener: (ev: ResourcePressureEvent) => void,
    ): Disposable {
      const unsub = subscribeResourcePressure(listener);
      return { dispose: unsub };
    },
  };
}
