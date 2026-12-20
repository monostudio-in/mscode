// src/features/git/core/modules/gitRunner.ts

import { Capacitor }        from '@capacitor/core';
import { taskManager }          from '@/core/extensionAPI/tasks/taskManager';
import { useNotificationStore } from '@/store/notificationStore';
import { useOutputStore }       from '@/features/termis/components/output/store/outputStore';
import { useTermisStore }       from '@/features/termis/store/termisStore';
import { useSettingsStore }     from '@/features/settings/store/settingsStore';
import { NativeTerminal }       from '@/features/termis/components/terminal/core/TerminalProcess';
import { gitAccess }            from '../../gitAccess';
import { GIT_CHANNEL, logGit, openGitPanel } from './gitLogger';
import { isSharedStoragePath } from './virtualGitBridge';
import {
  DEFAULT_SHALLOW_COMMIT_DEPTH,
  buildConfigRestoreCommands,
  extractSourceGitMetadata,
  formatGitSizeBytes,
  measureDirectorySizeBytes,
  shouldPromptForLargeGit,
  type ExtractedGitConfigSummary,
  type VirtualGitMigrationMode,
} from './virtualGitMigration';
import { requestLargeGitMigrationChoice } from '../../store/virtualGitPromptStore';
import { isGitSupportedPath } from '@/features/workspace/workspacePathResolver';

export type GitExecMode = 'native' | 'proot';

/** Set of backends where `git --version` has already succeeded in this session. */
const verifiedExecModes = new Set<GitExecMode>();

/** Mutex promise tracker to prevent concurrent Git installations per backend. */
const installPromises = new Map<GitExecMode, Promise<GitExecMode>>();

/** Active background Git process registry + abort epoch for Stop button. */
let nextGitExecId = 1;
let gitAbortEpoch = 0;
const activeGitExecs = new Map<
  number,
  { visible: boolean; kill: () => void; abort: () => void }
>();

export function getGitAbortEpoch(): number {
  return gitAbortEpoch;
}

export function isGitAbortedError(err: unknown): boolean {
  const msg = String((err as any)?.message ?? err ?? '').toLowerCase();
  return msg.includes('stopped by user') || msg.includes('process killed');
}

function syncGitKillHandler(): void {
  try {
    const outputStore = useOutputStore.getState();
    const hasVisibleActive = Array.from(activeGitExecs.values()).some((entry) => entry.visible);
    if (hasVisibleActive) {
      outputStore.registerKillHandler(GIT_CHANNEL, () =>
        stopActiveGitOperations({ fromKillHandler: true }),
      );
    } else if (outputStore.killHandlers[GIT_CHANNEL]) {
      outputStore.unregisterKillHandler(GIT_CHANNEL);
    }
  } catch {
    /* ignore if store unavailable */
  }
}

export function stopActiveGitOperations(opts?: { fromKillHandler?: boolean }): void {
  gitAbortEpoch += 1;
  const entries = Array.from(activeGitExecs.values());
  activeGitExecs.clear();

  for (const entry of entries) {
    try { entry.kill(); } catch { /* ignore */ }
    try { entry.abort(); } catch { /* ignore */ }
  }

  try {
    const outputStore = useOutputStore.getState();
    if (outputStore.killHandlers[GIT_CHANNEL]) {
      outputStore.unregisterKillHandler(GIT_CHANNEL);
    }
    if (!opts?.fromKillHandler) {
      outputStore.appendLog(GIT_CHANNEL, '[Stopped] Git operation stopped by user.');
    }
  } catch {
    /* ignore */
  }

  try {
    const notifStore = useNotificationStore.getState();
    for (const n of notifStore.notifications) {
      if (n.type === 'loading' && n.source?.toLowerCase().includes('git')) {
        notifStore.removeNotification(n.id);
      }
    }
  } catch {
    /* ignore */
  }

  void import('../../store/gitStore')
    .then(({ useGitStore }) => {
      useGitStore.setState({ isLoading: false });
    })
    .catch(() => {});
}

/**
 * App-private store for --separate-git-dir (fallback when sdcard blocks .git).
 * NOT /root — missing on unrooted Android.
 */
export const GIT_REPOS_BASE = '/data/data/com.editor.mscode/files/.mscode_git_repos';

/** Workspaces where the user already approved virtual-git. */
const virtualApproved = new Set<string>();

/** Workspaces where the user declined virtual-git (don't spam). */
const virtualDeclined = new Set<string>();

/** Workspaces where core.worktree + virtual exclude sync has started/completed this session. */
const syncedWorktreePromises = new Map<string, Promise<void>>();

export function isSharedStorage(path: string): boolean {
  return isSharedStoragePath(path);
}

function isPermissionError(msg: string): boolean {
  const m = (msg || '').toLowerCase();
  // Execution / SSH auth / remote HTTP denial are NOT local .git shared-storage write failures
  if (
    m.includes('cannot exec') ||
    m.includes('cannot spawn') ||
    m.includes('remote-https') ||
    m.includes('remote-http') ||
    m.includes('publickey') ||
    m.includes('permission to ')
  ) {
    return false;
  }
  // Only hard write failures — do NOT treat generic git errors as permission
  return (
    m.includes('permission denied') ||
    m.includes('operation not permitted') ||
    m.includes('read-only file system') ||
    m.includes('read only file system') ||
    (m.includes('unable to write') && m.includes('.git')) ||
    (m.includes('cannot mkdir') && m.includes('.git'))
  );
}

export function gitExecMode(): GitExecMode {
  try {
    const mode = useSettingsStore.getState().settings?.['terminal.defaultExecMode'];
    return mode === 'native' ? 'native' : 'proot';
  } catch {
    return 'proot';
  }
}

function getActiveGitExecMode(): GitExecMode {
  return gitExecMode();
}

