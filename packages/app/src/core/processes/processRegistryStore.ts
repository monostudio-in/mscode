// src/core/processes/processRegistryStore.ts
// Central Zustand store + lifecycle orchestrator for the Process & Resource Manager.

import { create } from 'zustand';
import { t } from '@/core/l10n';
import { toast } from '@/store/toastStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { stripAnsi } from '@/core/debug/DebugModels';
import { ProcessLogRingBuffer } from './logRingBuffer';
import {
  nativeProcessBridge,
  getWebSystemSummaryFallback,
  type NativeMetricSample,
  type NativeProcessRecordPayload,
  type NativeSpawnRequest,
} from './nativeBridge';
import { extractPortsFromText, isValidPort } from './portDetector';
import { filterNonSecretEnv, maskSecretsInText } from './secretMasker';
import {
  createInitialTierState,
  updateTierWithHysteresis,
  type TierHysteresisState,
} from './tierCalculator';
import {
  isProcessActiveStatus,
  type KillAllMode,
  type OrphanProcessInfo,
  type PerformanceTier,
  type ProcessCategory,
  type ProcessExitEventPayload,
  type ProcessInfo,
  type ProcessStatus,
  type ResourcePressureEvent,
  type StorageSummary,
  type SystemResourceSnapshot,
  type SystemSummary,
  type WorkerProcessInfo,
} from './types';

const MAX_HISTORY_ITEMS = 20;
const HISTORY_TTL_MS = 10 * 60 * 1000;
const STOP_TIMEOUT_MS = 3000;
const RESTART_WAIT_TIMEOUT_MS = 5000;
const PANEL_POLL_MS = 2000;
const WATCHDOG_POLL_MS = 5000;
const USER_TASK_CATEGORIES = new Set<ProcessCategory>([
  'DEV_SERVER',
  'DAP',
  'BUILD_TASK',
  'TOOL',
  'OTHER',
]);

function readSetting<T>(key: string, fallback: T): T {
  try {
    const val = useSettingsStore.getState().settings?.[key];
    return (val === undefined ? fallback : val) as T;
  } catch {
    return fallback;
  }
}

// ── Non-reactive runtime maps ────────────────────────────────────────────────

const logBuffers = new Map<string, ProcessLogRingBuffer>();
const logSubscribers = new Map<string, Set<(chunk: string, offset: number) => void>>();
const perProcessExitSubscribers = new Map<
  string,
  Set<(ev: ProcessExitEventPayload) => void>
>();
const perProcessRestartSubscribers = new Map<string, Set<() => void>>();
const ownerRestartHandlers = new Map<string, () => Promise<void> | void>();
const ownerStopHandlers = new Map<string, () => Promise<void> | void>();
const globalStartListeners = new Set<(proc: ProcessInfo) => void>();
const globalExitListeners = new Set<(proc: ProcessInfo) => void>();
const resourcePressureListeners = new Set<(ev: ResourcePressureEvent) => void>();
const userStopIntent = new Map<string, 'stop' | 'kill' | 'limit'>();
const stopTimeoutTimers = new Map<string, ReturnType<typeof setTimeout>>();
const lastWatchdogWarnAt = new Map<string, number>();
const notifiedDisabledBannerIds = new Set<string>();

let initialized = false;
let isAppBackgrounded = false;
let panelPollTimer: ReturnType<typeof setInterval> | null = null;
let watchdogPollTimer: ReturnType<typeof setInterval> | null = null;
let historyPruneTimer: ReturnType<typeof setInterval> | null = null;
let idleLspCheckTimer: ReturnType<typeof setInterval> | null = null;
let lastLspActivityAt = Date.now();
let lastTrimLevel = 0;

function getOrCreateLogBuffer(id: string): ProcessLogRingBuffer {
  let buf = logBuffers.get(id);
  if (!buf) {
    const mb = Math.max(1, Number(readSetting<number>('mscode.processes.logBufferMB', 2)) || 2);
    buf = new ProcessLogRingBuffer(mb * 1024 * 1024);
    logBuffers.set(id, buf);
  }
  return buf;
}

export function sanitizeProcessCommand(raw: string): string {
  if (!raw) return '';
  let cleaned = raw;
  if (cleaned.includes('MSCODE_BANNER_SHOWN=1;')) {
    const markerMatch = cleaned.match(/return\s+127\s*;\s*\}\s*;\s*/);
    if (markerMatch && markerMatch.index !== undefined) {
      cleaned = cleaned.slice(markerMatch.index + markerMatch[0].length);
    }
  }
  return cleaned.trim();
}

function normalizeNativeRecord(
  payload: NativeProcessRecordPayload,
  prev?: ProcessInfo,
): ProcessInfo {
  const startedAt = payload.startedAt ?? prev?.startedAt ?? Date.now();
  const sanitizedCmd = sanitizeProcessCommand(payload.command || prev?.command || '');
  return {
    id: payload.id,
    pid: payload.pid ?? prev?.pid ?? 0,
    pgid: payload.pgid ?? prev?.pgid ?? payload.pid ?? 0,
    startTime: payload.startTime ?? prev?.startTime ?? 0,
    name: payload.name || prev?.name || 'process',
    category: payload.category || prev?.category || 'OTHER',
    status: payload.status || prev?.status || 'running',
    extensionId: payload.extensionId ?? prev?.extensionId,
    command: maskSecretsInText(sanitizedCmd),
    args: Array.isArray(payload.args) ? payload.args : prev?.args ?? [],
    cwd: payload.cwd || prev?.cwd || '/',
    env: prev?.env ?? {},
    envKeys: Array.isArray(payload.envKeys) ? payload.envKeys : prev?.envKeys ?? [],
    environment: payload.environment || prev?.environment || 'native',
    ramMB: typeof payload.ramMB === 'number' ? payload.ramMB : prev?.ramMB ?? 0,
    ramKind: payload.ramKind || prev?.ramKind || 'rss',
    cpuPercent: typeof payload.cpuPercent === 'number' ? payload.cpuPercent : prev?.cpuPercent ?? 0,
    hasCpuSample: prev?.hasCpuSample ?? false,
    uptimeSeconds:
      typeof payload.uptimeSeconds === 'number'
        ? payload.uptimeSeconds
        : Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
    startedAt,
    ports: Array.isArray(payload.ports) ? payload.ports : prev?.ports ?? [],
    portsSource: payload.portsSource || prev?.portsSource || 'none',
    restartable: payload.restartable || prev?.restartable || 'generic',
    exit: payload.exit ?? prev?.exit,
    maxRamLimitMB: payload.maxRamLimitMB ?? prev?.maxRamLimitMB,
    limitAction: payload.limitAction ?? prev?.limitAction ?? 'warn',
    logId: payload.logId || payload.id,
    stoppedByUser: prev?.stoppedByUser,
    restartHistory: prev?.restartHistory,
    ownerKey: prev?.ownerKey,
  };
}

