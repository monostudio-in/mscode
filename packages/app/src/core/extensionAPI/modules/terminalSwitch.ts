// src/core/extensionAPI/modules/terminalSwitch.ts
//
// Dual terminal (native / proot) per-file / per-extension "Use/Try" resolution.
// Never silently flips global `terminal.defaultExecMode` during per-file runs.

import { Capacitor, registerPlugin } from '@capacitor/core';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useNotificationStore } from '@/store/notificationStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { useModalStore } from '@/store/modalStore';
import { taskManager } from '@/core/extensionAPI/tasks/taskManager';

interface NativeTerminalSwitchPlugin {
  ensureProotRootfs?: (opts: Record<string, unknown>) => Promise<{ ready?: boolean }>;
  killAllSessionsOfType?: (opts: { execType: string }) => Promise<void>;
}

const NativeTerminal = registerPlugin<NativeTerminalSwitchPlugin>('NativeTerminal');

export type TerminalBackend = 'native' | 'proot';

export interface SwitchOptions {
  preferred?: TerminalBackend;
  fallbackOnError?: boolean;
  confirm?: boolean;
  message?: string;
  title?: string;
  forceExclusive?: boolean;
}

export interface SwitchResult {
  backend: TerminalBackend;
  switched: boolean;
  setupStarted?: boolean;
}

/** How a command may run across terminal backends. */
export interface DualBackendOptions {
  /** Supported backends (order ignored). Default: both. */
  backends?: TerminalBackend[];
  /** Optional preferred backend when `preRunOffer` is enabled. */
  preferred?: TerminalBackend;
  /**
   * File extension (e.g. `'.kt'`, `'.rs'`, `'.dart'`, `'.py'`) used for
   * session-only terminal preference overrides (resets on app restart).
   */
  fileExtension?: string;
  /**
   * When true and `preferred !== current` on a dual-capable language (e.g. Kotlin, Rust, Dart),
   * show a soft "Use preferred / Continue on current" dialog before running.
   * When false (default for all other languages), run directly on the currently selected terminal
   * with no pre-run popup unless an error occurs.
   */
  preRunOffer?: boolean;
  /**
   * Legacy remembered backend (honored only when no session extension override exists).
   */
  remembered?: TerminalBackend | null;
  /** Whether confirmation modals are allowed. Default: true. */
  confirm?: boolean;
  title?: string;
  /** Soft message when dual + preRunOffer + preferred differs from current. */
  softMessage?: string;
  /** Hard message when command only supports the other backend. */
  hardMessage?: string;
}

export interface DualResolveResult {
  backend: TerminalBackend;
  /** User cancelled dialog. */
  cancelled?: boolean;
  /** Whether user explicitly chose to continue on the current terminal. */
  stayedOnCurrent?: boolean;
  /** Kept for compatibility (always false for per-file temporary use). */
  switched?: boolean;
  /** True when backend came from an active in-memory session override. */
  fromSessionOverride?: boolean;
  /** True when user chose the alternate terminal for this run without changing global settings. */
  usedAlternateBackend?: boolean;
}

export interface FallbackErrorOptions {
  currentBackend: TerminalBackend;
  fileExtension?: string;
  title?: string;
  errorSummary?: string;
}

export interface FallbackErrorResult {
  retry: boolean;
  backend: TerminalBackend;
  savedForSession?: boolean;
}

// ── Session-only per-extension backend overrides (cleared on app restart) ──

const sessionExtensionOverrides = new Map<string, TerminalBackend>();

export function normalizeFileExtension(ext?: string): string {
  if (!ext || typeof ext !== 'string') return '';
  const trimmed = ext.trim().toLowerCase();
  if (!trimmed) return '';
  // If a full file path or filename was passed, extract the extension
  const base = trimmed.split('/').pop() || trimmed;
  if (base.startsWith('.') && !base.slice(1).includes('.')) {
    return base;
  }
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx >= 0 && dotIdx < base.length - 1) {
    return base.slice(dotIdx);
  }
  return `.${base.replace(/^\.+/, '')}`;
}