/**
 * Passive non-intrusive check for whether Git is already available in the
 * user's currently selected terminal backend (`proot` Alpine or `native`).
 * Never triggers installation, never opens Output/Terminal, and NEVER switches backends.
 */
export async function isGitReadyPassive(): Promise<boolean> {
  const preferred = gitExecMode();
  if (verifiedExecModes.has(preferred)) return true;

  try {
    if (preferred === 'proot' && Capacitor.isNativePlatform()) {
      const setup = await NativeTerminal.checkSetup?.().catch(() => null);
      if (setup && setup.isReady === false) {
        return false;
      }
    }

    const check = taskManager.execute('git --version', '/', () => {}, false, preferred);
    const res = await check.result;
    if (res.exitCode === 0) {
      verifiedExecModes.add(preferred);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Runs a lightweight read-only git command without triggering installation or UI panels.
 * Returns `{ exitCode, output }`. Always respects the user's selected terminal mode.
 */
export async function runPassive(
  command: string,
  cwd: string,
): Promise<{ exitCode: number; output: string }> {
  if (cwd && cwd !== '/' && !isGitSupportedPath(cwd)) {
    return { exitCode: 128, output: 'Git is not available for Termux/SAF storage URIs.' };
  }
  const preferred = gitExecMode();
  const safeCwd = getSafeCwd(cwd);
  let output = '';
  try {
    const virtualGitDir = await resolveVirtualGitDirForRun(safeCwd, command);
    const gitPrefix = virtualGitDir
      ? `git --git-dir=${shellQuote(virtualGitDir)} --work-tree=${shellQuote(safeCwd)} -c safe.directory="*"`
      : `git -c safe.directory="*"`;
    const res = await taskManager.execute(
      `${gitPrefix} ${command}`,
      safeCwd,
      (data) => {
        output += data;
      },
      false,
      preferred,
    ).result;
    const clean = output
      .split('\n')
      .filter((l) => !l.startsWith('warning:'))
      .join('\n')
      .trimEnd();
    return { exitCode: res.exitCode, output: clean };
  } catch (e: any) {
    return { exitCode: 1, output: e?.message || '' };
  }
}

async function ensurePreferredTerminalReady(preferred: GitExecMode): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const notif = useNotificationStore.getState();

  if (preferred === 'proot') {
    const setup = await NativeTerminal.checkSetup?.().catch(() => null);
    const needsSetup = setup ? !setup.isReady : false;
    if (!needsSetup) {
      // Ensure Alpine proot rootfs specifically exists
      try {
        await NativeTerminal.ensureProotRootfs?.({});
      } catch {
        // Proceed to check/install below
      }
      return;
    }

    const setupNotifId = notif.addNotification({
      type: 'loading',
      title: 'Alpine Linux Setup',
      source: 'Git',
      message: 'Alpine Linux is not installed yet. Setting up Alpine rootfs before installing Git…',
    });

    try {
      await NativeTerminal.initSetup?.();
      await NativeTerminal.ensureProotRootfs?.({});
      notif.removeNotification(setupNotifId);
      notif.addNotification({
        type: 'success',
        title: 'Alpine Linux Ready',
        source: 'Git',
        message: 'Alpine Linux setup finished. Continuing Git setup…',
      });
    } catch {
      notif.removeNotification(setupNotifId);
      // Open Alpine terminal so user can see/complete setup — NEVER switch to native
      useTermisStore.getState().setActiveView('terminal');
      notif.addNotification({
        type: 'info',
        title: 'Alpine Linux Required',
        source: 'Git',
        message: 'Alpine Linux terminal needs setup before Git can run. Complete setup in Terminal and retry.',
      });
      throw new Error('Alpine Linux terminal setup required');
    }
  } else {
    const setup = await NativeTerminal.checkSetup?.().catch(() => null);
    if (setup && !setup.isReady) {
      const setupNotifId = notif.addNotification({
        type: 'loading',
        title: 'Terminal Setup',
        source: 'Git',
        message: 'Preparing native Android terminal environment…',
      });
      try {
        await NativeTerminal.initSetup?.();
        notif.removeNotification(setupNotifId);
      } catch {
        notif.removeNotification(setupNotifId);
        useTermisStore.getState().setActiveView('terminal');
        throw new Error('Native terminal setup required');
      }
    }
  }
}

async function ensureGitInstalled(): Promise<GitExecMode> {
  const preferred = gitExecMode();
  if (verifiedExecModes.has(preferred)) return preferred;

  const inflight = installPromises.get(preferred);
  if (inflight) return inflight;

  const promise = (async () => {
    const notif = useNotificationStore.getState();
    let loadingId: string | null = null;
    try {
      // 1. Check the user-selected backend ONLY (never switch Alpine -> native or vice versa)
      const primaryCheck = taskManager.execute('git --version', '/', () => {}, false, preferred);
      const primaryRes = await primaryCheck.result;
      if (primaryRes.exitCode === 0) {
        verifiedExecModes.add(preferred);
        return preferred;
      }

      // 2. Make sure the selected terminal backend itself is installed (e.g., Alpine rootfs)
      await ensurePreferredTerminalReady(preferred);

      // Re-check in case rootfs setup already included git
      const postSetupCheck = taskManager.execute('git --version', '/', () => {}, false, preferred);
      const postSetupRes = await postSetupCheck.result;
      if (postSetupRes.exitCode === 0) {
        verifiedExecModes.add(preferred);
        return preferred;
      }

      // 3. Install Git strictly inside the selected backend
      loadingId = notif.addNotification({
        type: 'loading',
        title: 'Git Setup',
        source: 'Git',
        message:
          preferred === 'proot'
            ? 'Installing Git in Alpine Linux terminal…'
            : 'Installing Git in Android (native) terminal…',
      });

      const outStore = useOutputStore.getState();
      outStore.createChannel('Git Setup');
      outStore.setActiveChannel('Git Setup');

      let installedOk = false;

      if (
        preferred === 'native' &&
        Capacitor.isNativePlatform() &&
        typeof NativeTerminal.pkgInstall === 'function'
      ) {
        outStore.appendLog('Git Setup', '> NativeTerminal.pkgInstall({ packages: ["git"] })\n');
        try {
          const pkgRes = await NativeTerminal.pkgInstall({ packages: ['git'] });
          if (pkgRes?.summary) {
            outStore.appendLog('Git Setup', `${pkgRes.summary}\n`);
          }
          const verify = taskManager.execute(
            '[ -f "$PREFIX/bin/git" ] && git --version',
            '/',
            () => {},
            'Git Setup',
            'native',
          );
          const verifyRes = await verify.result;
          installedOk = verifyRes.exitCode === 0;
        } catch (nativeInstallErr: any) {
          outStore.appendLog(
            'Git Setup',
            `[pkgInstall] ${nativeInstallErr?.message || String(nativeInstallErr)}\n`,
          );
          installedOk = false;
        }
      } else {
        const installCmd =
          preferred === 'proot'
            ? 'apk update || true; apk add --no-cache git ca-certificates && command -v git && git --version'
            : 'pkg install -y git && [ -f "$PREFIX/bin/git" ] && git --version';

        const install = taskManager.execute(
          installCmd,
          '/',
          () => {},
          'Git Setup',
          preferred,
        );

        const { exitCode: code } = await install.result;
        installedOk = code === 0;
      }

      if (loadingId) {
        notif.removeNotification(loadingId);
        loadingId = null;
      }

      if (installedOk) {
        verifiedExecModes.add(preferred);
        notif.addNotification({
          type: 'success',
          title: 'Git Setup',
          source: 'Git',
          message:
            preferred === 'proot'
              ? 'Git installed successfully in Alpine Linux!'
              : 'Git installed successfully in native terminal!',
        });
        return preferred;
      }

      verifiedExecModes.delete(preferred);
      const modeLabel = preferred === 'proot' ? 'Alpine Linux' : 'native';
      notif.addNotification({
        type: 'error',
        title: 'Git Setup Failed',
        source: 'Git',
        message: `Could not install Git in ${modeLabel} terminal. Check the "Git Setup" Output channel or run setup in Terminal.`,
      });
      throw new Error(`Git is not installed in ${modeLabel} terminal`);
    } catch (e) {
      if (loadingId) {
        notif.removeNotification(loadingId);
        loadingId = null;
      }
      throw e;
    } finally {
      installPromises.delete(preferred);
    }
  })();

  installPromises.set(preferred, promise);
  return promise;
}

/**
 * Single-quote wraps an argument safely for POSIX shells (`sh -c`).
 * Prevents command substitution (`$(...)`), backtick expansion, globbing, and word splitting.
 */
export function shellQuote(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export function getSafeCwd(cwd: string): string {
  return cwd.startsWith('/storage/emulated/0')
    ? cwd
    : cwd.replace('/sdcard', '/storage/emulated/0');
}

export async function runShellOutput(command: string, cwd = '/'): Promise<{ exitCode: number; output: string }> {
  if (cwd && cwd !== '/' && !isGitSupportedPath(cwd)) {
    return { exitCode: 128, output: 'Shell commands are not available for Termux/SAF storage URIs.' };
  }
  let output = '';
  const safeCwd = cwd === '/' ? '/' : getSafeCwd(cwd);
  const execMode = getActiveGitExecMode();
  const res = await taskManager.execute(command, safeCwd, (data) => {
    output += data;
  }, false, execMode).result;
  return { exitCode: res.exitCode, output };
}

/**
 * Runs an operation with a patch payload written safely into a temporary file,
 * guaranteeing removal in `finally`. Avoids inline CLI string injection & length limits.
 */
export async function withTempPatchFile<T>(
  patchContent: string,
  fn: (tempFilePath: string) => Promise<T>,
): Promise<T> {
  const execMode = getActiveGitExecMode();
  const tmpDir = execMode === 'native' ? '/data/data/com.editor.mscode/files/tmp' : '/tmp';
  const tmpPath = `${tmpDir}/.mscode_git_${Date.now()}_${Math.random().toString(36).slice(2, 10)}.patch`;
  const writeCmd = `mkdir -p ${shellQuote(tmpDir)} && printf '%s' ${shellQuote(patchContent)} > ${shellQuote(tmpPath)}`;
  const { exitCode, output } = await runShellOutput(writeCmd, '/');
  if (exitCode !== 0) {
    throw new Error(output.trim() || `Failed to create temporary patch file (exit ${exitCode})`);
  }
  try {
    return await fn(tmpPath);
  } finally {
    await runShellOutput(`rm -f ${shellQuote(tmpPath)}`, '/').catch(() => {});
  }
}

// ─── Virtual Git (opt-in fallback) ───────────────────────────────────────────

function getMscodePointerPath(safeCwd: string): string {
  const clean = safeCwd.replace(/\/+$/, '');
  return `${clean}/.mscode/.git`;
}

/**
 * Reads an existing gitdir pointer file (`.mscode/.git` or legacy `.git`).
 */
async function readValidVirtualGitDir(gitFilePath: string): Promise<{ isFile: boolean; targetPath: string; targetExists: boolean } | null> {
  const { exitCode: fileCheckExit, output: typeOut } = await runShellOutput(
    `if [ -d ${shellQuote(gitFilePath)} ]; then echo "dir"; elif [ -f ${shellQuote(gitFilePath)} ]; then echo "file"; else echo "none"; fi`,
  );
  if (fileCheckExit !== 0) return null;

  const kind = typeOut.trim();
  if (kind !== 'file') return null;

  const { exitCode: catExit, output: contentOut } = await runShellOutput(`cat ${shellQuote(gitFilePath)}`);
  if (catExit !== 0) return null;

  const line = contentOut
    .split(/\r?\n/)
    .map(l => l.trim())
    .find(l => l.startsWith('gitdir:'));
  if (!line) return { isFile: true, targetPath: '', targetExists: false };

  const targetPath = line.slice('gitdir:'.length).trim();
  if (!targetPath) return { isFile: true, targetPath: '', targetExists: false };

  const { exitCode: targetExit, output: targetExistsOut } = await runShellOutput(
    `[ -d ${shellQuote(targetPath)} ] && echo "yes" || echo "no"`,
  );
  if (targetExit !== 0) {
    return { isFile: true, targetPath, targetExists: true };
  }

  return {
    isFile: true,
    targetPath,
    targetExists: targetExistsOut.trim() === 'yes',
  };
}

/**
 * Ensures `.mscode/.git` holds any legacy root `.git` virtual pointer file on shared storage,
 * removes broken links cleanly, and returns the active virtual `targetPath` if present.
 */
async function ensureRepoCoreWorktreeSynced(targetGitDir: string, safeWorktree: string): Promise<void> {
  const cleanWorktree = safeWorktree.replace(/\/+$/, '');
  const pairKey = `${targetGitDir}::${cleanWorktree}`;
  const existing = syncedWorktreePromises.get(pairKey);
  if (existing) return existing;

  const syncPromise = (async () => {
    try {
      const curRes = await runShellOutput(
        `git -c safe.directory="*" --git-dir=${shellQuote(targetGitDir)} config --local --get core.worktree 2>/dev/null`,
        '/',
      );
      const currentWorktree = curRes.exitCode === 0 ? curRes.output.trim().replace(/\/+$/, '') : '';
      if (currentWorktree !== cleanWorktree) {
        await runShellOutput(
          `git -c safe.directory="*" --git-dir=${shellQuote(targetGitDir)} config core.worktree ${shellQuote(cleanWorktree)}`,
          '/',
        ).catch(() => {});
      }
      await ensureVirtualExclude(targetGitDir);
    } catch {
      /* non-fatal */
    }
  })();

  syncedWorktreePromises.set(pairKey, syncPromise);
  return syncPromise;
}

export async function migrateRootVirtualPointerToMscode(cwd: string): Promise<string | null> {
  const safeCwd = getSafeCwd(cwd);
  if (!isSharedStorage(safeCwd)) return null;

  const mscodeDir = `${safeCwd.replace(/\/+$/, '')}/.mscode`;
  const mscodePointerPath = getMscodePointerPath(safeCwd);
  const legacyRootFilePath = `${safeCwd.replace(/\/+$/, '')}/.git`;

  const mscodeVirtual = await readValidVirtualGitDir(mscodePointerPath);
  if (mscodeVirtual) {
    if (mscodeVirtual.targetPath && mscodeVirtual.targetExists) {
      virtualApproved.add(cwd);
      await ensureRepoCoreWorktreeSynced(mscodeVirtual.targetPath, safeCwd);
      return mscodeVirtual.targetPath;
    }
    if (mscodeVirtual.targetPath && !mscodeVirtual.targetExists) {
      await runShellOutput(`rm -f ${shellQuote(mscodePointerPath)}`);
      logGit('Virtual Git', `Removed broken virtual link → ${mscodeVirtual.targetPath}`);
      virtualApproved.delete(cwd);
    }
  }

  // Auto-migrate legacy root `.git` file (never a real `.git/` directory) into `.mscode/.git`
  const legacyVirtual = await readValidVirtualGitDir(legacyRootFilePath);
  if (legacyVirtual && legacyVirtual.targetPath) {
    if (!legacyVirtual.targetExists) {
      await runShellOutput(`rm -f ${shellQuote(legacyRootFilePath)}`);
      logGit('Virtual Git', `Removed broken legacy virtual link → ${legacyVirtual.targetPath}`);
      virtualApproved.delete(cwd);
      return null;
    }
    await runShellOutput(
      `mkdir -p ${shellQuote(mscodeDir)} && printf 'gitdir: %s\n' ${shellQuote(legacyVirtual.targetPath)} > ${shellQuote(mscodePointerPath)} && rm -f ${shellQuote(legacyRootFilePath)}`,
    );
    await ensureRepoCoreWorktreeSynced(legacyVirtual.targetPath, safeCwd);
    virtualApproved.add(cwd);
    logGit('Virtual Git', `Migrated virtual pointer .git → .mscode/.git`);
    return legacyVirtual.targetPath;
  }

  return null;
}

export function buildVirtualExcludeShellScript(gitDirPath: string): string {
  const infoDir = shellQuote(`${gitDirPath}/info`);
  const excludeFile = shellQuote(`${gitDirPath}/info/exclude`);
  return [
    `mkdir -p ${infoDir}`,
    `touch ${excludeFile}`,
    `(grep -qxF '.mscode/' ${excludeFile} || printf '\\n.mscode/\\n' >> ${excludeFile})`,
  ].join(' && ');
}

async function ensureVirtualExclude(gitDirPath: string): Promise<void> {
  await runShellOutput(buildVirtualExcludeShellScript(gitDirPath)).catch(() => {});
}

export async function resolveVirtualGitDirForRun(safeCwd: string, command: string): Promise<string | null> {
  if (!safeCwd || safeCwd === '/' || !isSharedStorage(safeCwd)) return null;
  if (/^\s*(?:-c\s+\S+\s+)*(?:init|clone)\b/.test(command)) return null;
  return migrateRootVirtualPointerToMscode(safeCwd);
}

async function validateVirtualGitLinks(cwd: string): Promise<string | null> {
  return migrateRootVirtualPointerToMscode(cwd);
}

/**
 * Ask user (notification actions) whether to use virtual gitdir on app storage.
 * Returns true if user taps "Use Virtual Git".
 */
export function askVirtualGitConsent(cwd: string, reason?: string): Promise<boolean> {
  if (!isSharedStorage(cwd)) return Promise.resolve(false);
  if (virtualApproved.has(cwd)) return Promise.resolve(true);
  if (virtualDeclined.has(cwd)) return Promise.resolve(false);

  return new Promise((resolve) => {
    const notif = useNotificationStore.getState();
    const id = notif.addNotification({
      type: 'confirmation',
      title: 'Storage Permission',
      source: 'Git',
      message:
        reason ||
        'Git cannot write .git on this shared storage path. Use a virtual git directory inside app storage instead?',
      actions: [
        {
          label: 'Use Virtual Git',
          variant: 'type1',
          onClick: () => {
            notif.removeNotification(id);
            virtualApproved.add(cwd);
            virtualDeclined.delete(cwd);
            resolve(true);
          },
        },
        {
          label: 'Not Now',
          variant: 'type2',
          onClick: () => {
            notif.removeNotification(id);
            virtualDeclined.add(cwd);
            resolve(false);
          },
        },
      ],
    });
  });
}

export interface EnableVirtualGitOptions {
  initBranch?: string;
  migrationMode?: VirtualGitMigrationMode;
  shallowDepth?: number;
  removeOriginal?: boolean;
}

async function initEmptyVirtualRepoDir(
  linuxRepoPath: string,
  safeCwd: string,
  branch: string,
): Promise<void> {
  let initRes = await runShellOutput(
    `git -c safe.directory="*" init --bare -b ${shellQuote(branch)} ${shellQuote(linuxRepoPath)}`,
    safeCwd,
  );
  if (initRes.exitCode !== 0) {
    await runShellOutput(`rm -rf ${shellQuote(linuxRepoPath)}`).catch(() => {});
    initRes = await runShellOutput(
      `git -c safe.directory="*" init --bare ${shellQuote(linuxRepoPath)}`,
      safeCwd,
    );
    if (initRes.exitCode !== 0) {
      throw new Error(initRes.output.trim() || `Virtual git init failed (exit ${initRes.exitCode})`);
    }
    await runShellOutput(
      `git -c safe.directory="*" --git-dir=${shellQuote(linuxRepoPath)} symbolic-ref HEAD ${shellQuote(`refs/heads/${branch}`)}`,
      safeCwd,
    );
  }
}

async function applyRestoredMetadataToVirtualRepo(
  linuxRepoPath: string,
  safeCwd: string,
  rootGitPath: string | null,
  summary: ExtractedGitConfigSummary,
): Promise<void> {
  const cmds = buildConfigRestoreCommands(linuxRepoPath, summary, safeCwd);
  for (const cmd of cmds) {
    await runShellOutput(cmd, safeCwd).catch(() => {});
  }
  if (rootGitPath) {
    const excludeSrc = `${rootGitPath}/info/exclude`;
    const excludeDst = `${linuxRepoPath}/info/exclude`;
    await runShellOutput(
      `[ -f ${shellQuote(excludeSrc)} ] && mkdir -p ${shellQuote(`${linuxRepoPath}/info`)} && cp -f ${shellQuote(excludeSrc)} ${shellQuote(excludeDst)} || true`,
      '/',
    ).catch(() => {});
  }
  await ensureVirtualExclude(linuxRepoPath);
}

async function writeMscodePointer(mscodePointerPath: string, linuxRepoPath: string): Promise<void> {
  const ptrRes = await runShellOutput(
    `printf 'gitdir: %s\n' ${shellQuote(linuxRepoPath)} > ${shellQuote(mscodePointerPath)}`,
  );
  if (ptrRes.exitCode !== 0) {
    throw new Error(ptrRes.output.trim() || 'Failed to write .mscode/.git pointer file');
  }
}

/**
 * Migrate real .git directory → filesDir/.mscode_git_repos + `.mscode/.git` pointer,
 * or create a virtual separate-git-dir repo cleanly without leaving a `.git` file at workspace root.
 * When `.git` exceeds 50 MB, prompts the user to choose Fresh, Last N commits, or Full history.
 */
export async function enableVirtualGit(cwd: string, opts?: EnableVirtualGitOptions): Promise<string> {
  if (!isSharedStorage(cwd)) {
    throw new Error('Virtual Git is only used on shared/external storage where .git writes are restricted.');
  }

  await ensureGitInstalled();
  const safeCwd = getSafeCwd(cwd).replace(/\/+$/, '');
  const mscodeDir = `${safeCwd}/.mscode`;
  const mscodePointerPath = getMscodePointerPath(safeCwd);
  const rootGitPath = `${safeCwd}/.git`;

  // Guard: if `.mscode/.git` (or auto-migrated legacy `.git`) is already valid, keep existing history
  const existingTarget = await migrateRootVirtualPointerToMscode(safeCwd);
  if (existingTarget) {
    virtualApproved.add(cwd);
    return existingTarget;
  }

  const uniqueHash = `repo_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const linuxRepoPath = `${GIT_REPOS_BASE}/${uniqueHash}`;

  const mkdirRes = await runShellOutput(
    `mkdir -p ${shellQuote(GIT_REPOS_BASE)} && mkdir -p ${shellQuote(mscodeDir)}`,
  );
  if (mkdirRes.exitCode !== 0) {
    throw new Error(mkdirRes.output.trim() || `Failed to create virtual git base directory ${GIT_REPOS_BASE}`);
  }

  const { exitCode: dirCheckExit, output: isDirOut } = await runShellOutput(
    `[ -d ${shellQuote(rootGitPath)} ] && echo "dir" || echo "no"`,
  );
  if (dirCheckExit !== 0) {
    throw new Error(isDirOut.trim() || 'Failed to inspect .git state');
  }

  if (isDirOut.trim() === 'dir') {
    const sizeBytes = await measureDirectorySizeBytes(rootGitPath, runShellOutput);
    const summary = await extractSourceGitMetadata(rootGitPath, runShellOutput);
    const activeBranch = summary.branch || opts?.initBranch || 'main';

    let mode: VirtualGitMigrationMode = opts?.migrationMode ?? 'full';
    let shallowDepth = opts?.shallowDepth ?? DEFAULT_SHALLOW_COMMIT_DEPTH;
    let removeOriginal = opts?.removeOriginal !== false;

    if (!opts?.migrationMode && shouldPromptForLargeGit(sizeBytes)) {
      const decision = await requestLargeGitMigrationChoice({
        workspacePath: safeCwd,
        rootGitPath,
        sizeBytes,
        summary,
      });
      if (!decision) {
        throw new Error('Cancelled .git migration to virtual storage.');
      }
      mode = decision.mode;
      shallowDepth = Math.max(1, decision.depth || DEFAULT_SHALLOW_COMMIT_DEPTH);
      removeOriginal = decision.removeOriginal;
    }

    const notif = useNotificationStore.getState();
    const loadingId = notif.addNotification({
      type: 'loading',
      title: 'Migrating Git Storage',
      source: 'Git',
      message:
        mode === 'fresh'
          ? 'Creating fresh virtual repository with existing remotes & config…'
          : mode === 'lastN'
            ? `Importing last ${shallowDepth} commits into virtual repository…`
            : `Copying full repository (${formatGitSizeBytes(sizeBytes)}) to virtual storage…`,
    });

    const finalizeFresh = async (keepOriginal: boolean) => {
      await initEmptyVirtualRepoDir(linuxRepoPath, safeCwd, activeBranch);
      await applyRestoredMetadataToVirtualRepo(linuxRepoPath, safeCwd, rootGitPath, summary);
      await writeMscodePointer(mscodePointerPath, linuxRepoPath);
      if (!keepOriginal) {
        await runShellOutput(`rm -rf ${shellQuote(rootGitPath)}`).catch(() => {});
      }
      logGit(
        'Virtual Git',
        `Initialized Fresh virtual repo (${activeBranch}, ${summary.remotes.length} remote(s)) → ${linuxRepoPath}`,
      );
    };

    try {
      if (mode === 'fresh') {
        await finalizeFresh(!removeOriginal);
      } else if (mode === 'lastN') {
        try {
          await initEmptyVirtualRepoDir(linuxRepoPath, safeCwd, activeBranch);
          await applyRestoredMetadataToVirtualRepo(linuxRepoPath, safeCwd, rootGitPath, summary);

          const fileUrl = `file://${rootGitPath}`;
          let fetchRes = await runShellOutput(
            `git -c safe.directory="*" --git-dir=${shellQuote(linuxRepoPath)} fetch --no-tags --depth=${shallowDepth} ${shellQuote(fileUrl)} "refs/heads/*:refs/heads/*"`,
            safeCwd,
          );
          if (fetchRes.exitCode !== 0) {
            fetchRes = await runShellOutput(
              `git -c safe.directory="*" --git-dir=${shellQuote(linuxRepoPath)} fetch --no-tags --depth=${shallowDepth} ${shellQuote(fileUrl)} ${shellQuote(`refs/heads/${activeBranch}:refs/heads/${activeBranch}`)}`,
              safeCwd,
            );
          }
          if (fetchRes.exitCode !== 0) {
            throw new Error(fetchRes.output.trim() || `Shallow local fetch failed (exit ${fetchRes.exitCode})`);
          }

          await runShellOutput(
            `git -c safe.directory="*" --git-dir=${shellQuote(linuxRepoPath)} symbolic-ref HEAD ${shellQuote(`refs/heads/${activeBranch}`)}`,
            safeCwd,
          ).catch(() => {});
          await runShellOutput(
            `git -c safe.directory="*" --git-dir=${shellQuote(linuxRepoPath)} --work-tree=${shellQuote(safeCwd)} read-tree HEAD`,
            safeCwd,
          ).catch(() => {});
          // Ensure configured remote URLs aren't overwritten by local fetch
          await applyRestoredMetadataToVirtualRepo(linuxRepoPath, safeCwd, rootGitPath, summary);
          await writeMscodePointer(mscodePointerPath, linuxRepoPath);
          if (removeOriginal) {
            await runShellOutput(`rm -rf ${shellQuote(rootGitPath)}`).catch(() => {});
          }
          logGit('Virtual Git', `Shallow-migrated last ${shallowDepth} commits → .mscode/.git (${linuxRepoPath})`);
        } catch (shallowErr: any) {
          await runShellOutput(`rm -rf ${shellQuote(linuxRepoPath)}`).catch(() => {});
          logGit(
            'Virtual Git',
            `Shallow import failed (${shallowErr?.message || 'error'}); falling back to Fresh without deleting original .git`,
          );
          await finalizeFresh(true);
          notif.addNotification({
            type: 'info',
            title: 'Fallback to Fresh Repository',
            source: 'Git',
            message:
              'Shallow import failed; created a Fresh virtual repo with your remotes & config. Original .git was kept untouched.',
          });
        }
      } else {
        // Full copy: copy first, verify repo integrity, and ONLY delete original .git afterwards.
        const copyRes = await runShellOutput(`cp -a ${shellQuote(rootGitPath)} ${shellQuote(linuxRepoPath)}`);
        const verifyRes =
          copyRes.exitCode === 0
            ? await runShellOutput(
                `git -c safe.directory="*" --git-dir=${shellQuote(linuxRepoPath)} rev-parse --git-dir`,
                safeCwd,
              )
            : { exitCode: 1, output: '' };

        if (copyRes.exitCode !== 0 || verifyRes.exitCode !== 0) {
          await runShellOutput(`rm -rf ${shellQuote(linuxRepoPath)}`).catch(() => {});
          logGit(
            'Virtual Git',
            `Full copy failed (${copyRes.output.trim() || verifyRes.output.trim() || 'I/O error'}); falling back to Fresh without deleting original .git`,
          );
          await finalizeFresh(true);
          notif.addNotification({
            type: 'warning',
            title: 'Full Copy Failed — Using Fresh Virtual Repo',
            source: 'Git',
            message:
              'Full .git copy did not finish (storage may be full). Created a Fresh virtual repo with your remotes & config and kept the original .git folder intact.',
          });
        } else {
          await writeMscodePointer(mscodePointerPath, linuxRepoPath);
          await runShellOutput(
            `git -c safe.directory="*" --git-dir=${shellQuote(linuxRepoPath)} config core.worktree ${shellQuote(safeCwd)}`,
          ).catch(() => {});
          await ensureVirtualExclude(linuxRepoPath);
          if (removeOriginal) {
            await runShellOutput(`rm -rf ${shellQuote(rootGitPath)}`).catch(() => {});
          }
          logGit('Virtual Git', `Migrated full .git (${formatGitSizeBytes(sizeBytes)}) → .mscode/.git (${linuxRepoPath})`);
        }
      }
    } finally {
      notif.removeNotification(loadingId);
    }
  } else {
    const branch = opts?.initBranch || 'main';
    await initEmptyVirtualRepoDir(linuxRepoPath, safeCwd, branch);
    await runShellOutput(
      `git -c safe.directory="*" --git-dir=${shellQuote(linuxRepoPath)} config core.bare false && git -c safe.directory="*" --git-dir=${shellQuote(linuxRepoPath)} config core.worktree ${shellQuote(safeCwd)}`,
      safeCwd,
    );
    await writeMscodePointer(mscodePointerPath, linuxRepoPath);
    await ensureVirtualExclude(linuxRepoPath);
    logGit('Virtual Git', `Init virtual repo in .mscode/.git → ${linuxRepoPath}`);
  }

  virtualApproved.add(cwd);
  return linuxRepoPath;
}