export interface ProcessRegistryState {
  byId: Record<string, ProcessInfo>;
  history: ProcessInfo[];
  workers: Record<string, WorkerProcessInfo>;
  systemSummary: SystemSummary;
  storageSummary: StorageSummary | null;
  storageLoading: boolean;
  orphans: OrphanProcessInfo[];
  orphanBannerDismissed: boolean;
  notificationsDisabledWarning: boolean;
  tierState: TierHysteresisState;
  currentTier: PerformanceTier;
  panelOpen: boolean;
  selectedId: string | null;
  cacheDialogOpen: boolean;
  cacheClearProgress: { folder: string; freedMB: number; percent: number } | null;

  openPanel: (selectedId?: string) => void;
  closePanel: () => void;
  setSelectedId: (id: string | null) => void;
  setCacheDialogOpen: (open: boolean) => void;
  dismissOrphanBanner: () => void;

  initialize: () => Promise<void>;
  reconcile: () => Promise<void>;
  refreshMetricsOnce: () => Promise<void>;
  refreshStorageSummary: () => Promise<void>;
  cancelStorageSummary: () => Promise<void>;
  clearCacheFolders: (folders: string[]) => Promise<{ clearedMB: number; cancelled?: boolean }>;
  cancelClearCache: () => Promise<void>;
  scanOrphans: () => Promise<OrphanProcessInfo[]>;
  killAllOrphans: () => Promise<number>;

  spawnProcess: (req: NativeSpawnRequest & {
    ownerKey?: string;
    onOwnerRestart?: () => Promise<void> | void;
    onOwnerStop?: () => Promise<void> | void;
  }) => Promise<ProcessInfo>;
  registerObservedProcess: (
    proc: Partial<ProcessInfo> & { id: string; name: string; category: ProcessCategory },
    hooks?: {
      onOwnerRestart?: () => Promise<void> | void;
      onOwnerStop?: () => Promise<void> | void;
    },
  ) => ProcessInfo;
  markObservedExited: (id: string, code: number | null, signal?: string | null) => void;
  appendObservedLog: (id: string, chunk: string) => void;

  stopProcess: (id: string) => Promise<void>;
  killProcess: (id: string) => Promise<boolean>;
  restartProcess: (id: string) => Promise<boolean>;
  killAll: (mode: KillAllMode) => Promise<number>;
  declarePort: (id: string, port: number) => void;
  writeStdin: (id: string, data: string) => Promise<void>;
  clearLogs: (id: string) => void;

  registerWorker: (info: Omit<WorkerProcessInfo, 'status'>) => void;
  unregisterWorker: (id: string) => void;
  terminateWorker: (id: string) => void;
  sampleWorkerMemory: () => Promise<void>;
}

