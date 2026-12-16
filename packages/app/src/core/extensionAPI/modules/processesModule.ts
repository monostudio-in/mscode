// src/core/extensionAPI/modules/processesModule.ts
// Extension API: mscode.processes — permission-gated process spawning & ownership-guarded lifecycle control.

import {
  assertExtensionPermission,
  hasExtensionPermission,
} from '@/store/extensionModalStore';
import { requestCommandPermission } from '@/core/security/terminalCommandPermissionStore';
import {
  getOwnedActiveProcessCount,
  killExtensionOwnedProcess,
  subscribeGlobalProcessEvents,
  subscribeProcessExit,
  subscribeProcessLog,
  subscribeProcessRestartRequested,
  useProcessRegistryStore,
} from '@/core/processes/processRegistryStore';
import type {
  Disposable,
  ManagedProcess,
  ProcessCategory,
  ProcessExitEventPayload,
  ProcessInfo,
  ProcessSpawnOptions,
  ProcessStatus,
} from '@/core/processes/types';

const MAX_CONCURRENT_PER_EXTENSION = 8;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface ProcessListFilter {
  category?: ProcessCategory;
  status?: ProcessStatus;
  ownOnly?: boolean;
}

/**
 * Strip command, args, cwd, env, envKeys when returning metadata for processes
 * owned by other extensions or core runtime (`ownOnly: false`).
 */
export function sanitizeProcessInfoForCrossExtension(
  proc: ProcessInfo,
  viewerExtId: string,
): ProcessInfo {
  if (proc.extensionId === viewerExtId) {
    return {
      ...proc,
      env: {},
    };
  }
  return {
    ...proc,
    command: proc.name,
    args: [],
    cwd: '',
    env: {},
    envKeys: [],
    ownerKey: undefined,
  };
}

