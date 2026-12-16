// src/core/processes/tierCalculator.ts
// Device-aware PerformanceTier calculation with downward immediate transition and
// upward hysteresis (+200 MB margin & 5s stability requirement per PROCESS_MANAGER_SPEC §8.1).

import type { PerformanceTier, ResourcePressureEvent } from './types';

export interface TierInputs {
  availableDeviceRamMB: number;
  deviceTotalRamMB: number;
  lowMemoryThresholdMB?: number;
  lowMemory?: boolean;
  cpuLoadPercent?: number;
  trimLevel?: number;
  now?: number;
}

export interface TierHysteresisState {
  currentTier: PerformanceTier;
  pendingUpwardTier: PerformanceTier | null;
  pendingUpwardSinceMs: number | null;
}

export interface TierTransitionResult {
  tier: PerformanceTier;
  changed: boolean;
  event: ResourcePressureEvent | null;
  thresholds: { lowThresholdMB: number; highThresholdMB: number };
}

const UPWARD_MARGIN_MB = 200;
const UPWARD_STABLE_MS = 5000;

// Android ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW = 10
const TRIM_MEMORY_RUNNING_LOW = 10;

const TIER_RANK: Record<PerformanceTier, number> = {
  LOW: 0,
  BALANCED: 1,
  HIGH: 2,
};

export function computeTierThresholds(
  deviceTotalRamMB: number,
  memoryInfoThresholdMB: number = 0,
): { lowThresholdMB: number; highThresholdMB: number } {
  const safeTotal = Math.max(512, Number(deviceTotalRamMB) || 0);
  const lowThresholdMB = Math.max(
    400,
    safeTotal * 0.08,
    Number(memoryInfoThresholdMB) || 0,
  );
  const highThresholdMB = Math.max(1200, safeTotal * 0.2);
  return { lowThresholdMB, highThresholdMB };
}

export function evaluateRawTier(inputs: TierInputs): {
  rawTier: PerformanceTier;
  reason: ResourcePressureEvent['reason'];
  thresholds: { lowThresholdMB: number; highThresholdMB: number };
} {
  const thresholds = computeTierThresholds(
    inputs.deviceTotalRamMB,
    inputs.lowMemoryThresholdMB ?? 0,
  );
  const avail = Number(inputs.availableDeviceRamMB) || 0;
  const cpu = Number(inputs.cpuLoadPercent) || 0;
  const trim = inputs.trimLevel ?? 0;

  if (trim >= TRIM_MEMORY_RUNNING_LOW) {
    return { rawTier: 'LOW', reason: 'trim-memory', thresholds };
  }
  if (inputs.lowMemory || avail < thresholds.lowThresholdMB) {
    return { rawTier: 'LOW', reason: 'low-available-ram', thresholds };
  }
  if (avail >= thresholds.highThresholdMB && cpu < 60) {
    return { rawTier: 'HIGH', reason: 'recovered', thresholds };
  }
  return {
    rawTier: 'BALANCED',
    reason: cpu >= 60 && avail >= thresholds.highThresholdMB ? 'cpu-high' : 'low-available-ram',
    thresholds,
  };
}

export function createInitialTierState(
  initialTier: PerformanceTier = 'BALANCED',
): TierHysteresisState {
  return {
    currentTier: initialTier,
    pendingUpwardTier: null,
    pendingUpwardSinceMs: null,
  };
}

/**
 * Updates hysteresis state in-place / returns transition metadata.
 * - Downward transitions happen IMMEDIATELY to protect the device.
 * - Upward transitions require `+200 MB` above target threshold AND 5s stability.
 */
export function updateTierWithHysteresis(
  state: TierHysteresisState,
  inputs: TierInputs,
): TierTransitionResult {
  const now = inputs.now ?? Date.now();
  const { rawTier, reason, thresholds } = evaluateRawTier(inputs);
  const prevTier = state.currentTier;

  // Immediate downward transition
  if (TIER_RANK[rawTier] < TIER_RANK[prevTier]) {
    state.currentTier = rawTier;
    state.pendingUpwardTier = null;
    state.pendingUpwardSinceMs = null;
    return {
      tier: rawTier,
      changed: true,
      event: {
        tier: rawTier,
        previousTier: prevTier,
        reason,
        ...(inputs.trimLevel !== undefined ? { trimLevel: inputs.trimLevel } : {}),
      },
      thresholds,
    };
  }

  // Same tier: cancel pending upward transition
  if (rawTier === prevTier) {
    state.pendingUpwardTier = null;
    state.pendingUpwardSinceMs = null;
    return {
      tier: prevTier,
      changed: false,
      event: null,
      thresholds,
    };
  }

  // Candidate upward transition: verify +200 MB margin above threshold
  const avail = Number(inputs.availableDeviceRamMB) || 0;
  const requiredMB =
    rawTier === 'HIGH'
      ? thresholds.highThresholdMB + UPWARD_MARGIN_MB
      : thresholds.lowThresholdMB + UPWARD_MARGIN_MB;

  if (avail < requiredMB) {
    state.pendingUpwardTier = null;
    state.pendingUpwardSinceMs = null;
    return {
      tier: prevTier,
      changed: false,
      event: null,
      thresholds,
    };
  }

  if (state.pendingUpwardTier !== rawTier || state.pendingUpwardSinceMs === null) {
    state.pendingUpwardTier = rawTier;
    state.pendingUpwardSinceMs = now;
    return {
      tier: prevTier,
      changed: false,
      event: null,
      thresholds,
    };
  }

  if (now - state.pendingUpwardSinceMs >= UPWARD_STABLE_MS) {
    state.currentTier = rawTier;
    state.pendingUpwardTier = null;
    state.pendingUpwardSinceMs = null;
    return {
      tier: rawTier,
      changed: true,
      event: {
        tier: rawTier,
        previousTier: prevTier,
        reason: 'recovered',
      },
      thresholds,
    };
  }

  return {
    tier: prevTier,
    changed: false,
    event: null,
    thresholds,
  };
}