export const useProcessRegistryStore = create<ProcessRegistryState>((set, get) => ({
  byId: {},
  history: [],
  workers: {},
  systemSummary: getWebSystemSummaryFallback(0),
  storageSummary: null,
  storageLoading: false,
  orphans: [],
  orphanBannerDismissed: false,
  notificationsDisabledWarning: false,
  tierState: createInitialTierState('BALANCED'),
  currentTier: 'BALANCED',
  panelOpen: false,
  selectedId: null,
  cacheDialogOpen: false,
  cacheClearProgress: null,

  openPanel: (selectedId) => {
    set((s) => ({
      panelOpen: true,
      selectedId: selectedId ?? s.selectedId,
    }));
    void get().reconcile();
    void get().refreshMetricsOnce();
    void get().refreshStorageSummary();
    syncPollingLoops();
  },

  closePanel: () => {
    set({ panelOpen: false });
    void nativeProcessBridge.cancelStorageSummary();
    syncPollingLoops();
  },

  setSelectedId: (id) => {
    set({ selectedId: id });
  },

  setCacheDialogOpen: (open) => {
    set({ cacheDialogOpen: open, ...(open ? {} : { cacheClearProgress: null }) });
  },

  dismissOrphanBanner: () => {
    set({ orphanBannerDismissed: true });
  },

  initialize: async () => {
    if (initialized) return;
    initialized = true;

    const configuredBuf = Number(readSetting<number>('mscode.processes.logBufferMB', 2)) || 2;
    void nativeProcessBridge.setConfig(configuredBuf);

    nativeProcessBridge.addListener('started', (payload: NativeProcessRecordPayload) => {
      if (!payload?.id) return;
      handleNativeStarted(payload);
    });

    nativeProcessBridge.addListener(
      'exited',
      (payload: { id: string; pid?: number; status?: ProcessStatus; code: number | null; signal: string | null; hint?: string }) => {
        if (!payload?.id) return;
        handleNativeExited(payload);
      },
    );

    nativeProcessBridge.addListener(
      'logBatch',
      (payload: { id: string; chunk: string; offset?: number }) => {
        if (!payload?.id || !payload.chunk) return;
        ingestProcessLogChunk(payload.id, payload.chunk);
      },
    );

    nativeProcessBridge.addListener('trimMemory', (payload: { level: number }) => {
      lastTrimLevel = Number(payload?.level ?? 0) || 0;
      evaluateAndEmitTier(lastTrimLevel);
    });

    nativeProcessBridge.addListener(
      'cacheProgress',
      (payload: { folder: string; freedMB: number; percent: number }) => {
        set({ cacheClearProgress: payload });
      },
    );

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        isAppBackgrounded = document.visibilityState === 'hidden';
        if (!isAppBackgrounded) {
          void get().reconcile();
          if (get().panelOpen) void get().refreshMetricsOnce();
        }
        syncPollingLoops();
      });
    }

    historyPruneTimer = setInterval(pruneExpiredHistory, 30_000);
    idleLspCheckTimer = setInterval(checkIdleLspTimeout, 30_000);

    await get().reconcile();

    const orphanPolicy = readSetting<'ask' | 'never'>('mscode.processes.autoCleanupOrphans', 'ask');
    if (orphanPolicy !== 'never') {
      setTimeout(() => {
        void get().scanOrphans();
      }, 1500);
    }
  },

  reconcile: async () => {
    if (!nativeProcessBridge.isNative()) return;
    try {
      const list = await nativeProcessBridge.list();
      set((state) => {
        const nextById = { ...state.byId };
        const seenIds = new Set<string>();
        for (const item of list) {
          seenIds.add(item.id);
          const prev = nextById[item.id];
          const normalized = normalizeNativeRecord(item, prev);
          if (isProcessActiveStatus(normalized.status)) {
            nextById[item.id] = normalized;
          } else {
            delete nextById[item.id];
          }
        }
        // Any previously native active record missing from native list is gone
        for (const [id, existing] of Object.entries(nextById)) {
          if (existing.pid > 0 && !seenIds.has(id) && !id.startsWith('sim_')) {
            delete nextById[id];
          }
        }
        return { byId: nextById };
      });
      syncPollingLoops();
    } catch {
      /* ignore reconcile errors on web */
    }
  },

  refreshMetricsOnce: async () => {
    const state = get();
    const active = Object.values(state.byId).filter((p) => isProcessActiveStatus(p.status));
    const identities = active
      .filter((p) => p.pid > 0)
      .map((p) => ({ id: p.id, pid: p.pid, pgid: p.pgid, startTime: p.startTime }));

    let childrenMB = 0;
    if (identities.length > 0 && nativeProcessBridge.isNative()) {
      const samples = await nativeProcessBridge
        .collect(identities)
        .catch((): NativeMetricSample[] => []);
      const sampleMap = new Map<string, NativeMetricSample>(samples.map((s) => [s.id, s]));

      set((prev) => {
        const nextById = { ...prev.byId };
        let changed = false;
        for (const [id, proc] of Object.entries(nextById)) {
          const sample = sampleMap.get(id);
          if (!sample) continue;
          if (sample.gone) {
            handleNativeExited({
              id,
              pid: proc.pid,
              status: 'exited',
              code: proc.exit?.code ?? 0,
              signal: null,
            });
            continue;
          }
          const ramMB = typeof sample.ramMB === 'number' ? sample.ramMB : proc.ramMB;
          childrenMB += ramMB;
          changed = true;
          nextById[id] = {
            ...proc,
            name: sample.name || proc.name,
            ramMB,
            ramKind: sample.ramKind || proc.ramKind,
            cpuPercent: typeof sample.cpuPercent === 'number' ? sample.cpuPercent : proc.cpuPercent,
            hasCpuSample: sample.hasCpuSample ?? proc.hasCpuSample,
            uptimeSeconds:
              typeof sample.uptimeSeconds === 'number'
                ? sample.uptimeSeconds
                : Math.max(0, Math.floor((Date.now() - proc.startedAt) / 1000)),
            ports:
              Array.isArray(sample.ports) && sample.ports.length > 0 ? sample.ports : proc.ports,
            portsSource:
              sample.portsSource && sample.portsSource !== 'none'
                ? sample.portsSource
                : proc.portsSource,
          };
        }
        return changed ? { byId: nextById } : prev;
      });
    } else {
      for (const p of active) childrenMB += p.ramMB || 0;
    }

    const summary = await nativeProcessBridge.getSystemSummary(childrenMB).catch(() =>
      getWebSystemSummaryFallback(childrenMB),
    );

    const warnPercent = Math.max(50, Math.min(99, Number(readSetting('mscode.processes.ramWarningPercent', 85)) || 85));
    const usedPercent =
      summary.deviceTotalRamMB > 0
        ? ((summary.deviceTotalRamMB - summary.availableDeviceRamMB) / summary.deviceTotalRamMB) * 100
        : 0;
    const isLow = Boolean(summary.lowMemory || usedPercent >= warnPercent);

    set((prev) => ({
      systemSummary: {
        ...summary,
        lowMemory: isLow,
        storage: prev.storageSummary ?? summary.storage,
      },
      notificationsDisabledWarning: summary.notificationsEnabled === false,
    }));

    evaluateAndEmitTier(lastTrimLevel);
    enforceWatchdogLimits();
  },

  refreshStorageSummary: async () => {
    set({ storageLoading: true });
    try {
      const storage = await nativeProcessBridge.getStorageSummary();
      set((prev) => ({
        storageSummary: storage,
        storageLoading: false,
        systemSummary: {
          ...prev.systemSummary,
          storage,
        },
      }));
    } catch {
      set({ storageLoading: false });
    }
  },

  cancelStorageSummary: async () => {
    await nativeProcessBridge.cancelStorageSummary();
    set({ storageLoading: false });
  },

  clearCacheFolders: async (folders) => {
    set({ cacheClearProgress: { folder: '', freedMB: 0, percent: 0 } });
    const res = await nativeProcessBridge.clearCache(folders);
    set({ cacheClearProgress: null });
    void get().refreshStorageSummary();
    return res;
  },

  cancelClearCache: async () => {
    await nativeProcessBridge.cancelClearCache();
    set({ cacheClearProgress: null });
  },

  scanOrphans: async () => {
    const orphans = await nativeProcessBridge.scanOrphans();
    const activePids = new Set(Object.values(get().byId).map((p) => p.pid));
    const filtered = orphans.filter((o) => o.pid > 1 && !activePids.has(o.pid));
    set({ orphans: filtered, orphanBannerDismissed: false });
    return filtered;
  },

  killAllOrphans: async () => {
    const orphans = get().orphans;
    if (orphans.length === 0) return 0;
    const pids = orphans.map((o) => o.pid);
    const killed = await nativeProcessBridge.killOrphans(pids);
    set({ orphans: [], orphanBannerDismissed: true });
    if (killed > 0) {
      toast.success(t('Stopped {0} leftover process(es).', killed));
    }
    return killed;
  },

  spawnProcess: async (req) => {
    // Duplicate dev server check
    if (req.category === 'DEV_SERVER') {
      const fullCmd = [req.command, ...(req.args ?? [])].join(' ').trim();
      const existing = Object.values(get().byId).find((p) => {
        if (!isProcessActiveStatus(p.status)) return false;
        const pCmd = [p.command, ...p.args].join(' ').trim();
        const samePort =
          req.ports?.some((port) => p.ports.includes(port)) ?? false;
        return samePort || (fullCmd && pCmd === fullCmd && p.cwd === (req.cwd ?? p.cwd));
      });
      if (existing) {
        const portStr = existing.ports[0] ? `:${existing.ports[0]}` : existing.name;
        toast.warning(t('{0} is already running on {1}', existing.name, portStr));
      }
    }

    // Extract secret values to redact from logs before sending env over bridge
    const secretVals: string[] = [];
    if (req.env) {
      for (const [k, v] of Object.entries(req.env)) {
        if (v && v.length >= 6 && /(?:_TOKEN|_KEY|_SECRET|_PASSWORD|_PASS|_AUTH)/i.test(k)) {
          secretVals.push(v);
        }
      }
    }
    const nonSecretEnv = filterNonSecretEnv(req.env);

    const payload = await nativeProcessBridge.spawn(req);
    const buf = getOrCreateLogBuffer(payload.id);
    if (secretVals.length > 0) buf.setSecretValues(secretVals);

    const record: ProcessInfo = {
      ...normalizeNativeRecord(payload),
      env: nonSecretEnv,
      ownerKey: req.ownerKey,
    };

    if (req.onOwnerRestart) {
      ownerRestartHandlers.set(record.id, req.onOwnerRestart);
    }
    if (req.onOwnerStop) {
      ownerStopHandlers.set(record.id, req.onOwnerStop);
    }

    set((s) => ({
      byId: { ...s.byId, [record.id]: record },
    }));

    maybeWarnNotificationsDisabled(record.category);
    syncPollingLoops();
    return record;
  },

  registerObservedProcess: (proc, hooks) => {
    const existing = get().byId[proc.id];
    const now = Date.now();
    const record: ProcessInfo = {
      id: proc.id,
      pid: proc.pid ?? existing?.pid ?? 0,
      pgid: proc.pgid ?? proc.pid ?? existing?.pgid ?? 0,
      startTime: proc.startTime ?? existing?.startTime ?? 0,
      name: proc.name,
      category: proc.category,
      status: proc.status ?? existing?.status ?? 'running',
      extensionId: proc.extensionId ?? existing?.extensionId,
      command: maskSecretsInText(
        sanitizeProcessCommand(proc.command ?? existing?.command ?? proc.name),
      ),
      args: proc.args ?? existing?.args ?? [],
      cwd: proc.cwd ?? existing?.cwd ?? '/',
      env: filterNonSecretEnv(proc.env ?? existing?.env),
      envKeys: proc.envKeys ?? existing?.envKeys ?? [],
      environment: proc.environment ?? existing?.environment ?? 'native',
      ramMB: proc.ramMB ?? existing?.ramMB ?? 0,
      ramKind: proc.ramKind ?? existing?.ramKind ?? 'rss',
      cpuPercent: proc.cpuPercent ?? existing?.cpuPercent ?? 0,
      hasCpuSample: proc.hasCpuSample ?? existing?.hasCpuSample ?? false,
      uptimeSeconds: proc.uptimeSeconds ?? existing?.uptimeSeconds ?? 0,
      startedAt: proc.startedAt ?? existing?.startedAt ?? now,
      ports: proc.ports ?? existing?.ports ?? [],
      portsSource: proc.portsSource ?? existing?.portsSource ?? (proc.ports?.length ? 'declared' : 'none'),
      restartable: proc.restartable ?? existing?.restartable ?? 'no',
      maxRamLimitMB: proc.maxRamLimitMB ?? existing?.maxRamLimitMB,
      limitAction: proc.limitAction ?? existing?.limitAction ?? 'warn',
      logId: proc.id,
      ownerKey: proc.ownerKey ?? existing?.ownerKey,
      restartHistory: proc.restartHistory ?? existing?.restartHistory,
    };
    getOrCreateLogBuffer(record.id);
    if (hooks?.onOwnerRestart) ownerRestartHandlers.set(record.id, hooks.onOwnerRestart);
    if (hooks?.onOwnerStop) ownerStopHandlers.set(record.id, hooks.onOwnerStop);

    set((s) => ({
      byId: { ...s.byId, [record.id]: record },
    }));
    for (const cb of globalStartListeners) {
      try { cb(record); } catch { /* ignore */ }
    }
    maybeWarnNotificationsDisabled(record.category);
    syncPollingLoops();
    return record;
  },

  markObservedExited: (id, code, signal = null) => {
    handleNativeExited({
      id,
      code,
      signal,
    });
  },

  appendObservedLog: (id, chunk) => {
    ingestProcessLogChunk(id, chunk);
  },

  stopProcess: async (id) => {
    const proc = get().byId[id];
    if (!proc || !isProcessActiveStatus(proc.status)) return;

    userStopIntent.set(id, 'stop');
    set((s) => ({
      byId: {
        ...s.byId,
        [id]: { ...proc, status: 'stopping', stoppedByUser: true },
      },
    }));

    const ownerStop = ownerStopHandlers.get(id);
    if (proc.category === 'LSP' && ownerStop) {
      await Promise.resolve(ownerStop()).catch(() => {});
    }

    if (proc.pid > 0 && nativeProcessBridge.isNative()) {
      try {
        await nativeProcessBridge.signal(id, 'SIGTERM');
      } catch (err: any) {
        const msg = String(err?.message || err);
        toast.error(t('Stop rejected: {0}', msg));
        return;
      }
    } else if (ownerStop) {
      await Promise.resolve(ownerStop()).catch(() => {});
      handleNativeExited({ id, code: 0, signal: 'SIGTERM', status: 'killed' });
      return;
    }

    const prevTimer = stopTimeoutTimers.get(id);
    if (prevTimer) clearTimeout(prevTimer);
    stopTimeoutTimers.set(
      id,
      setTimeout(() => {
        stopTimeoutTimers.delete(id);
        const cur = get().byId[id];
        if (cur && cur.status === 'stopping') {
          void nativeProcessBridge.markUnresponsive(id);
          set((s) => ({
            byId: {
              ...s.byId,
              [id]: { ...cur, status: 'unresponsive' },
            },
          }));
        }
      }, STOP_TIMEOUT_MS),
    );
  },

  killProcess: async (id) => {
    const proc = get().byId[id];
    if (!proc) return false;

    userStopIntent.set(id, 'kill');
    const prevTimer = stopTimeoutTimers.get(id);
    if (prevTimer) {
      clearTimeout(prevTimer);
      stopTimeoutTimers.delete(id);
    }

    const ownerStop = ownerStopHandlers.get(id);
    if (proc.category === 'LSP' && ownerStop) {
      await Promise.resolve(ownerStop()).catch(() => {});
    }

    if (proc.pid > 0 && nativeProcessBridge.isNative()) {
      try {
        await nativeProcessBridge.signal(id, 'SIGKILL');
        return true;
      } catch (err: any) {
        const msg = String(err?.message || err);
        toast.error(t('Kill guard rejected signal: {0}', msg));
        return false;
      }
    }

    if (ownerStop) {
      await Promise.resolve(ownerStop()).catch(() => {});
    }
    handleNativeExited({ id, code: 137, signal: 'SIGKILL', status: 'killed' });
    return true;
  },

  restartProcess: async (id) => {
    const state = get();
    const proc =
      state.byId[id] || state.history.find((h) => h.id === id);
    if (!proc || proc.restartable === 'no') return false;

    const historyEntry = { at: Date.now(), reason: 'manual' };
    const nextRestartHistory = [...(proc.restartHistory ?? []), historyEntry].slice(-10);

    // Owner-driven restart (LSP / DAP / Extension with restart === 'owner')
    if (proc.restartable === 'owner') {
      const subs = perProcessRestartSubscribers.get(id);
      if (subs && subs.size > 0) {
        for (const cb of subs) {
          try { cb(); } catch { /* ignore */ }
        }
        return true;
      }
      const ownerHandler = ownerRestartHandlers.get(id);
      if (ownerHandler) {
        await Promise.resolve(ownerHandler());
        return true;
      }
      return false;
    }

    // Generic restart: stop -> await exit & port free (max 5s) -> respawn with saved safe config
    if (isProcessActiveStatus(proc.status)) {
      const exitedPromise = waitForProcessExit(id, RESTART_WAIT_TIMEOUT_MS);
      await get().stopProcess(id);
      const exited = await exitedPromise;
      if (!exited) {
        toast.error(
          t('Process "{0}" did not exit within 5s. Force kill before restarting.', proc.name),
        );
        return false;
      }
    }

    const respawned = await get().spawnProcess({
      id: proc.id,
      name: proc.name,
      category: proc.category,
      environment: proc.environment,
      command: proc.command,
      args: proc.args,
      cwd: proc.cwd,
      env: proc.env,
      ports: proc.ports,
      extensionId: proc.extensionId,
      restartable: proc.restartable,
      maxRamLimitMB: proc.maxRamLimitMB,
      limitAction: proc.limitAction,
      ownerKey: proc.ownerKey,
    });

    set((s) => ({
      byId: {
        ...s.byId,
        [respawned.id]: {
          ...respawned,
          restartHistory: nextRestartHistory,
        },
      },
    }));
    return true;
  },

  killAll: async (mode) => {
    const active = Object.values(get().byId).filter((p) => isProcessActiveStatus(p.status));
    const targets = filterProcessesForKillAllMode(active, mode);
    if (targets.length === 0) return 0;

    let count = 0;
    for (const proc of targets) {
      const ok = await get().killProcess(proc.id);
      if (ok) count++;
    }
    if (mode === 'user-tasks' && count > 0) {
      toast.info(t('Stopped {0} background task(s).', count));
    }
    return count;
  },

  declarePort: (id, port) => {
    if (!isValidPort(port)) return;
    set((s) => {
      const proc = s.byId[id];
      if (!proc) return s;
      if (proc.ports.includes(port)) return s;
      return {
        byId: {
          ...s.byId,
          [id]: {
            ...proc,
            ports: [...proc.ports, port],
            portsSource: proc.portsSource === 'none' ? 'declared' : proc.portsSource,
          },
        },
      };
    });
    void nativeProcessBridge.declarePort(id, port);
  },

  writeStdin: async (id, data) => {
    await nativeProcessBridge.writeStdin(id, data);
  },

  clearLogs: (id) => {
    logBuffers.get(id)?.clear();
  },

  registerWorker: (info) => {
    const entry: WorkerProcessInfo = {
      ...info,
      status: 'running',
    };
    set((s) => ({
      workers: { ...s.workers, [entry.id]: entry },
    }));
  },

  unregisterWorker: (id) => {
    set((s) => {
      if (!s.workers[id]) return s;
      const next = { ...s.workers };
      delete next[id];
      return { workers: next };
    });
  },

  terminateWorker: (id) => {
    const w = get().workers[id];
    if (!w) return;
    try {
      w.terminate();
    } catch {
      /* ignore */
    }
    set((s) => {
      const next = { ...s.workers };
      delete next[id];
      return { workers: next };
    });
  },

  sampleWorkerMemory: async () => {
    try {
      const perf = performance as any;
      if (typeof perf?.measureUserAgentSpecificMemory !== 'function') return;
      const res = await perf.measureUserAgentSpecificMemory();
      const totalBytes = Number(res?.bytes ?? 0);
      if (!Number.isFinite(totalBytes) || totalBytes <= 0) return;
      const workers = get().workers;
      const activeWorkers = Object.values(workers).filter((w) => w.status === 'running');
      if (activeWorkers.length === 0) return;
      const perWorkerMB = Math.round((totalBytes / (1024 * 1024) / activeWorkers.length) * 10) / 10;
      set((s) => {
        const next = { ...s.workers };
        for (const w of activeWorkers) {
          next[w.id] = { ...w, ramMB: perWorkerMB };
        }
        return { workers: next };
      });
    } catch {
      /* crossOriginIsolated unavailable or unsupported */
    }
  },
}));