/**
 * Allows migrating an existing `.git` folder on shared storage directly from commands/menus.
 */
export async function migrateWorkspaceGitToVirtual(cwd: string): Promise<string> {
  return enableVirtualGit(cwd);
}

async function handleBrokenRepoRecovery(cwd: string, failedCommand: string, hideLog: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const notif = useNotificationStore.getState();

    const warningId = notif.addNotification({
      type: 'confirmation', title: 'Repository Error', source: 'Git',
      message: 'The repository link is broken or corrupted.',
      actions: [
        {
          label: 'Force Re-Initialize', variant: 'type1',
          onClick: async () => {
            notif.removeNotification(warningId);
            const loadingId = notif.addNotification({
              type: 'loading', title: 'Repairing...', source: 'Git',
              message: 'Re-initializing repository link...',
            });
            try {
              await enableVirtualGit(cwd);
              const result = await run(failedCommand, cwd, hideLog);
              notif.removeNotification(loadingId);
              notif.addNotification({
                type: 'success', title: 'Repaired', source: 'Git',
                message: 'Repository linked successfully!',
              });
              resolve(result);
            } catch (e: any) {
              notif.removeNotification(loadingId);
              notif.addNotification({
                type: 'error', title: 'Repair Failed', source: 'Git', message: e.message,
              });
              reject(e);
            }
          },
        },
        {
          label: 'Cancel', variant: 'type2',
          onClick: () => {
            notif.removeNotification(warningId);
            reject(new Error('fatal: not a git repository'));
          },
        },
      ],
    });
  });
}

