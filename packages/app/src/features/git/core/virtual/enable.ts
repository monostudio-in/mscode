// src/features/git/core/virtual/enable.ts
// Migrates a real `.git/` dir on shared storage to app-private virtual storage (`.mscode/.git`).

import { useNotificationStore } from '@/store/notificationStore';
import { getSafeCwd, shellQuote } from '../exec/env';
import { ensureGitInstalled } from '../exec/ensureGit';
import { runShellOutput } from '../exec/shell';
import { logGit } from '../modules/gitLogger';
import {
  DEFAULT_SHALLOW_COMMIT_DEPTH,
  buildConfigRestoreCommands,
  extractSourceGitMetadata,
  formatGitSizeBytes,
  measureDirectorySizeBytes,
  shouldPromptForLargeGit,
  type ExtractedGitConfigSummary,
  type VirtualGitMigrationMode,
} from '../modules/virtualGitMigration';
import { requestLargeGitMigrationChoice } from '../../store/virtualGitPromptStore';
import { ensureVirtualExclude } from './exclude';
import { migrateRootVirtualPointerToMscode } from './pointer';
import {
  GIT_REPOS_BASE,
  clearVirtualDeclined,
  getMscodePointerPath,
  isSharedStorage,
  syncedWorktreePromises,
  virtualApproved,
} from './state';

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

export async function enableVirtualGit(cwd: string, opts?: EnableVirtualGitOptions): Promise<string> {
  if (!isSharedStorage(cwd)) {
    throw new Error('Virtual Git is only used on shared/external storage where .git writes are restricted.');
  }

  await ensureGitInstalled();
  clearVirtualDeclined(cwd);
  const safeCwd = getSafeCwd(cwd).replace(/\/+$/, '');
  const mscodeDir = `${safeCwd}/.mscode`;
  const mscodePointerPath = getMscodePointerPath(safeCwd);
  const rootGitPath = `${safeCwd}/.git`;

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
      logGit('Virtual Git', `Initialized Fresh virtual repo (${activeBranch}, ${summary.remotes.length} remote(s)) → ${linuxRepoPath}`);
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
          await applyRestoredMetadataToVirtualRepo(linuxRepoPath, safeCwd, rootGitPath, summary);
          await writeMscodePointer(mscodePointerPath, linuxRepoPath);
          if (removeOriginal) {
            await runShellOutput(`rm -rf ${shellQuote(rootGitPath)}`).catch(() => {});
          }
          logGit('Virtual Git', `Shallow-migrated last ${shallowDepth} commits → .mscode/.git (${linuxRepoPath})`);
        } catch (shallowErr: any) {
          await runShellOutput(`rm -rf ${shellQuote(linuxRepoPath)}`).catch(() => {});
          logGit('Virtual Git', `Shallow import failed (${shallowErr?.message || 'error'}); falling back to Fresh`);
          await finalizeFresh(true);
          notif.addNotification({
            type: 'info',
            title: 'Fallback to Fresh Repository',
            source: 'Git',
            message: 'Shallow import failed; created a Fresh virtual repo with your remotes & config. Original .git was kept untouched.',
          });
        }
      } else {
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
          logGit('Virtual Git', `Full copy failed (${copyRes.output.trim() || verifyRes.output.trim() || 'I/O error'}); falling back to Fresh`);
          await finalizeFresh(true);
          notif.addNotification({
            type: 'warning',
            title: 'Full Copy Failed — Using Fresh Virtual Repo',
            source: 'Git',
            message: 'Full .git copy did not finish (storage may be full). Created a Fresh virtual repo with your remotes & config and kept the original .git folder intact.',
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
    const cfgRes = await runShellOutput(
      `git -c safe.directory="*" --git-dir=${shellQuote(linuxRepoPath)} config core.bare false && git -c safe.directory="*" --git-dir=${shellQuote(linuxRepoPath)} config core.worktree ${shellQuote(safeCwd)}`,
      safeCwd,
    );
    if (cfgRes.exitCode !== 0) {
      await runShellOutput(`rm -rf ${shellQuote(linuxRepoPath)}`).catch(() => {});
      throw new Error(cfgRes.output.trim() || 'Failed to configure virtual git worktree.');
    }
    await writeMscodePointer(mscodePointerPath, linuxRepoPath);
    await ensureVirtualExclude(linuxRepoPath);
    syncedWorktreePromises.delete(`${linuxRepoPath}::${safeCwd}`);
    logGit('Virtual Git', `Init virtual repo in .mscode/.git → ${linuxRepoPath}`);
  }

  virtualApproved.add(cwd);
  return linuxRepoPath;
}

export async function migrateWorkspaceGitToVirtual(cwd: string): Promise<string> {
  return enableVirtualGit(cwd);
}