// ── Pure helpers exported for testing & Extension API ──────────────────────────

export function filterProcessesForKillAllMode(
  processes: ProcessInfo[],
  mode: KillAllMode,
): ProcessInfo[] {
  return processes.filter((p) => {
    if (USER_TASK_CATEGORIES.has(p.category)) return true;
    if (mode === 'with-terminals' && p.category === 'TERMINAL') return true;
    if (mode === 'everything' && (p.category === 'TERMINAL' || p.category === 'LSP')) {
      return true;
    }
    return false;
  });
}

export function getProcessLogText(id: string): string {
  return logBuffers.get(id)?.getText() ?? '';
}

export function getProcessLogTailLines(id: string, maxLines = 20): string[] {
  return logBuffers.get(id)?.getTailLines(maxLines) ?? [];
}

export function subscribeProcessLog(
  id: string,
  cb: (chunk: string, offset: number) => void,
): () => void {
  let set = logSubscribers.get(id);
  if (!set) {
    set = new Set();
    logSubscribers.set(id, set);
  }
  set.add(cb);
  return () => {
    set!.delete(cb);
  };
}

export function subscribeProcessExit(
  id: string,
  cb: (ev: ProcessExitEventPayload) => void,
): () => void {
  let set = perProcessExitSubscribers.get(id);
  if (!set) {
    set = new Set();
    perProcessExitSubscribers.set(id, set);
  }
  set.add(cb);
  return () => {
    set!.delete(cb);
  };
}

