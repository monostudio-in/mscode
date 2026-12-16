// src/core/processes/nativeBridge.ts
// Typed Capacitor bridge wrapper for native ProcessSupervisor plugin with web/test mock support.

import { Capacitor, registerPlugin } from '@capacitor/core';
import type {
  OrphanProcessInfo,
  PortsSource,
  ProcessCategory,
  ProcessEnvironment,
  ProcessIdentity,
  ProcessStatus,
  RestartableMode,
  StorageSummary,
  SystemSummary,
} from './types';

export interface NativeSpawnRequest {
  id?: string;
  name: string;
  category: ProcessCategory;
  environment: ProcessEnvironment;
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  ports?: number[];
  extensionId?: string;
  restartable?: RestartableMode;
  maxRamLimitMB?: number;
  limitAction?: 'warn' | 'stop';
}

export interface NativeProcessRecordPayload {
  id: string;
  pid: number;
  pgid: number;
  startTime: number;
  name: string;
  category: ProcessCategory;
  status: ProcessStatus;
  extensionId?: string;
  command: string;
  args?: string[];
  cwd?: string;
  envKeys?: string[];
  environment: ProcessEnvironment;
  ramMB?: number;
  ramKind?: 'pss' | 'rss';
  cpuPercent?: number;
  uptimeSeconds?: number;
  startedAt?: number;
  ports?: number[];
  portsSource?: PortsSource;
  restartable?: RestartableMode;
  exit?: { code: number | null; signal: string | null; at: number; hint?: string };
  maxRamLimitMB?: number;
  limitAction?: 'warn' | 'stop';
  logId?: string;
}

export interface NativeMetricSample {
  id: string;
  pid: number;
  gone?: boolean;
  name?: string;
  ramMB?: number;
  ramKind?: 'pss' | 'rss';
  cpuPercent?: number;
  hasCpuSample?: boolean;
  uptimeSeconds?: number;
  ports?: number[];
  portsSource?: PortsSource;
}

export interface NativeClearCacheResult {
  clearedMB: number;
  cancelled?: boolean;
  skippedActiveCount?: number;
}

export interface ProcessSupervisorPluginContract {
  spawn(options: NativeSpawnRequest): Promise<NativeProcessRecordPayload>;
  signal(options: { id: string; signal: 'SIGTERM' | 'SIGKILL' }): Promise<{ ok: boolean }>;
  markUnresponsive(options: { id: string }): Promise<void>;
  list(): Promise<{ processes: NativeProcessRecordPayload[] }>;
  getLog(options: { id: string; sinceOffset?: number }): Promise<{
    chunk: string;
    nextOffset: number;
    truncated: boolean;
  }>;
  writeStdin(options: { id: string; data: string }): Promise<void>;
  declarePort(options: { id: string; port: number }): Promise<void>;
  collect(options: {
    identities?: Array<ProcessIdentity & { id: string }>;
  }): Promise<{ samples: NativeMetricSample[] }>;
  getSystemSummary(options?: { childrenMB?: number }): Promise<
    Omit<SystemSummary, 'storage'>
  >;
  getStorageSummary(): Promise<StorageSummary>;
  cancelStorageSummary(): Promise<void>;
  clearCache(options: { folders: string[] }): Promise<NativeClearCacheResult>;
  cancelClearCache(): Promise<void>;
  scanOrphans(): Promise<{ orphans: OrphanProcessInfo[] }>;
  killOrphans(options: { pids: number[] }): Promise<{ killed: number }>;
  setConfig(options: { logBufferMB?: number }): Promise<void>;
  addListener(
    eventName: 'started' | 'exited' | 'logBatch' | 'trimMemory' | 'cacheProgress' | 'notificationCount',
    listenerFunc: (payload: any) => void,
  ): Promise<{ remove: () => void }>;
}

const RawPlugin = registerPlugin<ProcessSupervisorPluginContract>('ProcessSupervisor');