export function getSessionOverride(ext?: string): TerminalBackend | null {
  const key = normalizeFileExtension(ext);
  if (!key) return null;
  return sessionExtensionOverrides.get(key) ?? null;
}

export function setSessionOverride(ext: string, backend: TerminalBackend): void {
  const key = normalizeFileExtension(ext);
  if (!key) return;
  sessionExtensionOverrides.set(key, backend);
}

export function listSessionOverrides(): Array<{ extension: string; backend: TerminalBackend }> {
  return Array.from(sessionExtensionOverrides.entries()).map(([extension, backend]) => ({
    extension,
    backend,
  }));
}

export function clearSessionOverride(ext: string): boolean {
  const key = normalizeFileExtension(ext);
  if (!key) return false;
  return sessionExtensionOverrides.delete(key);
}

export function clearSessionOverrides(): void {
  sessionExtensionOverrides.clear();
}

function currentDefault(): TerminalBackend {
  const mode = useSettingsStore.getState().settings?.['terminal.defaultExecMode'];
  return mode === 'native' ? 'native' : 'proot';
}

function label(b: TerminalBackend): string {
  return b === 'proot' ? 'Linux (Alpine)' : 'Android (Native)';
}

function shortLabel(b: TerminalBackend): string {
  return b === 'proot' ? 'Linux (Alpine)' : 'Android (Native)';
}

async function ensureBackendReadyWithoutGlobalSwitch(backend: TerminalBackend): Promise<boolean> {
  if (backend === 'proot' && Capacitor.isNativePlatform()) {
    const onboarding = await import('@/features/termis/components/terminal/onboarding/terminalOnboardingStore');
    if (!onboarding.hasCompletedTerminalOnboarding()) {
      await onboarding.waitForTerminalOnboarding();
    }
    try {
      const ready = await NativeTerminal.ensureProotRootfs?.({});
      if (ready && ready.ready === false) return true;
    } catch {
      useNotificationStore.getState().addNotification({
        type: 'info',
        title: 'Linux setup',
        source: 'Terminal',
        message: 'Setting up Alpine Linux… Progress is shown in Terminal.',
      });
      return true;
    }
  }
  return false;
}

/**
 * Explicitly switch the global default terminal policy (only for deliberate settings actions,
 * NOT called automatically by per-file Code Runner / language runs).
 */
export async function requestTerminalBackend(
  options: SwitchOptions = {},
): Promise<SwitchResult> {
  const preferred = options.preferred ?? 'proot';
  const message =
    options.message ??
    (preferred === 'proot'
      ? 'This feature runs in the Linux (Alpine) terminal. Switching…'
      : 'Switching to Android (Native) terminal…');
  const title = options.title ?? 'Terminal';

  const before = currentDefault();
  let switched = false;

  if (before !== preferred) {
    useSettingsStore.getState().updateSetting('terminal.defaultExecMode', preferred);
    switched = true;
    useNotificationStore.getState().addNotification({
      type: 'info',
      title,
      source: 'Terminal',
      message,
    });

    if (options.forceExclusive !== false && Capacitor.isNativePlatform()) {
      try {
        const other = preferred === 'proot' ? 'native' : 'proot';
        await NativeTerminal.killAllSessionsOfType?.({ execType: other });
      } catch {
        /* optional */
      }
    }
  }

  const setupStarted = await ensureBackendReadyWithoutGlobalSwitch(preferred);

  if (switched || setupStarted) {
    try {
      useTermisStore.getState().setActiveView?.('terminal');
    } catch {
      /* optional */
    }
  }

  return { backend: preferred, switched, setupStarted };
}

/**
 * Pick which backend to use for a command WITHOUT modifying global `terminal.defaultExecMode`.
 *
 * Rules:
 * 1. Active session override for `fileExtension` wins silently (no modal).
 * 2. Single-backend command → if current ≠ only backend, show "Use <target>" modal with
 *    default-checked session override checkbox (never flips global settings).
 * 3. Dual-backend command:
 *    - When `preRunOffer` is false/omitted: always use the currently selected terminal silently.
 *    - When `preRunOffer` is true and `preferred !== current` (e.g. Kotlin, Rust, Dart):
 *      show soft "Use <preferred> / Continue on <current>" modal with default-checked session checkbox.
 */
