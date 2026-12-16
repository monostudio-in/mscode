// src/features/git/core/modules/virtualGitMigration.ts
// Helpers for inspecting large `.git` directories, extracting essential config
// metadata, and restoring config/tracking in virtual `--separate-git-dir` repos.

export type VirtualGitMigrationMode = 'fresh' | 'lastN' | 'full';

export const LARGE_GIT_DIR_THRESHOLD_BYTES = 50 * 1024 * 1024; // 50 MB
export const DEFAULT_SHALLOW_COMMIT_DEPTH = 50;

export interface ExtractedRemoteConfig {
  name: string;
  url: string;
  fetch?: string;
}

export interface ExtractedBranchTracking {
  name: string;
  remote?: string;
  merge?: string;
}

export interface ExtractedGitConfigSummary {
  branch: string;
  userName?: string;
  userEmail?: string;
  remotes: ExtractedRemoteConfig[];
  branches: ExtractedBranchTracking[];
}

export type ShellExecFn = (
  command: string,
  cwd?: string,
) => Promise<{ exitCode: number; output: string }>;

export function shellQuoteArg(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export function shouldPromptForLargeGit(sizeBytes: number): boolean {
  return Number.isFinite(sizeBytes) && sizeBytes > LARGE_GIT_DIR_THRESHOLD_BYTES;
}

export function formatGitSizeBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  if (idx === 0) return `${Math.round(val)} B`;
  const decimals = val >= 100 ? 0 : 1;
  return `${val.toFixed(decimals)} ${units[idx]}`;
}

export function parseDuSizeOutput(output: string, unit: 'bytes' | 'kb'): number {
  const firstLine = (output || '').trim().split(/\r?\n/)[0]?.trim() || '';
  const m = /^(\d+)/.exec(firstLine);
  if (!m) return 0;
  const raw = Number(m[1]);
  if (!Number.isFinite(raw) || raw < 0) return 0;
  return unit === 'kb' ? raw * 1024 : raw;
}

export function parseGitHeadBranch(rawHead: string | null | undefined, fallback = 'main'): string {
  const text = (rawHead || '').trim();
  if (!text) return fallback;
  const refMatch = /^ref:\s*refs\/heads\/(.+)$/i.exec(text);
  if (refMatch && refMatch[1]?.trim()) {
    return refMatch[1].trim();
  }
  if (!text.startsWith('ref:') && !/^[0-9a-f]{7,64}$/i.test(text)) {
    return text;
  }
  return fallback;
}

