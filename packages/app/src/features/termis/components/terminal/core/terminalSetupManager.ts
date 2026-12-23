// packages/app/src/features/termis/components/terminal/core/terminalSetupManager.ts
// Shared, idempotent bootstrapper for Native and Alpine (proot) terminal environments.
// Prevents concurrent initSetup/ensureProotRootfs races and shows a global progress modal
// whenever real terminal download/installation runs.

import { Capacitor } from '@capacitor/core';
import { NativeTerminal } from './TerminalProcess';
import type { ExecMode } from '../common/config';
import { useTerminalSetupModalStore } from './terminalSetupModalStore';
import { useTermisStore, isDockedLocation } from '@/features/termis/store/termisStore';
import { useTabStore } from '@/store/tabStore';

export interface TerminalSetupOptions {
  runtime?: ExecMode;
  onLog?: (line: string) => void;
  signal?: AbortSignal;
  /** Override whether to show the setup progress modal. Defaults to showing only for background installs (when terminal view is not visibly open). */
  showModal?: boolean;
}

function isInteractiveTerminalVisible(): boolean {
  try {
    const termis = useTermisStore.getState();
    if (
      termis.isOpen &&
      !termis.isMinimized &&
      isDockedLocation(termis.location) &&
      termis.activeView === 'terminal'
    ) {
      return true;
    }
    const tabState = useTabStore.getState();
    if (tabState.activeTabId === 'terminal-main' && termis.activeView === 'terminal') {
      return true;
    }
  } catch {
    /* ignore store access errors */
  }
  return false;
}

export interface TerminalSetupResult {
  ok: boolean;
  alreadyReady?: boolean;
  skipped?: boolean;
  error?: string;
}

type LogListener = (line: string) => void;
type AlpineProbeState = 'ready' | 'missing' | 'unknown';

const MODAL_PROBE_DELAY_MS = 220;

const activeLogListeners = new Set<LogListener>();
let activeRunPromise: Promise<{ ok: boolean; alreadyReady?: boolean; error?: string }> | null = null;
let activeRunRequiresProot = false;
let knownAlpineReady: boolean | null = null;

function broadcastLog(line: string): void {
  const clean = String(line ?? '').trim();
  if (!clean) return;
  try {
    useTerminalSetupModalStore.getState().setSetupLog(clean);
  } catch {
    /* ignore modal update errors */
  }
  for (const listener of activeLogListeners) {
    try {
      listener(clean);
    } catch {
      /* ignore listener errors */
    }
  }
}

async function probeAlpineState(
  setup?: { alpineReady?: boolean } | null,
): Promise<AlpineProbeState> {
  if (typeof setup?.alpineReady === 'boolean') {
    knownAlpineReady = setup.alpineReady;
    return setup.alpineReady ? 'ready' : 'missing';
  }
  if (knownAlpineReady === true) {
    return 'ready';
  }
  if (typeof NativeTerminal.getAlpineInfo === 'function') {
    try {
      const info = await NativeTerminal.getAlpineInfo();
      if (info && typeof info.installed === 'boolean') {
        knownAlpineReady = info.installed;
        return info.installed ? 'ready' : 'missing';
      }
    } catch {
      /* older APKs throw UNIMPLEMENTED because Capacitor proxies all methods */
    }
  }
  return 'unknown';
}

export async function isTerminalEnvironmentReady(runtime: ExecMode = 'proot'): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true;
  try {
    const setup = await NativeTerminal.checkSetup();
    if (!setup?.isReady) {
      if (runtime === 'proot') knownAlpineReady = false;
      return false;
    }
    if (runtime === 'proot') {
      const state = await probeAlpineState(setup);
      // Never assume Alpine is installed when getAlpineInfo is unimplemented/unavailable.
      return state === 'ready';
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

async function runNativeBootstrap(
  runtime: ExecMode,
  allowModal: boolean,
): Promise<{ ok: boolean; alreadyReady?: boolean; error?: string }> {
  let logHandle: { remove?: () => Promise<void> | void } | null = null;
  let modalTimer: ReturnType<typeof setTimeout> | null = null;
  let modalOpened = false;

  const openModalNow = (msg?: string) => {
    if (!allowModal) return;
    if (modalTimer) {
      clearTimeout(modalTimer);
      modalTimer = null;
    }
    if (!modalOpened) {
      modalOpened = true;
      useTerminalSetupModalStore.getState().openSetupModal(runtime, msg);
    }
  };

  const scheduleModalIfSlow = (msg?: string) => {
    if (!allowModal || modalOpened || modalTimer) return;
    modalTimer = setTimeout(() => {
      modalTimer = null;
      openModalNow(msg);
    }, MODAL_PROBE_DELAY_MS);
  };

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
    let alpineState: AlpineProbeState = 'ready';

    if (runtime === 'proot') {
      alpineState = await probeAlpineState(setup);
    }

    if (baseReady && (runtime !== 'proot' || alpineState === 'ready')) {
      return { ok: true, alreadyReady: true };
    }

    // If base runtime is missing or Alpine is confirmed missing, show the setup modal immediately.
    // If Alpine state is 'unknown' (older APK without alpineReady/getAlpineInfo), delay briefly so
    // an already-extracted rootfs returns silently with zero modal flicker.
    if (!baseReady || alpineState === 'missing') {
      openModalNow();
    } else {
      scheduleModalIfSlow();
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
        knownAlpineReady = false;
        const errMsg = 'Alpine Linux rootfs setup did not complete.';
        if (allowModal && !modalOpened) openModalNow();
        if (modalOpened) {
          useTerminalSetupModalStore.getState().finishSetupModal({ ok: false, error: errMsg });
        }
        return { ok: false, error: errMsg };
      }
      knownAlpineReady = true;
    }

    const finalCheck = await NativeTerminal.checkSetup().catch(() => null);
    if (finalCheck && !finalCheck.isReady) {
      const errMsg = 'Terminal environment setup did not complete.';
      if (allowModal && !modalOpened) openModalNow();
      if (modalOpened) {
        useTerminalSetupModalStore.getState().finishSetupModal({ ok: false, error: errMsg });
      }
      return { ok: false, error: errMsg };
    }

    if (modalTimer) {
      clearTimeout(modalTimer);
      modalTimer = null;
    }

    if (modalOpened) {
      useTerminalSetupModalStore.getState().finishSetupModal({ ok: true });
      return { ok: true, alreadyReady: false };
    }

    // Returned faster than MODAL_PROBE_DELAY_MS while probing an older APK -> already installed.
    return { ok: true, alreadyReady: true };
  } catch (err: unknown) {
    if (modalTimer) {
      clearTimeout(modalTimer);
      modalTimer = null;
    }
    const message = err instanceof Error ? err.message : undefined;
    const errMsg = message || 'Terminal environment setup failed.';
    if (allowModal && !modalOpened) openModalNow();
    if (modalOpened) {
      useTerminalSetupModalStore.getState().finishSetupModal({ ok: false, error: errMsg });
    }
    return {
      ok: false,
      error: errMsg,
    };
  } finally {
    if (modalTimer) {
      clearTimeout(modalTimer);
      modalTimer = null;
    }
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

    const shouldShowModal =
      options.showModal !== undefined ? options.showModal : !isInteractiveTerminalVisible();
    activeRunRequiresProot = wantsProot;
    const runPromise = runNativeBootstrap(runtime, shouldShowModal);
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
