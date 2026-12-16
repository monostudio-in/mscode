// src/features/git/core/modules/virtualGitOrphanService.ts
// Scans `.mscode_git_repos` inside app-private storage, detects orphaned repos whose
// worktree folder was deleted or unlinked, and deletes only after explicit user approval.

import { Capacitor } from '@capacitor/core';
import { useNotificationStore } from '@/store/notificationStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';
import { GIT_REPOS_BASE, getSafeCwd, runShellOutput, shellQuote } from './gitRunner';
import { normalizeFsPath, parseGitDirPointer } from './virtualGitBridge';
import { formatGitSizeBytes, parseRawGitConfigFile } from './virtualGitMigration';
import { useVirtualGitPromptStore } from '../../store/virtualGitPromptStore';
import { t } from '@/core/l10n';

export type VirtualGitOrphanReason =
  | 'active'
  | 'no-worktree-config'
  | 'worktree-missing'
  | 'pointer-missing'
  | 'pointer-mismatch';

export interface VirtualGitRepoEntry {
  repoId: string;
  repoPath: string;
  sizeBytes: number;
  worktreePath: string | null;
  worktreeExists: boolean;
  pointerTarget: string | null;
  linkedWorkspacePath: string | null;
  status: VirtualGitOrphanReason;
  isOrphan: boolean;
}

export interface VirtualGitScanReport {
  all: VirtualGitRepoEntry[];
  orphans: VirtualGitRepoEntry[];
  active: VirtualGitRepoEntry[];
  totalBytes: number;
  orphanBytes: number;
}

const VALID_REPO_DIR_REGEX =
  /^\/data\/(?:data|user\/0)\/com\.editor\.mscode\/files\/\.mscode_git_repos\/repo_[a-zA-Z0-9_-]+$/;

export function isSafeVirtualGitRepoPath(candidate: string | null | undefined): boolean {
  if (!candidate) return false;
  const norm = normalizeFsPath(candidate);
  if (norm.includes('..')) return false;
  return VALID_REPO_DIR_REGEX.test(norm);
}

export function classifyVirtualGitRepo(input: {
  repoId: string;
  repoPath: string;
  sizeBytes: number;
  worktreePath: string | null;
  worktreeExists: boolean;
  pointerTarget: string | null;
  linkedByKnownWorkspace?: string | null;
}): VirtualGitRepoEntry {
  const normRepo = normalizeFsPath(input.repoPath);
  const normKnown = input.linkedByKnownWorkspace ? normalizeFsPath(input.linkedByKnownWorkspace) : null;
  const normPointer = input.pointerTarget ? normalizeFsPath(input.pointerTarget) : null;

  if (normKnown) {
    return {
      repoId: input.repoId,
      repoPath: normRepo,
      sizeBytes: input.sizeBytes,
      worktreePath: normKnown,
      worktreeExists: true,
      pointerTarget: normRepo,
      linkedWorkspacePath: normKnown,
      status: 'active',
      isOrphan: false,
    };
  }

  let status: VirtualGitOrphanReason = 'active';
  if (!input.worktreePath || !input.worktreePath.trim()) {
    status = 'no-worktree-config';
  } else if (!input.worktreeExists) {
    status = 'worktree-missing';
  } else if (!normPointer) {
    status = 'pointer-missing';
  } else if (normPointer !== normRepo) {
    status = 'pointer-mismatch';
  }

  return {
    repoId: input.repoId,
    repoPath: normRepo,
    sizeBytes: input.sizeBytes,
    worktreePath: input.worktreePath,
    worktreeExists: input.worktreeExists,
    pointerTarget: normPointer,
    linkedWorkspacePath: status === 'active' ? input.worktreePath : null,
    status,
    isOrphan: status !== 'active',
  };
}

function collectKnownWorkspacePaths(extraPaths?: string[]): string[] {
  const out = new Set<string>();
  const currentWs = useExplorerStore.getState().workspacePath;
  if (currentWs) out.add(getSafeCwd(currentWs).replace(/\/+$/, ''));

  try {
    const raw = localStorage.getItem('mscode.recentWorkspaces');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const p = typeof item === 'string' ? item : item?.path;
          if (typeof p === 'string' && p.startsWith('/')) {
            out.add(getSafeCwd(p).replace(/\/+$/, ''));
          }
        }
      }
    }
  } catch {
    /* ignore */
  }

  if (Array.isArray(extraPaths)) {
    for (const p of extraPaths) {
      if (p && p.startsWith('/')) {
        out.add(getSafeCwd(p).replace(/\/+$/, ''));
      }
    }
  }

  return Array.from(out);
}

