// src/features/termis/components/terminal/proot/alpineUpdateService.ts
//
// Checks installed Alpine Linux (proot) version against official Alpine
// latest-stable releases, notifies the user when an upgrade is available,
// runs the upgrade (via native bridge or in-place apk branch upgrade), and
// prompts for a Terminal or App restart.

import { Capacitor } from '@capacitor/core';
import { taskManager } from '@/core/extensionAPI/tasks/taskManager';
import { useNotificationStore } from '@/store/notificationStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useOutputStore } from '@/features/termis/components/output/store/outputStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { useTerminalStore } from '../store/terminalStore';
import { NativeTerminal } from '../core/TerminalProcess';
import { alpineLatestReleasesUrl, normalizeAlpineArch, type AlpineArch } from './prootEnv';

export const ALPINE_LAST_CHECK_KEY = 'mscode.alpine.lastUpdateCheckAt';
export const ALPINE_DISMISSED_VERSION_KEY = 'mscode.alpine.dismissedVersion';
export const ALPINE_CHECK_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24 hours
const ALPINE_UPDATE_NOTIF_ID = 'alpine-stable-update';
const ALPINE_OUTPUT_CHANNEL = 'Alpine Linux Update';

export interface AlpineReleaseInfo {
  version: string;
  branch: string;
  arch: AlpineArch;
  file: string;
  url: string;
  sha256?: string;
  date?: string;
}

export interface InstalledAlpineInfo {
  installed: boolean;
  version: string | null;
  arch: AlpineArch;
}

export interface AlpineUpdateCheckResult {
  status: 'up-to-date' | 'update-available' | 'not-installed' | 'skipped' | 'error';
  installedVersion?: string;
  latest?: AlpineReleaseInfo;
  isBranchUpgrade?: boolean;
  error?: string;
}

let upgradeInFlight = false;

/** Parse numeric `major.minor[.patch]` from an Alpine release string (e.g. `3.21.3`). */
export function parseAlpineVersion(raw: string): [number, number, number] | null {
  const m = String(raw || '').trim().match(/^v?(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), m[3] !== undefined ? Number(m[3]) : 0];
}

/** Compare two Alpine version strings. Returns -1 if a < b, 0 if equal, 1 if a > b. */
export function compareAlpineVersions(a: string, b: string): number {
  const pa = parseAlpineVersion(a);
  const pb = parseAlpineVersion(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i]! < pb[i]!) return -1;
    if (pa[i]! > pb[i]!) return 1;
  }
  return 0;
}

/** Derive the Alpine repository branch (e.g. `3.21.3` -> `v3.21`). */
export function extractAlpineBranch(version: string): string {
  const p = parseAlpineVersion(version);
  return p ? `v${p[0]}.${p[1]}` : 'latest-stable';
}

/** Returns true when moving across minor/major Alpine branches (e.g. 3.20.x -> 3.21.x). */
export function isMajorMinorUpgrade(fromVersion: string, toVersion: string): boolean {
  const a = parseAlpineVersion(fromVersion);
  const b = parseAlpineVersion(toVersion);
  if (!a || !b) return false;
  return b[0] > a[0] || (b[0] === a[0] && b[1] > a[1]);
}

/**
 * Parse Alpine Linux's official `latest-releases.yaml` and return the
 * `alpine-minirootfs` release entry.
 */