async function handlePermissionWithVirtualOffer(
  cwd: string,
  failedCommand: string,
  hideLog: boolean,
  errMessage: string,
): Promise<string> {
  if (!isSharedStorage(cwd)) {
    throw new Error(errMessage);
  }

  const safeCwd = getSafeCwd(cwd);
  const existingVirtual = await readValidVirtualGitDir(getMscodePointerPath(safeCwd));
  if (existingVirtual && existingVirtual.targetPath && existingVirtual.targetExists) {
    throw new Error(errMessage);
  }

  const ok = await askVirtualGitConsent(
    cwd,
    'Permission denied writing Git data on shared storage. Use a virtual git directory in app storage?',
  );
  if (!ok) {
    throw new Error(errMessage + '\n(Virtual Git declined by user)');
  }

  await enableVirtualGit(cwd);
  return run(failedCommand, cwd, hideLog, false);
}

// ─── Main Execution Ops ─────────────────────────────────────────────────────

export async function run(
  command: string,
  cwd: string,
  hideLog = false,
  allowVirtualRetry = true,
): Promise<string> {
  if (cwd && cwd !== '/' && !isGitSupportedPath(cwd)) {
    throw new Error('Git is not available directly on Termux/SAF storage folders. Open a folder on device or app storage instead.');
  }
  const myEpoch = gitAbortEpoch;
  const execMode = await ensureGitInstalled();
  if (myEpoch !== gitAbortEpoch) {
    throw new Error('Git operation stopped by user.');
  }
  const activeVirtualGitDir = await validateVirtualGitLinks(cwd);
  if (myEpoch !== gitAbortEpoch) {
    throw new Error('Git operation stopped by user.');
  }

  const safeCwd = cwd.startsWith('/storage/emulated/0')
    ? cwd
    : cwd.replace('/sdcard', '/storage/emulated/0');
  const isInitOrClone = /^\s*(?:-c\s+\S+\s+)*(?:init|clone)\b/.test(command);
  const virtualArgs =
    activeVirtualGitDir && !isInitOrClone
      ? `--git-dir=${shellQuote(activeVirtualGitDir)} --work-tree=${shellQuote(safeCwd)} `
      : '';

  return new Promise((resolve, reject) => {
    let output = '';
    let settled = false;
    const execId = nextGitExecId++;
    const safeCommand = `${virtualArgs}-c safe.directory="*" ${command}`;

    const execution = taskManager.execute(`git ${safeCommand}`, safeCwd, (data) => {
      output += data;
    }, false, execMode);

    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const finishResolve = (val: string) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    activeGitExecs.set(execId, {
      visible: !hideLog,
      kill: execution.kill,
      abort: () => finishReject(new Error('Git operation stopped by user.')),
    });
    syncGitKillHandler();

    execution.result
      .then(async ({ exitCode }) => {
        activeGitExecs.delete(execId);
        syncGitKillHandler();

        if (settled || myEpoch !== gitAbortEpoch) {
          finishReject(new Error('Git operation stopped by user.'));
          return;
        }

        const clean = output
          .split('\n')
          .filter(l => !l.startsWith('warning:'))
          .join('\n')
          .trimEnd();

        if (!hideLog) logGit(command, clean);

        if (exitCode !== 0) {
          const errMessage = clean || `git ${command} failed (exit ${exitCode})`;

          if (exitCode === 127 || errMessage.toLowerCase().includes('git not installed')) {
            verifiedExecModes.delete(execMode);
            if (allowVirtualRetry) {
              ensureGitInstalled()
                .then(() => run(command, cwd, hideLog, false))
                .then(finishResolve)
                .catch(finishReject);
              return;
            }
          }

          if (errMessage.includes('fatal: not a git repository')) {
            const { output: existsOut } = await runShellOutput(
              `([ -e ${shellQuote(`${safeCwd}/.git`)} ] || [ -e ${shellQuote(getMscodePointerPath(safeCwd))} ]) && echo "yes" || echo "no"`,
            );
            if (myEpoch !== gitAbortEpoch) {
              finishReject(new Error('Git operation stopped by user.'));
              return;
            }

            if (existsOut.trim() === 'yes') {
              handleBrokenRepoRecovery(cwd, command, hideLog).then(finishResolve).catch(finishReject);
            } else {
              finishReject(new Error(errMessage));
            }
          } else if (
            errMessage.includes('divergent branches') ||
            errMessage.includes('Need to specify how to reconcile')
          ) {
            handleDivergentBranches(cwd, command, hideLog).then(finishResolve).catch(finishReject);
          } else if (allowVirtualRetry && isPermissionError(errMessage) && isSharedStorage(cwd)) {
            handlePermissionWithVirtualOffer(cwd, command, hideLog, errMessage)
              .then(finishResolve)
              .catch(finishReject);
          } else {
            finishReject(new Error(errMessage));
          }
        } else {
          finishResolve(clean);
        }
      })
      .catch((err) => {
        activeGitExecs.delete(execId);
        syncGitKillHandler();
        finishReject(err);
      });
  });
}

