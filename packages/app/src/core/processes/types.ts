// src/core/processes/types.ts
// Core Process & Resource Manager data model aligned with PROCESS_MANAGER_SPEC.

export type ProcessCategory =
  | 'LSP'
  | 'DEV_SERVER'
  | 'DAP'
  | 'TERMINAL'
  | 'BUILD_TASK'
  | 'TOOL'
  | 'OTHER';

export type ProcessStatus =
  | 'starting'
  | 'running'
  | 'stopping'
  | 'unresponsive'
  | 'exited'
  | 'crashed'
  | 'killed';

export type PortsSource = 'proc-net' | 'stdout' | 'declared' | 'probe' | 'none';
export type RestartableMode = 'generic' | 'owner' | 'no';
export type ProcessEnvironment = 'native' | 'alpine';
export type PerformanceTier = 'LOW' | 'BALANCED' | 'HIGH';
export type KillAllMode = 'user-tasks' | 'with-terminals' | 'everything';

export interface ProcessIdentity {
  pid: number;
  startTime: number; // /proc/<pid>/stat field 22 (ticks) — PID reuse guard
  pgid: number; // must === pid (setsid leader)
}

export interface ProcessExitInfo {
  code: number | null;
  signal: string | null;
  at: number;
  hint?: string;
}

export interface ProcessRestartRecord {
  at: number;
  reason: string;
}

export interface ProcessInfo extends ProcessIdentity {
  id: string; // stable registry id (survives restart)
  name: string; // resolved display name (guest binary for proot)
  category: ProcessCategory;
  status: ProcessStatus;
  extensionId?: string; // host-set
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>; // non-secret subset for restart
  envKeys?: string[];
  environment: ProcessEnvironment;
  ramMB: number; // PSS if available else RSS
  ramKind: 'pss' | 'rss';
  cpuPercent: number; // delta based
  hasCpuSample?: boolean;
  uptimeSeconds: number;
  startedAt: number;
  ports: number[];
  portsSource: PortsSource;
  restartable: RestartableMode;
  exit?: ProcessExitInfo;
  maxRamLimitMB?: number;
  limitAction?: 'warn' | 'stop';
  logId: string;
  stoppedByUser?: boolean;
  restartHistory?: ProcessRestartRecord[];
  /** Internal metadata key for owner correlation (e.g. langId or debugSessionId). */
  ownerKey?: string;
}

export interface StorageSummary {
  prefixMB: number;
  alpineMB: number;
  cacheMB: number;
  computedAt: number;
  folders?: Array<{ name: string; path: string; sizeMB: number }>;
}

export interface SystemSummary {
  appPssMB: number;
  childrenMB: number;
  totalAppRamMB: number;
  availableDeviceRamMB: number;
  deviceTotalRamMB: number;
  lowMemoryThresholdMB?: number;
  lowMemory: boolean;
  notificationsEnabled?: boolean;
  cpuLoadPercent?: number;
  storage: StorageSummary;
}

export interface WorkerProcessInfo {
  id: string;
  name: string;
  languageId?: string;
  extensionId?: string;
  startedAt: number;
  ramMB: number | null; // null displays as "—"
  status: 'running' | 'terminated';
  terminate: () => void;
}

export interface OrphanProcessInfo {
  pid: number;
  ppid: number;
  startTime: number;
  name: string;
  command: string;
  cwd: string;
  ramMB: number;
}

export interface SystemResourceSnapshot {
  totalAppRamMB: number;
  availableDeviceRamMB: number;
  deviceTotalRamMB: number;
  cpuLoadPercent: number;
  isLowMemoryWarning: boolean;
  recommendedTier: PerformanceTier;
  timestamp: number;
}

export interface ResourcePressureEvent {
  tier: PerformanceTier;
  previousTier: PerformanceTier;
  reason: 'trim-memory' | 'low-available-ram' | 'recovered' | 'cpu-high';
  trimLevel?: number;
}

export interface ProcessSpawnOptions {
  name: string;
  category: Exclude<ProcessCategory, 'TERMINAL'>;
  environment: 'native' | 'alpine';
  cwd?: string;
  env?: Record<string, string>;
  ports?: number[];
  maxRamLimitMB?: number;
  limitAction?: 'warn' | 'stop';
  restart?: 'owner' | 'generic';
}

export interface Disposable {
  dispose(): void;
}

export type Event<T> = (listener: (e: T) => any) => Disposable;

export interface ProcessExitEventPayload {
  code: number | null;
  signal: string | null;
  reason: 'exit' | 'user-stop' | 'user-kill' | 'system' | 'limit';
}

export interface ManagedProcess {
  readonly id: string;
  readonly pid: number;
  readonly stdout: ReadableStream<Uint8Array>;
  readonly stderr: ReadableStream<Uint8Array>;
  stdin: { write(data: string | Uint8Array): Promise<void>; end(): void };
  onExit: Event<ProcessExitEventPayload>;
  onRestartRequested: Event<void>;
  declarePort(port: number): void;
  kill(force?: boolean): Promise<boolean>;
}

export const ACTIVE_PROCESS_STATUSES = new Set<ProcessStatus>([
  'starting',
  'running',
  'stopping',
  'unresponsive',
]);

export const HISTORY_PROCESS_STATUSES = new Set<ProcessStatus>([
  'exited',
  'crashed',
  'killed',
]);

export function isProcessActiveStatus(status: ProcessStatus): boolean {
  return ACTIVE_PROCESS_STATUSES.has(status);
}
