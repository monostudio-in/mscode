// src/features/debug/debugRuntimeInstaller.ts
// Automatically verifies and installs required debug adapter runtimes (e.g. Node.js, Python, GDB, LLDB)
// in proot (Alpine) or native before spawning external DAP adapters.

import { Capacitor } from '@capacitor/core';
import { shellQuote, type DebugAdapterDescriptor, type DebugAdapterExecEnv } from '@/core/debug';
import { taskManager } from '@/core/extensionAPI/tasks/taskManager';
import { NativeTerminal } from '@/features/termis/components/terminal/core/TerminalProcess';
import { useNotificationStore } from '@/store/notificationStore';

export interface DebugRuntimeSpec {
  id: string;
  label: string;
  checkCmd: string;
  prootPackages: string[];
  nativePackages?: string[];
  fallbackCommand?: string;
}

export function resolveDebugRuntimeSpec(command: string): DebugRuntimeSpec {
  const trimmed = command.trim();
  const bin = (trimmed.split('/').pop() || trimmed).toLowerCase();

  if (bin === 'node' || bin === 'nodejs') {
    return {
      id: 'nodejs',
      label: 'Node.js',
      checkCmd: 'command -v node >/dev/null 2>&1',
      prootPackages: ['nodejs', 'npm'],
      nativePackages: ['nodejs', 'npm'],
    };
  }

  if (bin === 'python' || bin === 'python3') {
    return {
      id: 'python3',
      label: 'Python',
      checkCmd:
        bin === 'python'
          ? 'command -v python >/dev/null 2>&1 || command -v python3 >/dev/null 2>&1'
          : 'command -v python3 >/dev/null 2>&1',
      prootPackages: ['python3', 'py3-pip'],
      nativePackages: ['python'],
      fallbackCommand: bin === 'python' ? 'python3' : undefined,
    };
  }

  if (bin === 'gdb') {
    return {
      id: 'gdb',
      label: 'GDB Debugger',
      checkCmd: 'command -v gdb >/dev/null 2>&1',
      prootPackages: ['gdb'],
      nativePackages: ['gdb'],
    };
  }

  if (bin === 'lldb-dap' || bin === 'lldb-vscode' || bin === 'lldb') {
    return {
      id: 'lldb',
      label: 'LLDB Debugger',
      checkCmd: `command -v ${shellQuote(trimmed)} >/dev/null 2>&1`,
      prootPackages: ['lldb'],
      nativePackages: ['lldb'],
    };
  }

  if (bin === 'bash') {
    return {
      id: 'bash',
      label: 'Bash',
      checkCmd: 'command -v bash >/dev/null 2>&1',
      prootPackages: ['bash'],
      nativePackages: ['bash'],
    };
  }

  return {
    id: bin || 'runtime',
    label: bin || trimmed,
    checkCmd: `command -v ${shellQuote(trimmed)} >/dev/null 2>&1 || test -x ${shellQuote(trimmed)}`,
    prootPackages: [],
  };
}

export interface DebugRuntimeExecutor {
  runCommand(
    cmd: string,
    execType: 'native' | 'proot',
    onChunk?: (chunk: string) => void,
  ): Promise<{ exitCode: number }>;
  ensureProotRootfs?(): Promise<void>;
  pkgInstall?(packages: string[]): Promise<void>;
  notify?(payload: {
    id: string;
    type: 'loading' | 'success' | 'error' | 'info';
    title: string;
    message: string;
    fullMessage?: string;
    progress?: number;
  }): void;
  updateNotify?(
    id: string,
    payload: {
      type?: 'loading' | 'success' | 'error' | 'info';
      title?: string;
      message?: string;
      fullMessage?: string;
      progress?: number;
    },
  ): void;
  removeNotify?(id: string): void;
}

const installLocks = new Map<string, Promise<DebugAdapterDescriptor>>();

function isAdapterScriptArg(arg?: string): arg is string {
  if (!arg || arg.startsWith('-')) return false;
  return arg.startsWith('/') && /\.(mjs|cjs|js|py|sh)$/i.test(arg);
}

