// src/core/extensionAPI/modules/tasksModule.ts

import { taskManager } from '@/core/extensionAPI/tasks/taskManager';
import { useOutputStore } from '@/features/termis/components/output/store/outputStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useWorkspaceFoldersStore } from '@/features/workspace/workspaceFoldersStore';
import { requestCommandPermission } from '@/core/security/terminalCommandPermissionStore';
import {
  hasCompletedTerminalOnboarding,
  waitForTerminalOnboarding,
} from '@/features/termis/components/terminal/onboarding/terminalOnboardingStore';
import {
  resolveExecBackend,
  type TerminalBackend,
  type DualBackendOptions,
} from './terminalSwitch';
import { ensureTerminalEnvironmentReady } from '@/features/termis/components/terminal/core/terminalSetupManager';

export type TaskExecType = TerminalBackend;

export interface TaskExecuteOptions extends DualBackendOptions {
  cwd?: string;
  channel?: string | false;
  /** Skip resolveExecBackend and force this backend. */
  execType?: TaskExecType;
  /** Optional environment variables injected for this command execution. */
  env?: Record<string, string>;
  /** Human-readable intent shown prominently in the terminal permission modal. */
  reason?: string;
  /** Workflow/feature group key scoped with "Allow this session" for non-critical commands. */
  groupKey?: string;
}

function getLiveWorkspaceCwd(): string {
  return (
    useWorkspaceFoldersStore.getState().getActiveFolder()?.uri ||
    useExplorerStore.getState().workspacePath ||
    '/'
  );
}