export function createProcessesModule(extId: string) {
  return {
    /**
     * List active processes visible to this extension.
     * Defaults to `{ ownOnly: true }`. Passing `ownOnly: false` requires `processes.listAll`
     * permission and redacts command strings, arguments, working directories, and environment variables.
     */
    list(filter: ProcessListFilter = {}): ProcessInfo[] {
      const ownOnly = filter.ownOnly !== false;
      if (!ownOnly) {
        assertExtensionPermission(extId, 'processes.listAll');
      }

      const all = Object.values(useProcessRegistryStore.getState().byId);
      const filtered = all.filter((proc) => {
        if (ownOnly && proc.extensionId !== extId) return false;
        if (filter.category && proc.category !== filter.category) return false;
        if (filter.status && proc.status !== filter.status) return false;
        return true;
      });

      return filtered.map((proc) => sanitizeProcessInfoForCrossExtension(proc, extId));
    },

    /**
     * Spawn a supervised background process owned by this extension.
     * Requires `processes.spawn` permission, respects the 8 concurrent process cap,
     * and goes through Command Security Approval before spawning.
     */
    async spawnManaged(
      command: string,
      args: string[] = [],
      options: ProcessSpawnOptions,
    ): Promise<ManagedProcess> {
      assertExtensionPermission(extId, 'processes.spawn');

      if (!command || typeof command !== 'string' || !command.trim()) {
        throw new Error('Invalid command passed to processes.spawnManaged.');
      }

      const activeCount = getOwnedActiveProcessCount(extId);
      if (activeCount >= MAX_CONCURRENT_PER_EXTENSION) {
        throw new Error(
          `Process limit exceeded: extension "${extId}" already has ${MAX_CONCURRENT_PER_EXTENSION} active processes.`,
        );
      }

      const envMode = options?.environment === 'alpine' ? 'alpine' : 'native';
      const previewCmd = [command, ...args].join(' ').trim();
      const allowed = await requestCommandPermission(previewCmd, {
        source: 'extension',
        sourceLabel: extId,
        execType: envMode === 'alpine' ? 'proot' : 'native',
      });
      if (!allowed) {
        const err = new Error(`EACCES: User denied spawning command "${previewCmd}".`);
        err.name = 'PermissionError';
        throw err;
      }

      const restartMode = options.restart ?? 'generic';
      const record = await useProcessRegistryStore.getState().spawnProcess({
        name: options.name || command.split('/').pop() || 'process',
        category: options.category,
        environment: envMode,
        command,
        args,
        cwd: options.cwd,
        env: options.env,
        ports: options.ports,
        extensionId: extId,
        restartable: restartMode,
        maxRamLimitMB: options.maxRamLimitMB,
        limitAction: options.limitAction,
      });

      let stdoutClosed = false;
      let stderrClosed = false;
      let unsubLog: (() => void) | null = null;
      let unsubStreamExit: (() => void) | null = null;

      const stdout = new ReadableStream<Uint8Array>({
        start(controller) {
          unsubLog = subscribeProcessLog(record.id, (chunk) => {
            if (stdoutClosed) return;
            try {
              controller.enqueue(textEncoder.encode(chunk));
            } catch {
              /* stream closed */
            }
          });
          unsubStreamExit = subscribeProcessExit(record.id, () => {
            if (!stdoutClosed) {
              stdoutClosed = true;
              try { controller.close(); } catch { /* ignore */ }
            }
            unsubLog?.();
            unsubStreamExit?.();
          });
        },
        cancel() {
          stdoutClosed = true;
          unsubLog?.();
          unsubStreamExit?.();
        },
      });

      const stderr = new ReadableStream<Uint8Array>({
        start(controller) {
          const unsub = subscribeProcessExit(record.id, () => {
            if (!stderrClosed) {
              stderrClosed = true;
              try { controller.close(); } catch { /* ignore */ }
            }
            unsub();
          });
        },
        cancel() {
          stderrClosed = true;
        },
      });

      return {
        id: record.id,
        pid: record.pid,
        stdout,
        stderr,
        stdin: {
          async write(data: string | Uint8Array): Promise<void> {
            const payload =
              typeof data === 'string' ? data : textDecoder.decode(data);
            await useProcessRegistryStore.getState().writeStdin(record.id, payload);
          },
          end(): void {
            void useProcessRegistryStore.getState().writeStdin(record.id, '\x04');
          },
        },
        onExit(listener: (ev: ProcessExitEventPayload) => any): Disposable {
          const unsub = subscribeProcessExit(record.id, listener);
          return { dispose: unsub };
        },
        onRestartRequested(listener: () => any): Disposable {
          if (restartMode !== 'owner') {
            return { dispose: () => {} };
          }
          const unsub = subscribeProcessRestartRequested(record.id, listener);
          return { dispose: unsub };
        },
        declarePort(port: number): void {
          useProcessRegistryStore.getState().declarePort(record.id, port);
        },
        kill(force = false): Promise<boolean> {
          return killExtensionOwnedProcess(record.id, extId, force);
        },
      };
    },

    /**
     * Terminate a supervised process owned by this extension.
     * Throws PermissionError if the process belongs to another extension or core runtime.
     */
    async kill(id: string, force = false): Promise<boolean> {
      return killExtensionOwnedProcess(id, extId, force);
    },

    /**
     * Fires when a process starts. Delivers only this extension's own processes
     * unless `processes.listAll` permission is declared.
     */
    onDidStart(listener: (proc: ProcessInfo) => any): Disposable {
      const canSeeAll = hasExtensionPermission(extId, 'processes.listAll');
      const unsub = subscribeGlobalProcessEvents({
        onStart: (proc) => {
          if (!canSeeAll && proc.extensionId !== extId) return;
          listener(sanitizeProcessInfoForCrossExtension(proc, extId));
        },
      });
      return { dispose: unsub };
    },

    /**
     * Fires when a process exits. Delivers only this extension's own processes
     * unless `processes.listAll` permission is declared.
     */
    onDidExit(listener: (proc: ProcessInfo) => any): Disposable {
      const canSeeAll = hasExtensionPermission(extId, 'processes.listAll');
      const unsub = subscribeGlobalProcessEvents({
        onExit: (proc) => {
          if (!canSeeAll && proc.extensionId !== extId) return;
          listener(sanitizeProcessInfoForCrossExtension(proc, extId));
        },
      });
      return { dispose: unsub };
    },
  };
}
