// packages/app/src/features/termis/components/terminal/core/terminalSetupManager.ts
// Shared, idempotent bootstrapper for Native and Alpine (proot) terminal environments.
// Prevents concurrent initSetup/ensureProotRootfs races between app boot and starter templates.

import { Capacitor } from '@capacitor/core';
import { NativeTerminal } from './TerminalProcess';
import type { ExecMode } from '../common/config';

export interface TerminalSetupOptions {
  runtime?: ExecMode;
  onLog?: (line: string) => void;
  signal?: AbortSignal;
}

export interface TerminalSetupResult {
  ok: boolean;
  alreadyReady?: boolean;
  skipped?: boolean;
  error?: string;
}

type LogListener = (line: string) => void;

const activeLogListeners = new Set<LogListener>();
let activeRunPromise: Promise<{ ok: boolean; alreadyReady?: boolean; error?: string }> | null = null;
let activeRunRequiresProot = false;

function broadcastLog(line: string): void {
  const clean = String(line ?? '').trim();
  if (!clean) return;
  for (const listener of activeLogListeners) {
    try {
      listener(clean);
    } catch {
      /* ignore listener errors */
    }
  }
}

export async function isTerminalEnvironmentReady(runtime: ExecMode = 'proot'): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true;
  try {
    const setup = await NativeTerminal.checkSetup();
    if (!setup?.isReady) return false;
    if (runtime === 'proot' && typeof NativeTerminal.getAlpineInfo === 'function') {
      try {
        const info = await NativeTerminal.getAlpineInfo();
        if (info && info.installed === false) return false;
      } catch {
        /* ignore if getAlpineInfo is unsupported on older APKs */
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function waitWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    throw new Error('Cancelled');
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('Cancelled'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

async function runNativeBootstrap(runtime: ExecMode): Promise<{ ok: boolean; alreadyReady?: boolean; error?: string }> {
  let logHandle: { remove?: () => Promise<void> | void } | null = null;
  try {
    try {
      logHandle = await NativeTerminal.addListener('onLog', (info: { message: string }) => {
        if (info?.message) broadcastLog(info.message);
      });
    } catch {
      /* listener optional */
    }

    const setup = await NativeTerminal.checkSetup();
    let baseReady = Boolean(setup?.isReady);
    let alpineInstalled = true;

    if (runtime === 'proot' && typeof NativeTerminal.getAlpineInfo === 'function') {
      try {
        const info = await NativeTerminal.getAlpineInfo();
        alpineInstalled = Boolean(info?.installed);
      } catch {
        /* fall back to ensureProotRootfs when unsure */
        alpineInstalled = baseReady;
      }
    }

    if (baseReady && (runtime !== 'proot' || alpineInstalled)) {
      return { ok: true, alreadyReady: true };
    }

    if (!baseReady) {
      broadcastLog('Initializing terminal runtime…');
      await NativeTerminal.initSetup();
      baseReady = true;
    }

    if (runtime === 'proot' && typeof NativeTerminal.ensureProotRootfs === 'function') {
      broadcastLog('Installing Alpine Linux root filesystem…');
      const rootfsRes = await NativeTerminal.ensureProotRootfs({});
      if (rootfsRes && rootfsRes.ready === false) {
        return { ok: false, error: 'Alpine Linux rootfs setup did not complete.' };
      }
    }

    const finalCheck = await NativeTerminal.checkSetup().catch(() => null);
    if (finalCheck && !finalCheck.isReady) {
      return { ok: false, error: 'Terminal environment setup did not complete.' };
    }

    return { ok: true, alreadyReady: false };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : undefined;
    return {
      ok: false,
      error: message || 'Terminal environment setup failed.',
    };
  } finally {
    try {
      await logHandle?.remove?.();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Ensures the underlying Native/Alpine terminal environment is physically bootstrapped.
 * Concurrent callers share the same in-flight promise so setup never runs twice.
 */
export async function ensureTerminalEnvironmentReady(
  options: TerminalSetupOptions = {},
): Promise<TerminalSetupResult> {
  if (!Capacitor.isNativePlatform()) {
    return { ok: true, skipped: true };
  }

  const runtime: ExecMode = options.runtime === 'native' ? 'native' : 'proot';
  const wantsProot = runtime === 'proot';
  const listener = options.onLog;

  if (listener) activeLogListeners.add(listener);

  try {
    // If an active setup is already running, wait for it (and upgrade to proot rootfs if needed).
    if (activeRunPromise) {
      const currentRes = await waitWithAbort(activeRunPromise, options.signal);
      if (!currentRes.ok) return currentRes;
      if (wantsProot && !activeRunRequiresProot) {
        const ready = await isTerminalEnvironmentReady('proot');
        if (!ready) {
          return ensureTerminalEnvironmentReady(options);
        }
      }
      return currentRes;
    }

    activeRunRequiresProot = wantsProot;
    const runPromise = runNativeBootstrap(runtime);
    activeRunPromise = runPromise;

    try {
      return await waitWithAbort(runPromise, options.signal);
    } finally {
      if (activeRunPromise === runPromise) {
        activeRunPromise = null;
        activeRunRequiresProot = false;
      }
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : undefined;
    return { ok: false, error: message || 'Cancelled' };
  } finally {
    if (listener) activeLogListeners.delete(listener);
  }
}
