// src/features/explorer/smartPaste/weights.ts
// Centralized scoring weights and sizing budgets for Smart Paste.

export const WEIGHTS = {
  headerPath: 100,
  fenceTitle: 95,
  mandatory: 92,
  testFile: 85,
  specialFile: 85,
  entryPoint: 80,
  entryExistsDelta: -40,
  primarySymbol: 75,
  secondarySymbol: 62,
  markupTitle: 60,
  repeatedSymbol: 42,
  conventionMatch: 10,
  collisionVariantDelta: -25,
  fallback: 20,
} as const;

export const THRESHOLDS = {
  autoFillMinConfidence: 70,
  autoFillMinMargin: 10,
  maxCandidates: 6,
  maxFilenameLength: 260,
  maxSegmentLength: 100,
  sampleHeadBytes: 64 * 1024,
  sampleTailBytes: 4 * 1024,
  maxSymbolExtractBytes: 512 * 1024,
  providerSampleBytes: 4 * 1024,
  conventionMinFiles: 3,
  conventionMinRatio: 0.6,
} as const;