export async function resolveExecBackend(
  options: DualBackendOptions = {},
): Promise<DualResolveResult> {
  const supported = (options.backends?.length
    ? options.backends
    : (['proot', 'native'] as TerminalBackend[])
  ).filter((b, i, a) => a.indexOf(b) === i);

  if (supported.length === 0) {
    return { backend: 'proot', cancelled: true };
  }

  const ext = normalizeFileExtension(options.fileExtension);
  const current = currentDefault();
  const confirm = options.confirm !== false;
  const title = options.title ?? 'Terminal';

  // ── 1. Session-only override for this file extension wins immediately ────
  if (ext) {
    const sessionOverride = sessionExtensionOverrides.get(ext);
    if (sessionOverride && supported.includes(sessionOverride)) {
      await ensureBackendReadyWithoutGlobalSwitch(sessionOverride);
      return {
        backend: sessionOverride,
        switched: false,
        fromSessionOverride: true,
        usedAlternateBackend: sessionOverride !== current,
      };
    }
  }

  // ── 2. Single-backend command ────────────────────────────────────────────
  if (supported.length === 1) {
    const only = supported[0];
    if (current === only) return { backend: only, switched: false };

    if (!confirm) {
      await ensureBackendReadyWithoutGlobalSwitch(only);
      return { backend: only, switched: false, usedAlternateBackend: true };
    }

    const useLabel = `Use ${shortLabel(only)}`;
    const modalRes = await useModalStore.getState().showModalWithCheckbox({
      title,
      iconName: 'terminal',
      message:
        options.hardMessage ||
        `This command only runs on ${label(only)}.\n\n` +
          `Your default terminal (${label(current)}) will NOT be changed — ${label(only)} will only be used for this file.`,
      buttons: [useLabel, 'Cancel'],
      checkbox: ext
        ? {
            label: `Always use ${shortLabel(only)} for ${ext} files in this session`,
            defaultChecked: true,
          }
        : undefined,
    });

    if (modalRes.button !== useLabel) {
      return { backend: only, cancelled: true };
    }
    if (ext && modalRes.checked) {
      sessionExtensionOverrides.set(ext, only);
    }
    await ensureBackendReadyWithoutGlobalSwitch(only);
    return { backend: only, switched: false, usedAlternateBackend: true };
  }

  // ── 3. Dual-backend command ──────────────────────────────────────────────
  // Default policy: run directly on whichever terminal is currently selected,
  // unless the language explicitly requests a pre-run preference offer (Kotlin, Rust, Dart).
  const preferred =
    options.preferred && supported.includes(options.preferred)
      ? options.preferred
      : null;

  if (!options.preRunOffer || !preferred || current === preferred) {
    return { backend: current, switched: false };
  }

  if (confirm) {
    const useLabel = `Use ${shortLabel(preferred)}`;
    const stayLabel = `Continue on ${shortLabel(current)}`;
    const modalRes = await useModalStore.getState().showModalWithCheckbox({
      title,
      iconName: 'terminal',
      message:
        options.softMessage ||
        `${label(preferred)} is recommended for this file.\n\n` +
          `Your default terminal (${label(current)}) will remain unchanged for all other files.`,
      buttons: [useLabel, stayLabel, 'Cancel'],
      checkbox: ext
        ? {
            label: `Always use ${shortLabel(preferred)} for ${ext} files in this session`,
            defaultChecked: true,
          }
        : undefined,
    });

    if (modalRes.button === 'Cancel' || modalRes.button === null) {
      return { backend: current, cancelled: true };
    }
    if (modalRes.button === stayLabel) {
      return { backend: current, stayedOnCurrent: true, switched: false };
    }
    if (ext && modalRes.checked) {
      sessionExtensionOverrides.set(ext, preferred);
    }
    await ensureBackendReadyWithoutGlobalSwitch(preferred);
    return { backend: preferred, switched: false, usedAlternateBackend: true };
  }

  await ensureBackendReadyWithoutGlobalSwitch(preferred);
  return { backend: preferred, switched: false, usedAlternateBackend: true };
}

