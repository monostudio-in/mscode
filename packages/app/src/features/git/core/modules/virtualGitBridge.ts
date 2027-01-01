import { fs } from '@/core/fileSystem';
import { workspaceConfigService } from '@/core/services/workspaceConfigService';

export interface VirtualGitResolution {
  pointerPath: string;
  targetGitDir: string;
}

const APP_INTERNAL_STORAGE_PREFIXES = [
  '/data/data/com.editor.monostudio/',
  '/data/user/0/com.editor.monostudio/',
];

export function normalizeFsPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '') || '/';
}

/**
 * Virtual Git is strictly for restricted/shared external storage (sdcard, Termux external storage,
 * removable mounts) — NEVER for MS Code's own app-internal storage.
 */
export function isSharedStoragePath(rawPath: string | null | undefined): boolean {
  if (!rawPath) return false;
  const trimmed = normalizeFsPath(rawPath);
  for (const internalPrefix of APP_INTERNAL_STORAGE_PREFIXES) {
    if (`${trimmed}/`.startsWith(internalPrefix)) {
      return false;
    }
  }
  const normalized = trimmed.replace(/^\/storage\/emulated\/0(?=\/|$)/, '/sdcard');
  return (
    normalized.startsWith('/sdcard') ||
    normalized.startsWith('/storage/') ||
    normalized.startsWith('/mnt/') ||
    normalized.startsWith('/data/data/com.termux/') ||
    normalized.startsWith('/data/user/0/com.termux/')
  );
}

export function parseGitDirPointer(content: string | null | undefined): string | null {
  if (!content) return null;
  const line = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.startsWith('gitdir:'));
  if (!line) return null;
  const target = line.slice('gitdir:'.length).trim();
  return target || null;
}

export function isVirtualGitEntryPath(
  candidatePath: string | null | undefined,
  activeVirtualGitDir: string | null | undefined,
): boolean {
  if (!candidatePath || !activeVirtualGitDir) return false;
  const normCandidate = normalizeFsPath(candidatePath);
  const normVirtual = normalizeFsPath(activeVirtualGitDir);
  return normCandidate === normVirtual || normCandidate.startsWith(`${normVirtual}/`);
}

/**
 * Resolves `.mscode/.git` for restricted/shared storage workspaces and auto-migrates
 * any legacy root `.git` virtual pointer file into `.mscode/.git` (removing root `.git`).
 */
export async function resolveWorkspaceVirtualGit(
  workspacePath: string | null | undefined,
  folderName = '.mscode',
): Promise<VirtualGitResolution | null> {
  if (!workspacePath || !isSharedStoragePath(workspacePath)) {
    return null;
  }

  const normWs = normalizeFsPath(workspacePath);
  const configDir = workspaceConfigService.getConfigDir(normWs, folderName);
  const mscodePointerPath = `${configDir}/.git`;
  const legacyRootPointerPath = `${normWs}/.git`;

  // 1. Preferred location: <workspace>/.mscode/.git
  try {
    const content = await fs.readFile(mscodePointerPath);
    const targetGitDir = parseGitDirPointer(content);
    if (targetGitDir) {
      return { pointerPath: mscodePointerPath, targetGitDir };
    }
  } catch {
    // Check legacy root .git virtual pointer file next
  }

  // 2. Auto-migrate legacy root `.git` file (ONLY if it is a file containing `gitdir: ...`, never a dir)
  try {
    if (typeof fs.stat === 'function') {
      const st = await fs.stat(legacyRootPointerPath).catch(() => null);
      if (st?.isDirectory) return null;
    }
    const legacyContent = await fs.readFile(legacyRootPointerPath);
    const targetGitDir = parseGitDirPointer(legacyContent);
    if (!targetGitDir) return null;

    await workspaceConfigService.ensureConfigDir(normWs, folderName);
    await fs.writeFile(mscodePointerPath, `gitdir: ${targetGitDir}\n`);
    await fs.delete(legacyRootPointerPath).catch(() => {});
    return { pointerPath: mscodePointerPath, targetGitDir };
  } catch {
    return null;
  }
}