export function isNativeProcessSupervisorAvailable(): boolean {
  try {
    return typeof Capacitor?.isNativePlatform === 'function' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getWebSystemSummaryFallback(childrenMB = 0): SystemSummary {
  const perfMem =
    typeof performance !== 'undefined' ? (performance as any).memory : undefined;
  const appPssMB = perfMem?.usedJSHeapSize
    ? Math.round((perfMem.usedJSHeapSize / (1024 * 1024)) * 10) / 10
    : 64;
  const deviceTotalRamMB =
    typeof navigator !== 'undefined' && typeof (navigator as any).deviceMemory === 'number'
      ? Math.max(2048, (navigator as any).deviceMemory * 1024)
      : 4096;
  const totalAppRamMB = Math.round((appPssMB + childrenMB) * 10) / 10;
  const availableDeviceRamMB = Math.max(256, Math.round(deviceTotalRamMB * 0.45));
  return {
    appPssMB,
    childrenMB,
    totalAppRamMB,
    availableDeviceRamMB,
    deviceTotalRamMB,
    lowMemoryThresholdMB: 400,
    lowMemory: false,
    notificationsEnabled: true,
    cpuLoadPercent: 0,
    storage: {
      prefixMB: 0,
      alpineMB: 0,
      cacheMB: 0,
      computedAt: Date.now(),
      folders: [],
    },
  };
}

export const nativeProcessBridge = {
  isNative: isNativeProcessSupervisorAvailable,

  async spawn(options: NativeSpawnRequest): Promise<NativeProcessRecordPayload> {
    if (!isNativeProcessSupervisorAvailable()) {
      const now = Date.now();
      const pid = Math.floor(10000 + Math.random() * 50000);
      return {
        id: options.id || `sim_${now}_${Math.random().toString(36).slice(2, 7)}`,
        pid,
        pgid: pid,
        startTime: Math.floor(now / 10),
        name: options.name,
        category: options.category,
        status: 'running',
        extensionId: options.extensionId,
        command: options.command,
        args: options.args ?? [],
        cwd: options.cwd ?? '/',
        envKeys: Object.keys(options.env ?? {}),
        environment: options.environment,
        ramMB: 0,
        ramKind: 'rss',
        cpuPercent: 0,
        uptimeSeconds: 0,
        startedAt: now,
        ports: options.ports ?? [],
        portsSource: options.ports?.length ? 'declared' : 'none',
        restartable: options.restartable ?? 'generic',
        maxRamLimitMB: options.maxRamLimitMB,
        limitAction: options.limitAction ?? 'warn',
        logId: options.id || `sim_${now}`,
      };
    }
    return RawPlugin.spawn(options);
  },

  async signal(id: string, signal: 'SIGTERM' | 'SIGKILL'): Promise<{ ok: boolean }> {
    if (!isNativeProcessSupervisorAvailable()) return { ok: true };
    return RawPlugin.signal({ id, signal });
  },

  async markUnresponsive(id: string): Promise<void> {
    if (!isNativeProcessSupervisorAvailable()) return;
    await RawPlugin.markUnresponsive({ id }).catch(() => {});
  },

  async list(): Promise<NativeProcessRecordPayload[]> {
    if (!isNativeProcessSupervisorAvailable()) return [];
    const res = await RawPlugin.list();
    return Array.isArray(res?.processes) ? res.processes : [];
  },

  async getLog(
    id: string,
    sinceOffset = 0,
  ): Promise<{ chunk: string; nextOffset: number; truncated: boolean }> {
    if (!isNativeProcessSupervisorAvailable()) {
      return { chunk: '', nextOffset: sinceOffset, truncated: false };
    }
    return RawPlugin.getLog({ id, sinceOffset });
  },

  async writeStdin(id: string, data: string): Promise<void> {
    if (!isNativeProcessSupervisorAvailable()) return;
    await RawPlugin.writeStdin({ id, data });
  },

  async declarePort(id: string, port: number): Promise<void> {
    if (!isNativeProcessSupervisorAvailable()) return;
    await RawPlugin.declarePort({ id, port }).catch(() => {});
  },

  async collect(
    identities?: Array<ProcessIdentity & { id: string }>,
  ): Promise<NativeMetricSample[]> {
    if (!isNativeProcessSupervisorAvailable()) return [];
    const res = await RawPlugin.collect(identities ? { identities } : {});
    return Array.isArray(res?.samples) ? res.samples : [];
  },

  async getSystemSummary(childrenMB = 0): Promise<SystemSummary> {
    if (!isNativeProcessSupervisorAvailable()) {
      return getWebSystemSummaryFallback(childrenMB);
    }
    const base = await RawPlugin.getSystemSummary({ childrenMB });
    return {
      ...base,
      storage: {
        prefixMB: 0,
        alpineMB: 0,
        cacheMB: 0,
        computedAt: 0,
      },
    };
  },

  async getStorageSummary(): Promise<StorageSummary> {
    if (!isNativeProcessSupervisorAvailable()) {
      return { prefixMB: 0, alpineMB: 0, cacheMB: 0, computedAt: Date.now(), folders: [] };
    }
    return RawPlugin.getStorageSummary();
  },

  async cancelStorageSummary(): Promise<void> {
    if (!isNativeProcessSupervisorAvailable()) return;
    await RawPlugin.cancelStorageSummary().catch(() => {});
  },

  async clearCache(folders: string[]): Promise<NativeClearCacheResult> {
    if (!isNativeProcessSupervisorAvailable()) {
      return { clearedMB: 0, cancelled: false, skippedActiveCount: 0 };
    }
    return RawPlugin.clearCache({ folders });
  },

  async cancelClearCache(): Promise<void> {
    if (!isNativeProcessSupervisorAvailable()) return;
    await RawPlugin.cancelClearCache().catch(() => {});
  },

  async scanOrphans(): Promise<OrphanProcessInfo[]> {
    if (!isNativeProcessSupervisorAvailable()) return [];
    const res = await RawPlugin.scanOrphans();
    return Array.isArray(res?.orphans) ? res.orphans : [];
  },

  async killOrphans(pids: number[]): Promise<number> {
    if (!isNativeProcessSupervisorAvailable() || pids.length === 0) return 0;
    const res = await RawPlugin.killOrphans({ pids });
    return Number(res?.killed ?? 0);
  },

  async setConfig(logBufferMB: number): Promise<void> {
    if (!isNativeProcessSupervisorAvailable()) return;
    await RawPlugin.setConfig({ logBufferMB }).catch(() => {});
  },

  addListener(
    eventName: 'started' | 'exited' | 'logBatch' | 'trimMemory' | 'cacheProgress' | 'notificationCount',
    cb: (payload: any) => void,
  ): Promise<{ remove: () => void }> | null {
    if (!isNativeProcessSupervisorAvailable()) return null;
    try {
      return RawPlugin.addListener(eventName, cb);
    } catch {
      return null;
    }
  },
};