export function subscribeProcessRestartRequested(
  id: string,
  cb: () => void,
): () => void {
  let set = perProcessRestartSubscribers.get(id);
  if (!set) {
    set = new Set();
    perProcessRestartSubscribers.set(id, set);
  }
  set.add(cb);
  return () => {
    set!.delete(cb);
  };
}

export function subscribeGlobalProcessEvents(handlers: {
  onStart?: (proc: ProcessInfo) => void;
  onExit?: (proc: ProcessInfo) => void;
}): () => void {
  if (handlers.onStart) globalStartListeners.add(handlers.onStart);
  if (handlers.onExit) globalExitListeners.add(handlers.onExit);
  return () => {
    if (handlers.onStart) globalStartListeners.delete(handlers.onStart);
    if (handlers.onExit) globalExitListeners.delete(handlers.onExit);
  };
}

export function subscribeResourcePressure(
  cb: (ev: ResourcePressureEvent) => void,
): () => void {
  resourcePressureListeners.add(cb);
  return () => {
    resourcePressureListeners.delete(cb);
  };
}

export function getCurrentSystemResourceSnapshot(): SystemResourceSnapshot {
  const s = useProcessRegistryStore.getState();
  return {
    totalAppRamMB: s.systemSummary.totalAppRamMB,
    availableDeviceRamMB: s.systemSummary.availableDeviceRamMB,
    deviceTotalRamMB: s.systemSummary.deviceTotalRamMB,
    cpuLoadPercent: s.systemSummary.cpuLoadPercent ?? 0,
    isLowMemoryWarning: s.systemSummary.lowMemory || s.currentTier === 'LOW',
    recommendedTier: s.currentTier,
    timestamp: Date.now(),
  };
}