export function parseGitConfigListOutput(
  configListOutput: string,
  headBranch = 'main',
): ExtractedGitConfigSummary {
  const remoteMap = new Map<string, ExtractedRemoteConfig>();
  const branchMap = new Map<string, ExtractedBranchTracking>();
  let userName: string | undefined;
  let userEmail: string | undefined;

  for (const rawLine of (configListOutput || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    if (!val) continue;

    if (key === 'user.name') {
      userName = val;
    } else if (key === 'user.email') {
      userEmail = val;
    } else if (key.startsWith('remote.')) {
      const rest = key.slice('remote.'.length);
      const lastDot = rest.lastIndexOf('.');
      if (lastDot <= 0) continue;
      const remoteName = rest.slice(0, lastDot);
      const field = rest.slice(lastDot + 1);
      const existing = remoteMap.get(remoteName) ?? { name: remoteName, url: '' };
      if (field === 'url') existing.url = val;
      else if (field === 'fetch') existing.fetch = val;
      remoteMap.set(remoteName, existing);
    } else if (key.startsWith('branch.')) {
      const rest = key.slice('branch.'.length);
      const lastDot = rest.lastIndexOf('.');
      if (lastDot <= 0) continue;
      const branchName = rest.slice(0, lastDot);
      const field = rest.slice(lastDot + 1);
      const existing = branchMap.get(branchName) ?? { name: branchName };
      if (field === 'remote') existing.remote = val;
      else if (field === 'merge') existing.merge = val;
      branchMap.set(branchName, existing);
    }
  }

  return {
    branch: headBranch || 'main',
    ...(userName ? { userName } : {}),
    ...(userEmail ? { userEmail } : {}),
    remotes: Array.from(remoteMap.values()).filter((r) => Boolean(r.url)),
    branches: Array.from(branchMap.values()).filter((b) => Boolean(b.remote || b.merge)),
  };
}

export function parseRawGitConfigFile(
  rawConfigText: string,
  rawHeadText?: string,
): ExtractedGitConfigSummary {
  const remoteMap = new Map<string, ExtractedRemoteConfig>();
  const branchMap = new Map<string, ExtractedBranchTracking>();
  let userName: string | undefined;
  let userEmail: string | undefined;

  let currentSection = '';
  let currentSubsection = '';

  for (const rawLine of (rawConfigText || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;

    if (line.startsWith('[') && line.endsWith(']')) {
      const inner = line.slice(1, -1).trim();
      const spaceIdx = inner.search(/\s+/);
      if (spaceIdx === -1) {
        currentSection = inner.toLowerCase();
        currentSubsection = '';
      } else {
        currentSection = inner.slice(0, spaceIdx).toLowerCase();
        currentSubsection = inner
          .slice(spaceIdx)
          .trim()
          .replace(/^"(.*)"$/, '$1')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\');
      }
      continue;
    }

    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim().toLowerCase();
    const val = line.slice(eqIdx + 1).trim();
    if (!val) continue;

    if (currentSection === 'user') {
      if (key === 'name') userName = val;
      else if (key === 'email') userEmail = val;
    } else if (currentSection === 'remote' && currentSubsection) {
      const entry = remoteMap.get(currentSubsection) ?? { name: currentSubsection, url: '' };
      if (key === 'url') entry.url = val;
      else if (key === 'fetch') entry.fetch = val;
      remoteMap.set(currentSubsection, entry);
    } else if (currentSection === 'branch' && currentSubsection) {
      const entry = branchMap.get(currentSubsection) ?? { name: currentSubsection };
      if (key === 'remote') entry.remote = val;
      else if (key === 'merge') entry.merge = val;
      branchMap.set(currentSubsection, entry);
    }
  }

  return {
    branch: parseGitHeadBranch(rawHeadText),
    ...(userName ? { userName } : {}),
    ...(userEmail ? { userEmail } : {}),
    remotes: Array.from(remoteMap.values()).filter((r) => Boolean(r.url)),
    branches: Array.from(branchMap.values()).filter((b) => Boolean(b.remote || b.merge)),
  };
}

export function buildConfigRestoreCommands(
  targetGitDir: string,
  summary: ExtractedGitConfigSummary,
  worktreePath: string,
): string[] {
  const gd = shellQuoteArg(targetGitDir);
  const cmds: string[] = [
    `git --git-dir=${gd} config core.bare false`,
    `git --git-dir=${gd} config core.worktree ${shellQuoteArg(worktreePath)}`,
    `git --git-dir=${gd} config core.fileMode false`,
    `git --git-dir=${gd} config core.symlinks false`,
    `git --git-dir=${gd} config core.ignorecase true`,
  ];

  if (summary.userName) {
    cmds.push(`git --git-dir=${gd} config user.name ${shellQuoteArg(summary.userName)}`);
  }
  if (summary.userEmail) {
    cmds.push(`git --git-dir=${gd} config user.email ${shellQuoteArg(summary.userEmail)}`);
  }

  for (const remote of summary.remotes) {
    cmds.push(
      `git --git-dir=${gd} config ${shellQuoteArg(`remote.${remote.name}.url`)} ${shellQuoteArg(remote.url)}`,
    );
    const fetchSpec =
      remote.fetch || `+refs/heads/*:refs/remotes/${remote.name}/*`;
    cmds.push(
      `git --git-dir=${gd} config ${shellQuoteArg(`remote.${remote.name}.fetch`)} ${shellQuoteArg(fetchSpec)}`,
    );
  }

  for (const br of summary.branches) {
    if (br.remote) {
      cmds.push(
        `git --git-dir=${gd} config ${shellQuoteArg(`branch.${br.name}.remote`)} ${shellQuoteArg(br.remote)}`,
      );
    }
    if (br.merge) {
      cmds.push(
        `git --git-dir=${gd} config ${shellQuoteArg(`branch.${br.name}.merge`)} ${shellQuoteArg(br.merge)}`,
      );
    }
  }

  return cmds;
}

export async function measureDirectorySizeBytes(
  dirPath: string,
  runShell: ShellExecFn,
): Promise<number> {
  const q = shellQuoteArg(dirPath);
  const bytesRes = await runShell(
    `du -sb ${q} 2>/dev/null | head -n 1`,
    '/',
  ).catch(() => ({ exitCode: 1, output: '' }));
  if (bytesRes.exitCode === 0) {
    const parsed = parseDuSizeOutput(bytesRes.output, 'bytes');
    if (parsed > 0) return parsed;
  }

  const kbRes = await runShell(
    `du -sk ${q} 2>/dev/null | head -n 1`,
    '/',
  ).catch(() => ({ exitCode: 1, output: '' }));
  if (kbRes.exitCode === 0) {
    return parseDuSizeOutput(kbRes.output, 'kb');
  }
  return 0;
}

export async function extractSourceGitMetadata(
  sourceGitDir: string,
  runShell: ShellExecFn,
): Promise<ExtractedGitConfigSummary> {
  const q = shellQuoteArg(sourceGitDir);
  const [headRes, cfgRes] = await Promise.all([
    runShell(`git -c safe.directory="*" --git-dir=${q} symbolic-ref --short HEAD 2>/dev/null`, '/').catch(
      () => ({ exitCode: 1, output: '' }),
    ),
    runShell(`git -c safe.directory="*" --git-dir=${q} config --local --list 2>/dev/null`, '/').catch(
      () => ({ exitCode: 1, output: '' }),
    ),
  ]);

  if (cfgRes.exitCode === 0 && cfgRes.output.trim()) {
    const headBranch = headRes.exitCode === 0 && headRes.output.trim()
      ? headRes.output.trim()
      : undefined;
    if (headBranch) {
      return parseGitConfigListOutput(cfgRes.output, headBranch);
    }
    const rawHeadRes = await runShell(`cat ${shellQuoteArg(`${sourceGitDir}/HEAD`)} 2>/dev/null`, '/').catch(
      () => ({ exitCode: 1, output: '' }),
    );
    return parseGitConfigListOutput(
      cfgRes.output,
      parseGitHeadBranch(rawHeadRes.output),
    );
  }

  const [rawCfg, rawHead] = await Promise.all([
    runShell(`cat ${shellQuoteArg(`${sourceGitDir}/config`)} 2>/dev/null`, '/').catch(
      () => ({ exitCode: 1, output: '' }),
    ),
    runShell(`cat ${shellQuoteArg(`${sourceGitDir}/HEAD`)} 2>/dev/null`, '/').catch(
      () => ({ exitCode: 1, output: '' }),
    ),
  ]);
  return parseRawGitConfigFile(rawCfg.output, rawHead.output);
}