export async function runVisible(command: string, cwd: string): Promise<string> {
  openGitPanel();
  return run(command, cwd, false);
}

async function handleDivergentBranches(cwd: string, failedCommand: string, hideLog: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const notif = useNotificationStore.getState();

    const warningId = notif.addNotification({
      type: 'confirmation', title: 'Divergent Branches', source: 'Git',
      message: 'Your local and remote branches have diverged. How would you like to reconcile them?',
      actions: [
        {
          label: 'Merge (Default)', variant: 'type1',
          onClick: async () => {
            notif.removeNotification(warningId);
            const loadingId = notif.addNotification({
              type: 'loading', title: 'Merging...', source: 'Git',
              message: 'Configuring and pulling changes...',
            });
            try {
              await run(`config pull.rebase false`, cwd, true);
              let cmd = failedCommand;
              if (!cmd.includes('--no-edit')) cmd += ' --no-edit';
              const result = await run(cmd, cwd, hideLog);
              notif.removeNotification(loadingId);
              notif.addNotification({
                type: 'success', title: 'Pull Successful', source: 'Git',
                message: 'Branches merged successfully!',
              });
              resolve(result);
            } catch (e: any) {
              notif.removeNotification(loadingId);
              reject(e);
            }
          },
        },
        {
          label: 'Rebase', variant: 'type2',
          onClick: async () => {
            notif.removeNotification(warningId);
            const loadingId = notif.addNotification({
              type: 'loading', title: 'Rebasing...', source: 'Git',
              message: 'Configuring and rebasing changes...',
            });
            try {
              await run(`config pull.rebase true`, cwd, true);
              const result = await run(failedCommand, cwd, hideLog);
              notif.removeNotification(loadingId);
              notif.addNotification({
                type: 'success', title: 'Pull Successful', source: 'Git',
                message: 'Branches rebased successfully!',
              });
              resolve(result);
            } catch (e: any) {
              notif.removeNotification(loadingId);
              reject(e);
            }
          },
        },
        {
          label: 'Cancel', variant: 'type2',
          onClick: () => {
            notif.removeNotification(warningId);
            reject(new Error('Pull cancelled. Divergent branches need reconciliation.'));
          },
        },
      ],
    });
  });
}

export async function getAuthPrefix(): Promise<string> {
  const token = await gitAccess.requestToken();
  if (!token) throw new Error('GitHub Authentication required or access denied. Please grant permission.');
  return `-c http.extraHeader="Authorization: Basic ${window.btoa(`${token}:x-oauth-basic`)}"`;
}

export function getRelativePath(cwd: string, fullPath: string): string {
  if (fullPath.startsWith(cwd)) {
    let rel = fullPath.substring(cwd.length);
    if (rel.startsWith('/')) rel = rel.substring(1);
    return rel;
  }
  return fullPath;
}