export function getOwnedActiveProcessCount(extensionId: string): number {
  const byId = useProcessRegistryStore.getState().byId;
  let count = 0;
  for (const proc of Object.values(byId)) {
    if (proc.extensionId === extensionId && isProcessActiveStatus(proc.status)) {
      count++;
    }
  }
  return count;
}

export async function killExtensionOwnedProcess(
  id: string,
  extensionId: string,
  force = false,
): Promise<boolean> {
  const proc = useProcessRegistryStore.getState().byId[id];
  if (!proc) return false;
  if (proc.extensionId !== extensionId) {
    const err = new Error(
      `PermissionError: Extension "${extensionId}" cannot terminate process "${proc.name}" owned by "${proc.extensionId || 'core'}".`,
    );
    err.name = 'PermissionError';
    throw err;
  }
  if (force) {
    return useProcessRegistryStore.getState().killProcess(id);
  }
  await useProcessRegistryStore.getState().stopProcess(id);
  return true;
}

const ownerPrefixHooks = new Map<
  string,
  { onOwnerRestart?: () => Promise<void> | void; onOwnerStop?: () => Promise<void> | void; ownerKey?: string }
>();

export function registerOwnerHooksByPrefix(
  prefix: string,
  hooks: { onOwnerRestart?: () => Promise<void> | void; onOwnerStop?: () => Promise<void> | void; ownerKey?: string },
): void {
  ownerPrefixHooks.set(prefix, hooks);
  const byId = useProcessRegistryStore.getState().byId;
  for (const proc of Object.values(byId)) {
    if (proc.id.startsWith(prefix)) {
      if (hooks.onOwnerRestart) ownerRestartHandlers.set(proc.id, hooks.onOwnerRestart);
      if (hooks.onOwnerStop) ownerStopHandlers.set(proc.id, hooks.onOwnerStop);
      if (hooks.ownerKey && proc.ownerKey !== hooks.ownerKey) {
        useProcessRegistryStore.setState((s) => ({
          byId: s.byId[proc.id]
            ? { ...s.byId, [proc.id]: { ...s.byId[proc.id]!, ownerKey: hooks.ownerKey } }
            : s.byId,
        }));
      }
    }
  }
}