function createDefaultExecutor(): DebugRuntimeExecutor {
  return {
    async runCommand(cmd, execType, onChunk) {
      const job = taskManager.execute(
        cmd,
        '/',
        (chunk) => onChunk?.(chunk),
        'Debug Runtime',
        execType,
      );
      return await job.result;
    },
    async ensureProotRootfs() {
      const { ensureTerminalEnvironmentReady } = await import(
        '@/features/termis/components/terminal/core/terminalSetupManager'
      );
      const res = await ensureTerminalEnvironmentReady({ runtime: 'proot' });
      if (!res.ok) {
        throw new Error(res.error || 'Alpine Linux rootfs setup failed.');
      }
    },
    async pkgInstall(packages) {
      if (typeof NativeTerminal.pkgInstall === 'function') {
        await NativeTerminal.pkgInstall({ packages });
      }
    },
    notify(payload) {
      useNotificationStore.getState().addNotification({
        id: payload.id,
        type: payload.type,
        title: payload.title,
        source: 'MS Code Debug',
        message: payload.message,
        fullMessage: payload.fullMessage,
        progress: payload.progress,
        collapsed: true,
      });
    },
    updateNotify(id, payload) {
      useNotificationStore.getState().updateNotification(id, payload);
    },
    removeNotify(id) {
      useNotificationStore.getState().removeNotification(id);
    },
  };
}

export async function ensureDebugAdapterRuntime(
  descriptor: DebugAdapterDescriptor,
  customExecutor?: DebugRuntimeExecutor,
  isNativePlatform = Capacitor.isNativePlatform(),
): Promise<DebugAdapterDescriptor> {
  if (descriptor.type !== 'executable' || !isNativePlatform) {
    return descriptor;
  }

  const rawEnv: DebugAdapterExecEnv = descriptor.options?.execType ?? 'proot';
  const execMode: 'native' | 'proot' = rawEnv === 'native' ? 'native' : 'proot';
  const spec = resolveDebugRuntimeSpec(descriptor.command);
  const lockKey = `${spec.id}:${execMode}`;
  const exec = customExecutor ?? createDefaultExecutor();

  const existing = installLocks.get(lockKey);
  if (existing) {
    return existing.then(() => verifyAdapterAndCommand(descriptor, spec, exec, execMode));
  }

  const run = (async (): Promise<DebugAdapterDescriptor> => {
    const initialCheck = await exec.runCommand(spec.checkCmd, execMode);
    if (initialCheck.exitCode !== 0) {
      const pkgs = execMode === 'proot' ? spec.prootPackages : (spec.nativePackages ?? []);
      if (pkgs.length === 0) {
        throw new Error(
          `Debug runtime "${descriptor.command}" is not installed in ${execMode}.`,
        );
      }

      const notifId = `debug-runtime-${spec.id}-${execMode}`;
      let logTail = `[Debug] Installing ${spec.label} (${execMode})…\n`;
      let progressPct = 10;
      let lastReportAt = 0;

      exec.notify?.({
        id: notifId,
        type: 'loading',
        title: `Installing ${spec.label} for Debugging`,
        message: 'Preparing runtime environment…',
        fullMessage: logTail,
        progress: progressPct,
      });

      const reportChunk = (chunk: string, force = false) => {
        logTail = `${logTail}${chunk}`.slice(-4000);
        const apkMatch = /\((\d+)\s*\/\s*(\d+)\)/.exec(chunk);
        if (apkMatch) {
          const cur = Number(apkMatch[1]);
          const total = Math.max(1, Number(apkMatch[2]));
          progressPct = Math.max(
            progressPct,
            Math.min(90, 15 + Math.round((cur / total) * 75)),
          );
        } else {
          progressPct = Math.max(progressPct, Math.min(88, progressPct + 3));
        }
        const now = Date.now();
        if (!force && now - lastReportAt < 180) return;
        lastReportAt = now;
        const lines = logTail.trim().split('\n');
        const lastLine = (lines[lines.length - 1] || '').trim().slice(0, 72);
        exec.updateNotify?.(notifId, {
          type: 'loading',
          message: lastLine || `Installing ${pkgs.join(', ')}…`,
          fullMessage: logTail,
          progress: progressPct,
        });
      };

      try {
        if (execMode === 'proot') {
          if (!customExecutor) {
            const onboarding = await import('@/features/termis/components/terminal/onboarding/terminalOnboardingStore');
            if (!onboarding.hasCompletedTerminalOnboarding()) {
              await onboarding.waitForTerminalOnboarding();
            }
          }
          await exec.ensureProotRootfs?.();
          const postRootfsCheck = await exec.runCommand(spec.checkCmd, execMode);
          if (postRootfsCheck.exitCode !== 0) {
            const apkCmd = `apk update || true; apk add --no-cache ${pkgs.join(' ')}`;
            if (!customExecutor) {
              const { requestCommandPermission } = await import('@/core/security/terminalCommandPermissionStore');
              const allowed = await requestCommandPermission(apkCmd, {
                source: 'installer',
                sourceLabel: spec.label,
                execType: 'proot',
              });
              if (!allowed) {
                throw new Error(`EACCES: Cancelled installation of ${spec.label}.`);
              }
            }
            reportChunk(`> ${apkCmd}\n`, true);
            const installRes = await exec.runCommand(apkCmd, 'proot', (d) => reportChunk(d));
            if (installRes.exitCode !== 0) {
              throw new Error(`Failed to install ${spec.label} (apk exit ${installRes.exitCode}).`);
            }
          }
        } else {
          const nativeInstallCmd = `pkg install ${pkgs.join(' ')}`;
          if (!customExecutor) {
            const { requestCommandPermission } = await import('@/core/security/terminalCommandPermissionStore');
            const allowed = await requestCommandPermission(nativeInstallCmd, {
              source: 'installer',
              sourceLabel: spec.label,
              execType: 'native',
            });
            if (!allowed) {
              throw new Error(`EACCES: Cancelled installation of ${spec.label}.`);
            }
          }
          reportChunk(`${nativeInstallCmd}\n`, true);
          await exec.pkgInstall?.(pkgs);
        }

        const verifyCheck = await exec.runCommand(spec.checkCmd, execMode);
        if (verifyCheck.exitCode !== 0) {
          throw new Error(`${spec.label} installation finished, but "${descriptor.command}" is still unavailable.`);
        }

        exec.updateNotify?.(notifId, {
          type: 'success',
          title: `${spec.label} Ready`,
          message: `${spec.label} installed. Starting debug session…`,
          fullMessage: logTail,
          progress: 100,
        });
        setTimeout(() => {
          exec.removeNotify?.(notifId);
        }, 2500);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        exec.updateNotify?.(notifId, {
          type: 'error',
          title: `${spec.label} Setup Failed`,
          message: msg,
          fullMessage: logTail,
          progress: undefined,
        });
        throw err;
      }
    }

    return verifyAdapterAndCommand(descriptor, spec, exec, execMode);
  })();

  installLocks.set(lockKey, run);
  try {
    return await run;
  } finally {
    installLocks.delete(lockKey);
  }
}