export function parseAlpineLatestReleaseYaml(
  yamlText: string,
  archInput: string = 'aarch64',
): AlpineReleaseInfo | null {
  const arch = normalizeAlpineArch(archInput);
  if (!yamlText || typeof yamlText !== 'string') return null;

  // Split YAML sequence entries starting with `- ` at column 0
  const blocks = yamlText.split(/\r?\n(?=-\s+)/);
  for (const rawBlock of blocks) {
    const lines = rawBlock.split(/\r?\n/);
    const fields: Record<string, string> = {};
    for (const line of lines) {
      const cleaned = line.replace(/^\s*-\s*/, '').trim();
      if (!cleaned || cleaned.startsWith('#')) continue;
      const colonIdx = cleaned.indexOf(':');
      if (colonIdx <= 0) continue;
      const key = cleaned.slice(0, colonIdx).trim();
      const val = cleaned
        .slice(colonIdx + 1)
        .trim()
        .replace(/^['"]|['"]$/g, '');
      fields[key] = val;
    }

    const flavor = (fields.flavor || '').toLowerCase();
    const file = fields.file || '';
    if (flavor === 'alpine-minirootfs' || file.startsWith('alpine-minirootfs-')) {
      const version = fields.version || '';
      if (!parseAlpineVersion(version)) continue;
      const branch = fields.branch || extractAlpineBranch(version);
      const entryArch = normalizeAlpineArch(fields.arch || arch);
      const resolvedFile = file || `alpine-minirootfs-${version}-${entryArch}.tar.gz`;
      return {
        version,
        branch,
        arch: entryArch,
        file: resolvedFile,
        url: `https://dl-cdn.alpinelinux.org/alpine/${branch}/releases/${entryArch}/${resolvedFile}`,
        sha256: fields.sha256 || undefined,
        date: fields.date || undefined,
      };
    }
  }

  return null;
}

/**
 * Build a safe POSIX shell upgrade script for Alpine proot.
 * Backs up `/etc/apk/repositories` when moving to a newer stable branch.
 */
export function buildAlpineUpgradeCommand(
  installedVersion: string,
  target: AlpineReleaseInfo,
): string {
  const branchUpgrade = isMajorMinorUpgrade(installedVersion, target.version);
  const safeBranch = /^v\d+\.\d+$/.test(target.branch)
    ? target.branch
    : extractAlpineBranch(target.version);

  if (branchUpgrade) {
    return [
      'set -e',
      'cp /etc/apk/repositories /etc/apk/repositories.bak 2>/dev/null || true',
      `printf 'https://dl-cdn.alpinelinux.org/alpine/${safeBranch}/main\\nhttps://dl-cdn.alpinelinux.org/alpine/${safeBranch}/community\\n' > /etc/apk/repositories`,
      'apk update',
      'apk upgrade --available --no-cache',
      'cat /etc/alpine-release 2>/dev/null || true',
    ].join(' && ');
  }

  return [
    'set -e',
    'apk update',
    'apk upgrade --no-cache',
    'cat /etc/alpine-release 2>/dev/null || true',
  ].join(' && ');
}

function readStorage(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {
    /* ignore */
  }
}

function removeStorage(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {
    /* ignore */
  }
}

export async function getInstalledAlpineInfo(): Promise<InstalledAlpineInfo> {
  if (!Capacitor.isNativePlatform()) {
    return { installed: false, version: null, arch: 'aarch64' };
  }

  // 1. Prefer native plugin helper when present
  try {
    if (typeof NativeTerminal.getAlpineInfo === 'function') {
      const info = await NativeTerminal.getAlpineInfo();
      if (info && typeof info.installed === 'boolean') {
        return {
          installed: info.installed,
          version: info.version ? String(info.version).trim() : null,
          arch: normalizeAlpineArch(info.arch),
        };
      }
    }
  } catch {
    /* fall back to shell probe */
  }

  // 2. Probe /etc/alpine-release + uname -m inside Alpine proot
  try {
    let stdout = '';
    const job = taskManager.execute(
      'if [ -f /etc/alpine-release ]; then printf "%s|%s\\n" "$(cat /etc/alpine-release | tr -d "\\r\\n")" "$(uname -m)"; else echo "MISSING"; fi',
      '/',
      (chunk) => {
        stdout += chunk;
      },
      false,
      'proot',
    );
    const res = await job.result;
    if (res.exitCode !== 0) {
      return { installed: false, version: null, arch: 'aarch64' };
    }
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const matched = lines.find((l) => /^\d+\.\d+/.test(l));
    if (!matched) {
      return { installed: false, version: null, arch: 'aarch64' };
    }
    const [verPart, archPart] = matched.split('|');
    const ver = verPart?.trim() || null;
    return {
      installed: Boolean(ver && parseAlpineVersion(ver)),
      version: ver,
      arch: normalizeAlpineArch(archPart),
    };
  } catch {
    return { installed: false, version: null, arch: 'aarch64' };
  }
}

export async function fetchLatestStableAlpine(
  archInput: string = 'aarch64',
  fetcher: typeof fetch = fetch,
): Promise<AlpineReleaseInfo | null> {
  const arch = normalizeAlpineArch(archInput);
  const url = alpineLatestReleasesUrl(arch);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;

  try {
    const res = await fetcher(url, {
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching Alpine release metadata`);
    }
    const text = await res.text();
    return parseAlpineLatestReleaseYaml(text, arch);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Gracefully restarts all active Alpine (proot) terminal sessions and opens a fresh one.
 */
export async function restartAlpineTerminalSessions(): Promise<void> {
  const termStore = useTerminalStore.getState();
  const hadOpenAlpine = termStore.instances.some((i) => i.execMode === 'proot');

  await termStore.killAllOfType('proot');
  try {
    await NativeTerminal.killAllSessionsOfType?.({ execType: 'proot' });
  } catch {
    /* ignore */
  }

  if (hadOpenAlpine) {
    const ws = useExplorerStore.getState().workspacePath || '/storage/emulated/0';
    useTermisStore.getState().openTermis('terminal', 'auto');
    useTerminalStore.getState().requestSpawn('proot', {
      workingDir: ws,
      title: 'Terminal',
    });
  }
}

/**
 * Executes the Alpine Linux stable upgrade and prompts the user to restart.
 */
export async function performAlpineUpdate(
  installedVersion: string,
  target: AlpineReleaseInfo,
): Promise<boolean> {
  if (upgradeInFlight) return false;
  upgradeInFlight = true;

  const notifStore = useNotificationStore.getState();
  const outStore = useOutputStore.getState();
  outStore.createChannel(ALPINE_OUTPUT_CHANNEL);
  outStore.appendLog(
    ALPINE_OUTPUT_CHANNEL,
    `\n=== Alpine Linux Update (${installedVersion} → ${target.version}) ===\n`,
  );

  notifStore.addNotification({
    id: ALPINE_UPDATE_NOTIF_ID,
    type: 'loading',
    title: 'Updating Alpine Linux',
    source: 'Alpine Linux',
    message: `Upgrading Alpine ${installedVersion} → ${target.version} (${target.branch})…`,
    progress: 20,
  });

  try {
    let verifiedVersion = target.version;

    // 1. Prefer native rootfs upgrader if Android plugin implements it
    if (typeof NativeTerminal.upgradeProotRootfs === 'function') {
      outStore.appendLog(ALPINE_OUTPUT_CHANNEL, `Using native rootfs upgrader (${target.url})…\n`);
      notifStore.updateNotification(ALPINE_UPDATE_NOTIF_ID, {
        progress: 55,
        message: `Downloading & applying Alpine ${target.version}…`,
      });
      const res = await NativeTerminal.upgradeProotRootfs({
        version: target.version,
        branch: target.branch,
        url: target.url,
        sha256: target.sha256,
      });
      if (res?.version) verifiedVersion = String(res.version).trim();
    } else {
      // 2. Standard in-place Alpine apk stable upgrade inside proot
      const cmd = buildAlpineUpgradeCommand(installedVersion, target);
      const { requestCommandPermission } = await import('@/core/security/terminalCommandPermissionStore');
      const allowed = await requestCommandPermission(cmd, {
        source: 'installer',
        sourceLabel: 'Alpine Linux Update',
        execType: 'proot',
      });
      if (!allowed) {
        throw new Error('EACCES: Alpine Linux upgrade cancelled by user.');
      }
      outStore.appendLog(ALPINE_OUTPUT_CHANNEL, `$ ${cmd}\n`);
      notifStore.updateNotification(ALPINE_UPDATE_NOTIF_ID, {
        progress: 45,
        message: `Running apk upgrade for Alpine ${target.version}…`,
      });

      let output = '';
      const job = taskManager.execute(
        cmd,
        '/',
        (chunk) => {
          output += chunk;
          outStore.appendLog(ALPINE_OUTPUT_CHANNEL, chunk);
        },
        ALPINE_OUTPUT_CHANNEL,
        'proot',
      );
      const result = await job.result;
      if (result.exitCode !== 0) {
        throw new Error(`apk upgrade exited with code ${result.exitCode}. See Output → ${ALPINE_OUTPUT_CHANNEL}.`);
      }

      const lines = output
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => /^\d+\.\d+/.test(l));
      if (lines.length > 0) {
        verifiedVersion = lines[lines.length - 1]!;
      }
    }

    removeStorage(ALPINE_DISMISSED_VERSION_KEY);
    writeStorage(ALPINE_LAST_CHECK_KEY, String(Date.now()));
    outStore.appendLog(ALPINE_OUTPUT_CHANNEL, `Upgrade complete. Active Alpine version: ${verifiedVersion}\n`);

    notifStore.addNotification({
      id: ALPINE_UPDATE_NOTIF_ID,
      type: 'confirmation',
      title: `Alpine Linux ${verifiedVersion} Installed`,
      source: 'Alpine Linux',
      message: 'Update complete. Restart your terminal or app to start using the updated Alpine environment.',
      actions: [
        {
          label: 'Restart Terminal',
          variant: 'type2',
          onClick: () => {
            notifStore.removeNotification(ALPINE_UPDATE_NOTIF_ID);
            void restartAlpineTerminalSessions().then(() => {
              useNotificationStore.getState().addNotification({
                type: 'success',
                title: 'Alpine Terminal Restarted',
                source: 'Alpine Linux',
                message: `Now running Alpine Linux ${verifiedVersion}.`,
              });
            });
          },
        },
        {
          label: 'Restart App',
          variant: 'type1',
          onClick: () => {
            notifStore.removeNotification(ALPINE_UPDATE_NOTIF_ID);
            void useTerminalStore
              .getState()
              .killAllOfType('proot')
              .finally(() => {
                if (typeof window !== 'undefined') {
                  window.location.reload();
                }
              });
          },
        },
        {
          label: 'Later',
          variant: 'type1',
          onClick: () => {
            notifStore.removeNotification(ALPINE_UPDATE_NOTIF_ID);
          },
        },
      ],
    });
    return true;
  } catch (err: any) {
    const msg = String(err?.message || err || 'Unknown Alpine upgrade error');
    outStore.appendLog(ALPINE_OUTPUT_CHANNEL, `[ERROR] ${msg}\n`);
    notifStore.addNotification({
      id: ALPINE_UPDATE_NOTIF_ID,
      type: 'error',
      title: 'Alpine Linux Update Failed',
      source: 'Alpine Linux',
      message: msg,
    });
    return false;
  } finally {
    upgradeInFlight = false;
  }
}

export interface CheckAlpineUpdateOptions {
  /** Bypass 24h cooldown, auto-check setting, and dismissed version memory. */
  force?: boolean;
  /** Suppress notifications when already up-to-date or on network error. */
  silent?: boolean;
  /** Optional dependency injection for unit tests. */
  getInstalled?: () => Promise<InstalledAlpineInfo>;
  fetchLatest?: (arch: AlpineArch) => Promise<AlpineReleaseInfo | null>;
}

/**
 * Checks if a newer stable Alpine Linux release is available and displays an
 * interactive update notification with Update Now / Later actions.
 */
export async function checkForAlpineUpdate(
  options: CheckAlpineUpdateOptions = {},
): Promise<AlpineUpdateCheckResult> {
  const { force = false, silent = !force } = options;

  if (!force) {
    const { hasCompletedTerminalOnboarding } = await import('../onboarding/terminalOnboardingStore');
    if (!hasCompletedTerminalOnboarding()) {
      return { status: 'skipped' };
    }
    const autoCheck = useSettingsStore.getState().settings['terminal.alpine.autoCheckUpdates'];
    if (autoCheck === false) {
      return { status: 'skipped' };
    }
    const lastCheckRaw = readStorage(ALPINE_LAST_CHECK_KEY);
    const lastCheck = lastCheckRaw ? Number(lastCheckRaw) : 0;
    if (Number.isFinite(lastCheck) && lastCheck > 0 && Date.now() - lastCheck < ALPINE_CHECK_COOLDOWN_MS) {
      return { status: 'skipped' };
    }
  }

  try {
    const installed = await (options.getInstalled ? options.getInstalled() : getInstalledAlpineInfo());
    if (!installed.installed || !installed.version) {
      if (!silent) {
        useNotificationStore.getState().addNotification({
          type: 'info',
          title: 'Alpine Linux',
          source: 'Alpine Linux',
          message: Capacitor.isNativePlatform()
            ? 'Alpine Linux rootfs is not installed yet. Open an Alpine terminal first to set it up.'
            : 'Alpine Linux updates are available on Android devices.',
        });
      }
      return { status: 'not-installed' };
    }

    const latest = await (options.fetchLatest
      ? options.fetchLatest(installed.arch)
      : fetchLatestStableAlpine(installed.arch));

    writeStorage(ALPINE_LAST_CHECK_KEY, String(Date.now()));

    if (!latest) {
      throw new Error('Could not parse latest Alpine stable release info.');
    }

    const cmp = compareAlpineVersions(installed.version, latest.version);
    if (cmp >= 0) {
      if (!silent) {
        useNotificationStore.getState().addNotification({
          type: 'success',
          title: 'Alpine Linux is Up to Date',
          source: 'Alpine Linux',
          message: `Installed version ${installed.version} is already the latest stable release.`,
        });
      }
      return {
        status: 'up-to-date',
        installedVersion: installed.version,
        latest,
        isBranchUpgrade: false,
      };
    }

    const dismissed = readStorage(ALPINE_DISMISSED_VERSION_KEY);
    if (!force && dismissed === latest.version) {
      return {
        status: 'skipped',
        installedVersion: installed.version,
        latest,
        isBranchUpgrade: isMajorMinorUpgrade(installed.version, latest.version),
      };
    }

    const branchUpgrade = isMajorMinorUpgrade(installed.version, latest.version);
    const notifStore = useNotificationStore.getState();

    notifStore.addNotification({
      id: ALPINE_UPDATE_NOTIF_ID,
      type: 'confirmation',
      title: 'Alpine Linux Update Available',
      source: 'Alpine Linux',
      message:
        `Alpine Linux ${latest.version} (${latest.branch}) is available (installed: ${installed.version}). ` +
        'Update now for the latest stable packages and security fixes.',
      actions: [
        {
          label: 'Update Now',
          variant: 'type2',
          onClick: () => {
            void performAlpineUpdate(installed.version!, latest);
          },
        },
        {
          label: 'Later',
          variant: 'type1',
          onClick: () => {
            writeStorage(ALPINE_DISMISSED_VERSION_KEY, latest.version);
            notifStore.removeNotification(ALPINE_UPDATE_NOTIF_ID);
          },
        },
      ],
    });

    return {
      status: 'update-available',
      installedVersion: installed.version,
      latest,
      isBranchUpgrade: branchUpgrade,
    };
  } catch (err: any) {
    const message = String(err?.message || err || 'Failed to check Alpine Linux updates');
    if (!silent) {
      useNotificationStore.getState().addNotification({
        type: 'warning',
        title: 'Alpine Update Check Failed',
        source: 'Alpine Linux',
        message,
      });
    }
    return { status: 'error', error: message };
  }
}