export function unregisterOwnerHooksByPrefix(prefix: string): void {
  ownerPrefixHooks.delete(prefix);
}

export function noteLspActivity(): void {
  lastLspActivityAt = Date.now();
}

// ── Internal event & timer orchestration ──────────────────────────────────────

function applyMatchingPrefixHooks(record: ProcessInfo): ProcessInfo {
  for (const [prefix, hooks] of ownerPrefixHooks.entries()) {
    if (record.id.startsWith(prefix)) {
      if (hooks.onOwnerRestart) ownerRestartHandlers.set(record.id, hooks.onOwnerRestart);
      if (hooks.onOwnerStop) ownerStopHandlers.set(record.id, hooks.onOwnerStop);
      if (hooks.ownerKey) return { ...record, ownerKey: hooks.ownerKey };
    }
  }
  return record;
}

function handleNativeStarted(payload: NativeProcessRecordPayload): void {
  const store = useProcessRegistryStore;
  const prev = store.getState().byId[payload.id];
  const record = applyMatchingPrefixHooks(normalizeNativeRecord(payload, prev));
  getOrCreateLogBuffer(record.id);

  store.setState((s) => ({
    byId: { ...s.byId, [record.id]: record },
  }));

  for (const cb of globalStartListeners) {
    try { cb(record); } catch { /* ignore */ }
  }
  maybeWarnNotificationsDisabled(record.category);
  syncPollingLoops();
}

function handleNativeExited(payload: {
  id: string;
  pid?: number;
  status?: ProcessStatus;
  code: number | null;
  signal: string | null;
  hint?: string;
}): void {
  const { id, code, signal, hint } = payload;
  const timer = stopTimeoutTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    stopTimeoutTimers.delete(id);
  }

  const state = useProcessRegistryStore.getState();
  const proc = state.byId[id];
  if (!proc) return;

  const intent = userStopIntent.get(id);
  userStopIntent.delete(id);

  const isBenignShellSigkill =
    proc.category === 'TERMINAL' &&
    signal === 'SIGKILL' &&
    (code === 0 || code === null);

  let finalStatus: ProcessStatus = payload.status || 'exited';
  if (!payload.status) {
    if (intent === 'kill' || intent === 'stop' || isBenignShellSigkill) {
      finalStatus = 'killed';
    } else if (code !== 0 && code !== null) {
      finalStatus = 'crashed';
    } else if (signal) {
      finalStatus = 'crashed';
    } else {
      finalStatus = 'exited';
    }
  }

  const exitRecord: ProcessInfo = {
    ...proc,
    status: finalStatus,
    stoppedByUser: Boolean(proc.stoppedByUser || intent === 'stop' || intent === 'kill'),
    exit: {
      code,
      signal,
      at: Date.now(),
      ...(hint ? { hint } : {}),
    },
  };

  useProcessRegistryStore.setState((s) => {
    const nextById = { ...s.byId };
    delete nextById[id];
    const nextHistory = [exitRecord, ...s.history.filter((h) => h.id !== id)].slice(
      0,
      MAX_HISTORY_ITEMS,
    );
    return {
      byId: nextById,
      history: nextHistory,
    };
  });

  const reason: ProcessExitEventPayload['reason'] =
    intent === 'stop'
      ? 'user-stop'
      : intent === 'kill'
        ? 'user-kill'
        : intent === 'limit'
          ? 'limit'
          : finalStatus === 'crashed'
            ? 'system'
            : 'exit';

  const subs = perProcessExitSubscribers.get(id);
  if (subs) {
    for (const cb of subs) {
      try { cb({ code, signal, reason }); } catch { /* ignore */ }
    }
  }

  for (const cb of globalExitListeners) {
    try { cb(exitRecord); } catch { /* ignore */ }
  }

  // Crash toast with last 20 log lines summary & optional Restart action
  if (finalStatus === 'crashed' && !exitRecord.stoppedByUser && !isBenignShellSigkill) {
    const tail = stripAnsi(getProcessLogTailLines(id, 20).join('\n')).trim();
    const codeLabel = signal ? `${signal} (${code ?? '?'})` : `exit ${code ?? '?'}`;
    const phantomMsg =
      hint === 'android-phantom-killer'
        ? ' — terminated by Android phantom process killer'
        : '';
    const sanitizedCmd = stripAnsi(
      maskSecretsInText(sanitizeProcessCommand(exitRecord.command || exitRecord.name)),
    );
    const singleLineCmd = sanitizedCmd.replace(/\s+/g, ' ').trim();
    const shortCmd =
      singleLineCmd.length > 140 ? `${singleLineCmd.slice(0, 137)}...` : singleLineCmd;
    const fullDetails = [
      singleLineCmd.length > 140 ? sanitizedCmd : '',
      tail,
    ]
      .filter(Boolean)
      .join('\n\n');
    useNotificationStore.getState().addNotification({
      id: `proc-crash-${id}-${Date.now()}`,
      type: 'error',
      source: 'Process Manager',
      title: t('{0} crashed ({1})', exitRecord.name, codeLabel),
      message: `${shortCmd}${phantomMsg}`,
      fullMessage: fullDetails || undefined,
      actions:
        exitRecord.restartable !== 'no'
          ? [
              {
                label: t('Restart'),
                variant: 'type1',
                onClick: () => {
                  void useProcessRegistryStore.getState().restartProcess(id);
                },
              },
            ]
          : undefined,
    });
  }

  ownerRestartHandlers.delete(id);
  ownerStopHandlers.delete(id);
  syncPollingLoops();
}

