// src/core/extensionAPI/modules/analyticsModule.ts
// Public Extension API (`mscode.analytics`) exposing per-project IndexedDB analytics reports,
// storage metrics, and clean read/query hooks for future visual dashboards and extensions.

import {
  projectAnalyticsService,
  type ClearAnalyticsOptions,
  type AnalyticsSignal,
} from '@/core/services/projectAnalyticsService';
import { getFileStatsForAnalytics } from '@/core/services/fileMetadataService';

export const createAnalyticsModule = (_extId: string) => ({
  /** Returns whether the master analytics switch is currently enabled in Settings. */
  isEnabled: (): boolean => projectAnalyticsService.isEnabled(),

  /** Returns whether a specific analytics signal is enabled. */
  isSignalEnabled: (signal: AnalyticsSignal): boolean =>
    projectAnalyticsService.isSignalEnabled(signal),

  /** High-level summary for the current (or specified) project over the last N days. */
  getProjectSummary: (projectKey?: string, days = 30) =>
    projectAnalyticsService.getProjectSummary(projectKey, days),

  /** Daily coding activity time-series (activeMs, edits, saves, hourlyActivity, languages). */
  getActivityTimeSeries: (projectKey?: string, days = 30) =>
    projectAnalyticsService.getActivityTimeSeries(projectKey, days),

  /** Latest project structure & language breakdown (files, LOC, bytes per language). */
  getLanguageBreakdown: (projectKey?: string) =>
    projectAnalyticsService.getLanguageBreakdown(projectKey),

  /** Diagnostics error/warning trend over time. */
  getDiagnosticsTrend: (projectKey?: string, days = 30) =>
    projectAnalyticsService.getDiagnosticsTrend(projectKey, days),

  /** Git commit velocity & diff stats over time. */
  getGitVelocity: (projectKey?: string, days = 30) =>
    projectAnalyticsService.getGitVelocity(projectKey, days),

  /** Aggregated terminal command frequency & runtime breakdown. */
  getTerminalCommandStats: (projectKey?: string, days = 30) =>
    projectAnalyticsService.getTerminalCommandStats(projectKey, days),

  /** Complete bundled report payload ready for visual dashboards & graph renderers. */
  getFullProjectReport: (projectKey?: string, days = 30) =>
    projectAnalyticsService.getFullProjectReport(projectKey, days),

  /** Trigger a fresh project structure / LOC scan for the active (or specified) workspace. */
  scanProjectMetrics: (workspacePath?: string) =>
    projectAnalyticsService.scanAndRecordProjectMetrics(workspacePath, { force: true }),

  /** File open/edit metadata summary from `file_metadata` store. */
  getFileStats: (limit = 20) => getFileStatsForAnalytics(limit),

  /** Storage usage report (bytes + counts per signal and per project). */
  getStorageUsage: (projectKey?: string) =>
    projectAnalyticsService.getStorageUsage(projectKey),

  /** Clear analytics data by time window (`lastDays`), current `project`, or `all`. */
  clearAnalytics: (options: ClearAnalyticsOptions) =>
    projectAnalyticsService.clearAnalytics(options),
});