/**
 * Offers to try running on the alternate terminal ONLY after an error occurs,
 * with a default-checked session-only extension checkbox and zero global setting changes.
 */
export async function offerFallbackOnError(
  options: FallbackErrorOptions,
): Promise<FallbackErrorResult> {
  const other: TerminalBackend = options.currentBackend === 'proot' ? 'native' : 'proot';
  const ext = normalizeFileExtension(options.fileExtension);
  const tryLabel = `Try on ${shortLabel(other)}`;

  const summary = options.errorSummary
    ? `\n\nError: ${options.errorSummary.trim().slice(0, 220)}`
    : '';

  const modalRes = await useModalStore.getState().showModalWithCheckbox({
    title: options.title || 'Run Failed — Try Alternate Terminal?',
    iconName: 'warning',
    message:
      `Running failed on ${label(options.currentBackend)}.\n` +
      `Would you like to try running this file on ${label(other)}?\n\n` +
      `Your default terminal setting will stay unchanged for all other files.${summary}`,
    buttons: [tryLabel, 'Cancel'],
    checkbox: ext
      ? {
          label: `Always use ${shortLabel(other)} for ${ext} files in this session`,
          defaultChecked: true,
        }
      : undefined,
  });

  if (modalRes.button !== tryLabel) {
    return { retry: false, backend: options.currentBackend };
  }

  let savedForSession = false;
  if (ext && modalRes.checked) {
    sessionExtensionOverrides.set(ext, other);
    savedForSession = true;
  }

  await ensureBackendReadyWithoutGlobalSwitch(other);
  return { retry: true, backend: other, savedForSession };
}

/**
 * Run a shell command on the resolved backend; on failure optionally offer retry on the other
 * without modifying global `terminal.defaultExecMode`.
 */
export async function runOnBackend(
  command: string,
  options: SwitchOptions & {
    cwd?: string;
    onData?: (d: string) => void;
    backends?: TerminalBackend[];
    fileExtension?: string;
    preRunOffer?: boolean;
  } = {},
): Promise<{ exitCode: number; backend: TerminalBackend }> {
  const current = currentDefault();
  const preferred = options.preferred ?? current;
  const fallback = options.fallbackOnError === true;
  const backends = options.backends ?? [preferred, preferred === 'proot' ? 'native' : 'proot'];

  const resolved = await resolveExecBackend({
    backends: backends as TerminalBackend[],
    preferred: options.preferred,
    preRunOffer: options.preRunOffer,
    fileExtension: options.fileExtension,
    confirm: options.confirm !== false,
    title: options.title,
  });
  if (resolved.cancelled) {
    return { exitCode: 130, backend: current };
  }
  const mode = resolved.backend;

  const run = (m: TerminalBackend) =>
    taskManager.execute(
      command,
      options.cwd || '/',
      options.onData || (() => {}),
      false,
      m,
    ).result;

  let res = await run(mode);
  if (res.exitCode !== 0 && fallback) {
    const other: TerminalBackend = mode === 'proot' ? 'native' : 'proot';
    if ((backends as TerminalBackend[]).includes(other)) {
      const retryChoice = await offerFallbackOnError({
        currentBackend: mode,
        fileExtension: options.fileExtension,
        title: options.title,
      });
      if (retryChoice.retry) {
        res = await run(retryChoice.backend);
        return { exitCode: res.exitCode, backend: retryChoice.backend };
      }
    }
  }
  return { exitCode: res.exitCode, backend: mode };
}

/** Factory for extension API surface */
export function createTerminalSwitchModule(_extId?: string) {
  void _extId;
  return {
    requestBackend: requestTerminalBackend,
    resolveBackend: resolveExecBackend,
    offerFallbackOnError,
    getSessionOverride,
    setSessionOverride,
    listSessionOverrides,
    clearSessionOverride,
    clearSessionOverrides,
    run: runOnBackend,
    getDefaultBackend: currentDefault,
  };
}