function ingestProcessLogChunk(id: string, chunk: string): void {
  const buf = getOrCreateLogBuffer(id);
  const { offset, maskedChunk } = buf.append(chunk);
  if (!maskedChunk) return;

  const subs = logSubscribers.get(id);
  if (subs) {
    for (const cb of subs) {
      try { cb(maskedChunk, offset); } catch { /* ignore */ }
    }
  }

  // Client-side stdout port detection complement
  const ports = extractPortsFromText(maskedChunk);
  if (ports.length > 0) {
    useProcessRegistryStore.setState((s) => {
      const proc = s.byId[id];
      if (!proc) return s;
      const merged = Array.from(new Set([...proc.ports, ...ports]));
      if (merged.length === proc.ports.length) return s;
      return {
        byId: {
          ...s.byId,
          [id]: {
            ...proc,
            ports: merged,
            portsSource: proc.portsSource === 'none' ? 'stdout' : proc.portsSource,
          },
        },
      };
    });
  }
}

function waitForProcessExit(id: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const cur = useProcessRegistryStore.getState().byId[id];
    if (!cur || !isProcessActiveStatus(cur.status)) {
      resolve(true);
      return;
    }
    let settled = false;
    const unsub = subscribeProcessExit(id, () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsub();
      resolve(true);
    });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      unsub();
      resolve(false);
    }, timeoutMs);
  });
}

function syncPollingLoops(): void {
  const state = useProcessRegistryStore.getState();
  const shouldPollPanel = state.panelOpen && !isAppBackgrounded;

  if (shouldPollPanel && !panelPollTimer) {
    panelPollTimer = setInterval(() => {
      void useProcessRegistryStore.getState().refreshMetricsOnce();
    }, PANEL_POLL_MS);
  } else if (!shouldPollPanel && panelPollTimer) {
    clearInterval(panelPollTimer);
    panelPollTimer = null;
  }

  const hasWatchdogTargets =
    !isAppBackgrounded &&
    Object.values(state.byId).some(
      (p) => isProcessActiveStatus(p.status) && (p.maxRamLimitMB ?? 0) > 0,
    );

  if (hasWatchdogTargets && !watchdogPollTimer) {
    watchdogPollTimer = setInterval(() => {
      // Skip duplicate poll when panel is already polling at 2s
      if (useProcessRegistryStore.getState().panelOpen) return;
      void useProcessRegistryStore.getState().refreshMetricsOnce();
    }, WATCHDOG_POLL_MS);
  } else if (!hasWatchdogTargets && watchdogPollTimer) {
    clearInterval(watchdogPollTimer);
    watchdogPollTimer = null;
  }
}

function enforceWatchdogLimits(): void {
  const byId = useProcessRegistryStore.getState().byId;
  const now = Date.now();
  for (const proc of Object.values(byId)) {
    const limit = proc.maxRamLimitMB ?? 0;
    if (!isProcessActiveStatus(proc.status) || limit <= 0 || proc.ramMB <= limit) {
      continue;
    }
    if (proc.limitAction === 'stop') {
      userStopIntent.set(proc.id, 'limit');
      toast.warning(
        t('"{0}" exceeded {1} MB RAM limit and is being stopped.', proc.name, limit),
      );
      void useProcessRegistryStore.getState().stopProcess(proc.id);
    } else {
      const lastWarn = lastWatchdogWarnAt.get(proc.id) ?? 0;
      if (now - lastWarn > 30_000) {
        lastWatchdogWarnAt.set(proc.id, now);
        toast.warning(
          t('"{0}" is using {1} MB (limit: {2} MB).', proc.name, proc.ramMB, limit),
        );
      }
    }
  }
}

function evaluateAndEmitTier(trimLevel: number): void {
  const state = useProcessRegistryStore.getState();
  const nextTierState: TierHysteresisState = { ...state.tierState };
  const result = updateTierWithHysteresis(nextTierState, {
    availableDeviceRamMB: state.systemSummary.availableDeviceRamMB,
    deviceTotalRamMB: state.systemSummary.deviceTotalRamMB,
    lowMemoryThresholdMB: state.systemSummary.lowMemoryThresholdMB,
    lowMemory: state.systemSummary.lowMemory,
    cpuLoadPercent: state.systemSummary.cpuLoadPercent,
    trimLevel,
  });

  if (
    result.tier !== state.currentTier ||
    nextTierState.pendingUpwardTier !== state.tierState.pendingUpwardTier
  ) {
    useProcessRegistryStore.setState({
      tierState: nextTierState,
      currentTier: result.tier,
    });
  }

  if (result.changed && result.event) {
    for (const cb of resourcePressureListeners) {
      try { cb(result.event); } catch { /* ignore */ }
    }
  }
}

function pruneExpiredHistory(): void {
  const cutoff = Date.now() - HISTORY_TTL_MS;
  useProcessRegistryStore.setState((s) => {
    const filtered = s.history.filter((h) => (h.exit?.at ?? h.startedAt) >= cutoff);
    if (filtered.length === s.history.length) return s;
    return { history: filtered };
  });
}

function checkIdleLspTimeout(): void {
  const mins = Number(readSetting<number>('mscode.processes.idleLspTimeoutMinutes', 0)) || 0;
  if (mins <= 0) return;
  const idleMs = Date.now() - lastLspActivityAt;
  if (idleMs < mins * 60 * 1000) return;

  const activeLsps = Object.values(useProcessRegistryStore.getState().byId).filter(
    (p) => p.category === 'LSP' && isProcessActiveStatus(p.status),
  );
  if (activeLsps.length === 0) return;
  for (const lsp of activeLsps) {
    void useProcessRegistryStore.getState().stopProcess(lsp.id);
  }
  toast.info(t('Stopped idle Language Server(s) to save memory.'));
}

function maybeWarnNotificationsDisabled(category: ProcessCategory): void {
  if (!nativeProcessBridge.isNative()) return;
  if (category !== 'DEV_SERVER' && category !== 'DAP' && category !== 'BUILD_TASK') {
    return;
  }
  if (!useProcessRegistryStore.getState().notificationsDisabledWarning) return;
  if (notifiedDisabledBannerIds.has('notif-perm-warn')) return;
  notifiedDisabledBannerIds.add('notif-perm-warn');
  toast.warning(
    t('Notifications are disabled — Android may kill background tasks when switching apps.'),
  );
}
