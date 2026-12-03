// src/features/git/core/modules/gitRunner.ts

import { taskManager }          from '@/core/extensionAPI/tasks/taskManager';
import { useNotificationStore } from '@/store/notificationStore';
import { useOutputStore }       from '@/features/termis/components/output/store/outputStore';
import { useTermisStore }       from '@/features/termis/store/termisStore';
import { useSettingsStore }     from '@/features/settings/store/settingsStore';
import { gitAccess }            from '../../gitAccess';
import { GIT_CHANNEL, logGit, openGitPanel } from './gitLogger';

export type GitExecMode = 'native' | 'proot';

/** Cache mapping preferred backend -> verified executable backend (handles fallback). */
const resolvedExecModes = new Map<GitExecMode, GitExecMode>();

/** Mutex promise tracker to prevent concurrent background Git binary installations. */
let installPromise: Promise<GitExecMode> | null = null;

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

export function isSharedStorage(path: string): boolean {
  const n = path.replace('/storage/emulated/0', '/sdcard');
  return n.startsWith('/sdcard') || n.startsWith('/storage/');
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
  const preferred = gitExecMode();
  return resolvedExecModes.get(preferred) ?? preferred;
}

async function ensureGitInstalled(): Promise<GitExecMode> {
  const preferred = gitExecMode();
  const cached = resolvedExecModes.get(preferred);
  if (cached) return cached;
  if (installPromise) return installPromise;

  installPromise = (async () => {
    try {
      // 1. Check the user-selected backend first (Settings default: 'proot')
      const primaryCheck = taskManager.execute('git --version', '/', () => {}, false, preferred);
      const primaryRes = await primaryCheck.result;
      if (primaryRes.exitCode === 0) {
        resolvedExecModes.set(preferred, preferred);
        return preferred;
      }

      // 2. Try installing Git on the user-selected backend
      useNotificationStore.getState().addNotification({
        type: 'info',
        title: 'Git',
        source: 'Git',
        message:
          preferred === 'proot'
            ? 'Installing Git in Linux (Alpine) terminal…'
            : 'Git is not installed. Installing in Android (native) terminal…',
      });

      useOutputStore.getState().createChannel('Git Setup');
      useOutputStore.getState().setActiveChannel('Git Setup');
      useTermisStore.getState().setActiveView('output');

      const installCmd =
        preferred === 'proot'
          ? 'apk add --no-cache git ca-certificates; command -v git'
          : 'pkg install git; command -v git >/dev/null || ls "$PREFIX/bin/git"';

      const install = taskManager.execute(
        installCmd,
        '/',
        () => {},
        'Git Setup',
        preferred,
      );

      const { exitCode: code } = await install.result;
      if (code === 0) {
        resolvedExecModes.set(preferred, preferred);
        useNotificationStore.getState().addNotification({
          type: 'success', title: 'Git Setup', source: 'Git',
          message: `Git installed successfully (${preferred})!`,
        });
        return preferred;
      }

      // 3. Fallback: check if the other backend already has Git, or install there
      const other: GitExecMode = preferred === 'proot' ? 'native' : 'proot';
      const otherCheck = taskManager.execute('git --version', '/', () => {}, false, other);
      const otherCheckRes = await otherCheck.result;
      if (otherCheckRes.exitCode === 0) {
        resolvedExecModes.set(preferred, other);
        return other;
      }

      const altCmd =
        other === 'proot'
          ? 'apk add --no-cache git ca-certificates; command -v git'
          : 'pkg install git; command -v git >/dev/null || ls "$PREFIX/bin/git"';
      const alt = taskManager.execute(altCmd, '/', () => {}, 'Git Setup', other);
      const altRes = await alt.result;
      if (altRes.exitCode === 0) {
        resolvedExecModes.set(preferred, other);
        useNotificationStore.getState().addNotification({
          type: 'success', title: 'Git Setup', source: 'Git',
          message: `Git installed on ${other} backend.`,
        });
        return other;
      }

      useNotificationStore.getState().addNotification({
        type: 'info',
        title: 'Git',
        source: 'Git',
        message: 'Open Terminal and finish setup, then try Git again.',
      });
      throw new Error('Git not ready — set up terminal first');
    } catch (e) {
      if (!(e instanceof Error && e.message === 'Git not ready — set up terminal first')) {
        useNotificationStore.getState().addNotification({
          type: 'info',
          title: 'Git',
          source: 'Git',
          message: 'Set up the terminal first, then use Git.',
        });
      }
      throw e;
    } finally {
      installPromise = null;
    }
  })();

  return installPromise;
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

/**
 * Only validates existing gitdir: links — does NOT auto-migrate.
 * Real .git on sdcard is preferred until permission fails + user confirms.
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
    // Do not treat an inconclusive shell check as missing
    return { isFile: true, targetPath, targetExists: true };
  }

  return {
    isFile: true,
    targetPath,
    targetExists: targetExistsOut.trim() === 'yes',
  };
}

async function validateVirtualGitLinks(cwd: string): Promise<void> {
  const safeCwd = getSafeCwd(cwd);
  const gitFilePath = `${safeCwd}/.git`;

  const virtualInfo = await readValidVirtualGitDir(gitFilePath);
  if (!virtualInfo) return;

  if (!virtualInfo.targetPath) return;

  if (!virtualInfo.targetExists) {
    await runShellOutput(`rm -f ${shellQuote(gitFilePath)}`);
    logGit('Virtual Git', `Removed broken virtual link → ${virtualInfo.targetPath}`);
    virtualApproved.delete(cwd);
  } else {
    // Already virtual — treat as approved so we don't re-prompt
    virtualApproved.add(cwd);
  }
}

/**
 * Ask user (notification actions) whether to use virtual gitdir on app storage.
 * Returns true if user taps "Use Virtual Git".
 */
export function askVirtualGitConsent(cwd: string, reason?: string): Promise<boolean> {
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

/**
 * Migrate real .git directory → filesDir/.mscode_git_repos + gitdir: pointer.
 * Or create separate-git-dir for a fresh repo.
 * Never overwrites an already-valid virtual gitdir pointer file.
 */
export async function enableVirtualGit(cwd: string, opts?: { initBranch?: string }): Promise<string> {
  await ensureGitInstalled();
  const safeCwd = getSafeCwd(cwd);
  const gitFilePath = `${safeCwd}/.git`;

  // Guard: if .git is already a valid virtual gitdir pointer, keep existing commits intact
  const existingVirtual = await readValidVirtualGitDir(gitFilePath);
  if (existingVirtual && existingVirtual.targetPath && existingVirtual.targetExists) {
    virtualApproved.add(cwd);
    return existingVirtual.targetPath;
  }

  const uniqueHash = `repo_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const linuxRepoPath = `${GIT_REPOS_BASE}/${uniqueHash}`;

  const mkdirRes = await runShellOutput(`mkdir -p ${shellQuote(GIT_REPOS_BASE)}`);
  if (mkdirRes.exitCode !== 0) {
    throw new Error(mkdirRes.output.trim() || `Failed to create virtual git base directory ${GIT_REPOS_BASE}`);
  }

  const { exitCode: dirCheckExit, output: isDirOut } = await runShellOutput(
    `[ -d ${shellQuote(gitFilePath)} ] && echo "dir" || echo "no"`,
  );
  if (dirCheckExit !== 0) {
    throw new Error(isDirOut.trim() || 'Failed to inspect .git state');
  }

  if (isDirOut.trim() === 'dir') {
    let moveRes = await runShellOutput(`mv ${shellQuote(gitFilePath)} ${shellQuote(linuxRepoPath)}`);
    if (moveRes.exitCode !== 0) {
      // Cross-device mv can fail between shared storage and app private storage; fallback to cp -a + rm -rf
      const copyRes = await runShellOutput(
        `cp -a ${shellQuote(gitFilePath)} ${shellQuote(linuxRepoPath)} && rm -rf ${shellQuote(gitFilePath)}`,
      );
      if (copyRes.exitCode !== 0) {
        await runShellOutput(`rm -rf ${shellQuote(linuxRepoPath)}`).catch(() => {});
        throw new Error(
          copyRes.output.trim() || moveRes.output.trim() || 'Failed to migrate .git to virtual storage',
        );
      }
      moveRes = copyRes;
    }

    const ptrRes = await runShellOutput(
      `printf 'gitdir: %s\n' ${shellQuote(linuxRepoPath)} > ${shellQuote(gitFilePath)}`,
    );
    if (ptrRes.exitCode !== 0) {
      throw new Error(ptrRes.output.trim() || 'Failed to write virtual .git pointer file');
    }
    logGit('Virtual Git', `Migrated .git → ${linuxRepoPath}`);
  } else {
    // Only remove a broken/stale .git file (never blindly rm -rf a directory)
    if (existingVirtual) {
      const rmRes = await runShellOutput(`rm -f ${shellQuote(gitFilePath)}`);
      if (rmRes.exitCode !== 0) {
        throw new Error(rmRes.output.trim() || 'Failed to clear broken .git pointer file');
      }
    }

    const branch = opts?.initBranch || 'main';
    let initRes = await runShellOutput(
      `git -c safe.directory="*" init -b ${shellQuote(branch)} --separate-git-dir=${shellQuote(linuxRepoPath)}`,
      safeCwd,
    );
    if (initRes.exitCode !== 0) {
      // Fallback if git binary does not support `init -b`
      await runShellOutput(`rm -rf ${shellQuote(linuxRepoPath)}`).catch(() => {});
      await runShellOutput(`rm -f ${shellQuote(gitFilePath)}`).catch(() => {});
      initRes = await runShellOutput(
        `git -c safe.directory="*" init --separate-git-dir=${shellQuote(linuxRepoPath)}`,
        safeCwd,
      );
      if (initRes.exitCode !== 0) {
        throw new Error(initRes.output.trim() || `Virtual git init failed (exit ${initRes.exitCode})`);
      }
      await runShellOutput(
        `git -c safe.directory="*" symbolic-ref HEAD ${shellQuote(`refs/heads/${branch}`)}`,
        safeCwd,
      );
    }
    logGit('Virtual Git', `Init with separate-git-dir → ${linuxRepoPath}`);
  }

  virtualApproved.add(cwd);
  return linuxRepoPath;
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

  // If .git is already a valid virtual gitdir pointer on app storage, retrying virtual migration cannot fix this error
  const safeCwd = getSafeCwd(cwd);
  const existingVirtual = await readValidVirtualGitDir(`${safeCwd}/.git`);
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
  const myEpoch = gitAbortEpoch;
  const execMode = await ensureGitInstalled();
  if (myEpoch !== gitAbortEpoch) {
    throw new Error('Git operation stopped by user.');
  }
  // Only validate existing virtual links — never auto-migrate
  await validateVirtualGitLinks(cwd);
  if (myEpoch !== gitAbortEpoch) {
    throw new Error('Git operation stopped by user.');
  }

  return new Promise((resolve, reject) => {
    let output = '';
    let settled = false;
    const execId = nextGitExecId++;
    const safeCommand = `-c safe.directory="*" ${command}`;
    // Prefer real path — /storage/emulated/0 works when app has storage access.
    // /sdcard is only an alias; do not force virtual/shared storage.
    const safeCwd = cwd.startsWith('/storage/emulated/0')
      ? cwd
      : cwd.replace('/sdcard', '/storage/emulated/0');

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

          if (errMessage.includes('fatal: not a git repository')) {
            const { output: existsOut } = await runShellOutput(
              `[ -e ${shellQuote(`${safeCwd}/.git`)} ] && echo "yes" || echo "no"`,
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