/**
 * Inspects all `repo_*` directories inside `GIT_REPOS_BASE` and classifies active vs orphan repos.
 */
export async function scanVirtualGitRepositories(
  knownWorkspacePaths?: string[],
): Promise<VirtualGitScanReport> {
  if (!Capacitor.isNativePlatform()) {
    return { all: [], orphans: [], active: [], totalBytes: 0, orphanBytes: 0 };
  }

  const configFolder = workspaceConfigService.getConfigFolderName(
    useSettingsStore.getState().settings,
  );

  // Build reverse index from known/recent workspaces so externally renamed workspaces aren't misclassified
  const knownPtrToWorkspace = new Map<string, string>();
  const knownPaths = collectKnownWorkspacePaths(knownWorkspacePaths);
  if (knownPaths.length > 0) {
    const checkCmd = knownPaths
      .map((ws) => {
        const p1 = `${ws}/${configFolder}/.git`;
        const p2 = `${ws}/.git`;
        return `for pf in ${shellQuote(p1)} ${shellQuote(p2)}; do if [ -f "$pf" ]; then ptr=$(grep -m1 '^gitdir:' "$pf" 2>/dev/null | sed 's/^gitdir:[[:space:]]*//'); [ -n "$ptr" ] && printf '%s\\t%s\\n' "$ptr" ${shellQuote(ws)}; fi; done`;
      })
      .join('; ');
    const knownRes = await runShellOutput(checkCmd, '/').catch(() => ({ exitCode: 1, output: '' }));
    if (knownRes.exitCode === 0 && knownRes.output.trim()) {
      for (const line of knownRes.output.split(/\r?\n/)) {
        const tabIdx = line.indexOf('\t');
        if (tabIdx <= 0) continue;
        const ptr = normalizeFsPath(line.slice(0, tabIdx));
        const ws = line.slice(tabIdx + 1).trim();
        if (ptr && ws && !knownPtrToWorkspace.has(ptr)) {
          knownPtrToWorkspace.set(ptr, ws);
        }
      }
    }
  }

  const scanScript = `
base=${shellQuote(GIT_REPOS_BASE)}
[ -d "$base" ] || exit 0
for d in "$base"/repo_*; do
  [ -d "$d" ] || continue
  id=$(basename "$d")
  kb=$(du -sk "$d" 2>/dev/null | awk 'NR==1{print $1}')
  [ -n "$kb" ] || kb=0
  wt=$(git -c safe.directory="*" --git-dir="$d" config --local --get core.worktree 2>/dev/null || true)
  if [ -z "$wt" ] && [ -f "$d/config" ]; then
    wt=$(awk '/^\\[core\\]/{f=1;next} /^\\[/{f=0} f && /worktree[[:space:]]*=/{sub(/^[^=]*=[[:space:]]*/,"");print;exit}' "$d/config" 2>/dev/null || true)
  fi
  wt_exists=0
  ptr=""
  if [ -n "$wt" ] && [ -d "$wt" ]; then
    wt_exists=1
    if [ -f "$wt/${configFolder}/.git" ]; then
      ptr=$(grep -m1 '^gitdir:' "$wt/${configFolder}/.git" 2>/dev/null | sed 's/^gitdir:[[:space:]]*//' || true)
    elif [ -f "$wt/.git" ]; then
      ptr=$(grep -m1 '^gitdir:' "$wt/.git" 2>/dev/null | sed 's/^gitdir:[[:space:]]*//' || true)
    fi
  fi
  printf '%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n' "$id" "$d" "$kb" "$wt" "$wt_exists" "$ptr"
done
`.trim();

  const res = await runShellOutput(scanScript, '/').catch(() => ({ exitCode: 1, output: '' }));
  if (res.exitCode !== 0 || !res.output.trim()) {
    return { all: [], orphans: [], active: [], totalBytes: 0, orphanBytes: 0 };
  }

  const all: VirtualGitRepoEntry[] = [];
  for (const rawLine of res.output.split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    const cols = rawLine.split('\t');
    if (cols.length < 6) continue;
    const [repoId, repoPath, kbStr, worktreeRaw, wtExistsStr, ptrRaw] = cols;
    if (!isSafeVirtualGitRepoPath(repoPath)) continue;

    const kb = parseInt(kbStr || '0', 10) || 0;
    const sizeBytes = kb * 1024;
    const worktreePath = worktreeRaw?.trim() ? getSafeCwd(worktreeRaw.trim()) : null;
    const worktreeExists = wtExistsStr === '1';
    const pointerTarget = ptrRaw?.trim() || parseGitDirPointer(ptrRaw);
    const linkedByKnownWorkspace = knownPtrToWorkspace.get(normalizeFsPath(repoPath)) ?? null;

    all.push(
      classifyVirtualGitRepo({
        repoId: repoId.trim(),
        repoPath: repoPath.trim(),
        sizeBytes,
        worktreePath,
        worktreeExists,
        pointerTarget,
        linkedByKnownWorkspace,
      }),
    );
  }

  // Sort orphans first, largest first
  all.sort((a, b) => {
    if (a.isOrphan !== b.isOrphan) return a.isOrphan ? -1 : 1;
    return b.sizeBytes - a.sizeBytes;
  });

  const orphans = all.filter((e) => e.isOrphan);
  const active = all.filter((e) => !e.isOrphan);
  const totalBytes = all.reduce((acc, e) => acc + e.sizeBytes, 0);
  const orphanBytes = orphans.reduce((acc, e) => acc + e.sizeBytes, 0);

  return { all, orphans, active, totalBytes, orphanBytes };
}