async function verifyAdapterAndCommand(
  descriptor: Extract<DebugAdapterDescriptor, { type: 'executable' }>,
  spec: DebugRuntimeSpec,
  exec: DebugRuntimeExecutor,
  execMode: 'native' | 'proot',
): Promise<DebugAdapterDescriptor> {
  let finalCommand = descriptor.command;

  if (spec.fallbackCommand && descriptor.command.trim() !== spec.fallbackCommand) {
    const exactCheck = await exec.runCommand(
      `command -v ${shellQuote(descriptor.command)} >/dev/null 2>&1`,
      execMode,
    );
    if (exactCheck.exitCode !== 0) {
      const fbCheck = await exec.runCommand(
        `command -v ${shellQuote(spec.fallbackCommand)} >/dev/null 2>&1`,
        execMode,
      );
      if (fbCheck.exitCode === 0) {
        finalCommand = spec.fallbackCommand;
      }
    }
  }

  const firstArg = descriptor.args?.[0];
  if (isAdapterScriptArg(firstArg)) {
    const fileCheck = await exec.runCommand(`test -f ${shellQuote(firstArg)}`, execMode);
    if (fileCheck.exitCode !== 0) {
      throw new Error(`Debug adapter script not found: ${firstArg}`);
    }
  }

  return finalCommand === descriptor.command
    ? descriptor
    : { ...descriptor, command: finalCommand };
}