export const createTasksModule = (extId: string) => ({
  /**
   * Run a shell command.
   */
  execute: (
    cmd: string,
    cwdOrOnData?: string | ((d: string) => void),
    onDataOrOpts?: ((d: string) => void) | TaskExecuteOptions,
    execTypeOrChannel?: string | false | TaskExecType,
    execType?: TaskExecType,
  ) => {
    // ── options-object form: execute(cmd, onData, opts) ──────────────────
    if (
      typeof cwdOrOnData === 'function' &&
      onDataOrOpts &&
      typeof onDataOrOpts === 'object' &&
      !Array.isArray(onDataOrOpts)
    ) {
      const onData = cwdOrOnData;
      const opts = onDataOrOpts as TaskExecuteOptions;
      const channel = opts.channel ?? false;
      const cwd = opts.cwd || getLiveWorkspaceCwd();

      let killFn: (() => void) | null = null;
      let cancelled = false;

      const resultPromise = (async () => {
        let mode: TaskExecType = opts.execType || opts.preferred || 'proot';
        if (!opts.execType) {
          const resolved = await resolveExecBackend(opts);
          if (resolved.cancelled || cancelled) return { exitCode: 130 };
          mode = resolved.backend;
        }
        if (mode === 'proot' && !hasCompletedTerminalOnboarding()) {
          await waitForTerminalOnboarding();
        }
        if (cancelled) return { exitCode: 130 };
        const allowed = await requestCommandPermission(cmd, {
          source: 'extension',
          sourceLabel: extId,
          execType: mode,
          reason: opts.reason,
          groupKey: opts.groupKey,
        });
        if (!allowed || cancelled) {
          onData('\r\n[EACCES] Command execution denied by user permission policy.\r\n');
          return { exitCode: 126 };
        }
        const setupRes = await ensureTerminalEnvironmentReady({
          runtime: mode,
          onLog: (line) => onData(`${line}\r\n`),
        });
        if (cancelled) return { exitCode: 130 };
        if (!setupRes.ok) {
          onData(`\r\n[Terminal Setup Failed] ${setupRes.error || 'Environment is not ready.'}\r\n`);
          return { exitCode: 1 };
        }
        const handle = taskManager.execute(cmd, cwd, onData, channel, mode, opts.env);
        killFn = handle.kill;
        if (cancelled) {
          killFn();
          return { exitCode: 130 };
        }
        return handle.result;
      })();

      return {
        command: cmd,
        result: resultPromise,
        terminate: () => {
          cancelled = true;
          killFn?.();
        },
      };
    }

    // ── legacy form ──────────────────────────────────────────────────────
    const cwd = typeof cwdOrOnData === 'string' && cwdOrOnData ? cwdOrOnData : getLiveWorkspaceCwd();
    const onData =
      typeof cwdOrOnData === 'function'
        ? cwdOrOnData
        : typeof onDataOrOpts === 'function'
          ? onDataOrOpts
          : () => {};

    let channel: string | false = false;
    let mode: TaskExecType = 'proot';

    if (execTypeOrChannel === 'native' || execTypeOrChannel === 'proot') {
      mode = execTypeOrChannel;
    } else if (execTypeOrChannel !== undefined) {
      channel = execTypeOrChannel as string | false;
      if (execType === 'native' || execType === 'proot') mode = execType;
    } else if (execType === 'native' || execType === 'proot') {
      mode = execType;
    }

    let killFn: (() => void) | null = null;
    let cancelled = false;

    const result = (async () => {
      if (mode === 'proot' && !hasCompletedTerminalOnboarding()) {
        await waitForTerminalOnboarding();
      }
      if (cancelled) return { exitCode: 130 };
      const allowed = await requestCommandPermission(cmd, {
        source: 'extension',
        sourceLabel: extId,
        execType: mode,
      });
      if (!allowed || cancelled) {
        onData('\r\n[EACCES] Command execution denied by user permission policy.\r\n');
        return { exitCode: 126 };
      }
      const setupRes = await ensureTerminalEnvironmentReady({
        runtime: mode,
        onLog: (line) => onData(`${line}\r\n`),
      });
      if (cancelled) return { exitCode: 130 };
      if (!setupRes.ok) {
        onData(`\r\n[Terminal Setup Failed] ${setupRes.error || 'Environment is not ready.'}\r\n`);
        return { exitCode: 1 };
      }
      const handle = taskManager.execute(cmd, cwd, onData, channel ?? false, mode);
      killFn = handle.kill;
      if (cancelled) {
        killFn();
        return { exitCode: 130 };
      }
      return handle.result;
    })();

    return {
      command: cmd,
      result,
      terminate: () => {
        cancelled = true;
        killFn?.();
      },
    };
  },

  runInBackground: (
    command: string,
    options?: {
      cwd?: string;
      outputChannel?: string;
      execType?: TaskExecType;
      preferred?: TaskExecType;
      backends?: TaskExecType[];
      env?: Record<string, string>;
      reason?: string;
      groupKey?: string;
    },
  ) => {
    const channel = options?.outputChannel ?? `Task: ${extId}`;
    useOutputStore.getState().createChannel(channel);
    const fallbackCwd = getLiveWorkspaceCwd();

    let killFn: (() => void) | null = null;
    let cancelled = false;

    const resultPromise = (async () => {
      let mode: TaskExecType = options?.execType || options?.preferred || 'proot';
      if (!options?.execType && (options?.backends || options?.preferred)) {
        const resolved = await resolveExecBackend({
          backends: options.backends,
          preferred: options.preferred,
        });
        if (resolved.cancelled || cancelled) return { exitCode: 130 };
        mode = resolved.backend;
      }
      if (mode === 'proot' && !hasCompletedTerminalOnboarding()) {
        await waitForTerminalOnboarding();
      }
      if (cancelled) return { exitCode: 130 };
      const allowed = await requestCommandPermission(command, {
        source: 'extension',
        sourceLabel: extId,
        execType: mode,
        reason: options?.reason,
        groupKey: options?.groupKey,
      });
      if (!allowed || cancelled) {
        useOutputStore.getState().appendLog(channel, '\n[EACCES] Command denied by user permission policy.\n');
        return { exitCode: 126 };
      }
      const handle = taskManager.execute(
        command,
        options?.cwd ?? fallbackCwd,
        () => {},
        channel,
        mode,
        options?.env,
      );
      killFn = handle.kill;
      if (cancelled) {
        killFn();
        return { exitCode: 130 };
      }
      return handle.result;
    })();

    return {
      command,
      result: resultPromise,
      terminate: () => {
        cancelled = true;
        killFn?.();
      },
    };
  },
});

export type TasksModule = ReturnType<typeof createTasksModule>;