/**
 * Deletes only validated paths inside `.mscode_git_repos/repo_*`.
 */
export async function deleteVirtualGitRepos(
  entries: Pick<VirtualGitRepoEntry, 'repoPath' | 'sizeBytes'>[],
): Promise<{ deletedCount: number; freedBytes: number }> {
  const safeTargets = entries.filter((e) => isSafeVirtualGitRepoPath(e.repoPath));
  if (safeTargets.length === 0) {
    return { deletedCount: 0, freedBytes: 0 };
  }

  let deletedCount = 0;
  let freedBytes = 0;
  for (const target of safeTargets) {
    const res = await runShellOutput(`rm -rf ${shellQuote(target.repoPath)}`, '/').catch(() => ({
      exitCode: 1,
      output: '',
    }));
    if (res.exitCode === 0) {
      deletedCount++;
      freedBytes += target.sizeBytes;
    }
  }
  return { deletedCount, freedBytes };
}

let startupOrphanCheckScheduled = false;

/**
 * Runs a single non-intrusive background check on app startup to notify if orphaned
 * virtual git repos are occupying internal storage. Never deletes without confirmation.
 */
export function scheduleStartupOrphanVirtualGitCheck(): void {
  if (startupOrphanCheckScheduled || !Capacitor.isNativePlatform()) return;
  startupOrphanCheckScheduled = true;

  window.setTimeout(async () => {
    try {
      const settings = useSettingsStore.getState().settings;
      if (settings['git.enabled'] === false) return;
      const report = await scanVirtualGitRepositories();
      if (report.orphans.length === 0) return;

      const notif = useNotificationStore.getState();
      const id = notif.addNotification({
        type: 'confirmation',
        title: t('Virtual Git Storage Cleanup'),
        source: t('Git'),
        message: t(
          'Found {0} unused virtual repository folder(s) ({1}) from deleted or unlinked projects. Review and clean up to free internal storage?',
          report.orphans.length,
          formatGitSizeBytes(report.orphanBytes),
        ),
        actions: [
          {
            label: t('Review & Clean'),
            variant: 'type1',
            onClick: () => {
              notif.removeNotification(id);
              useVirtualGitPromptStore.getState().openCleanupModal();
            },
          },
          {
            label: t('Later'),
            variant: 'type2',
            onClick: () => notif.removeNotification(id),
          },
        ],
      });
    } catch {
      /* background check is best-effort */
    }
  }, 6000);
}

// Re-export helper so callers can use raw config parsing consistently if needed
export { parseRawGitConfigFile };
