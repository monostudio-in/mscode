// src/features/git/core/modules/gitRunner.ts
// Backward-compatible re-export barrel after M1 split into `core/exec/*`, `core/virtual/*`, and `core/ops/auth.ts`.

export { type GitExecMode, gitExecMode, getActiveGitExecMode, isGitReadyPassive } from '../exec/execMode';
export {
  getGitAbortEpoch,
  isGitAbortedError,
  stopActiveGitOperations,
} from '../exec/abort';
export { ensureGitInstalled } from '../exec/ensureGit';
export { shellQuote, getSafeCwd, getRelativePath, validateRepoPath, validateGitRef, redactSecrets } from '../exec/env';
export { GitError, type GitErrorCode, classifyGitError, isPushRejectedCode, toGitError } from '../exec/errors';
export { runShellOutput, withTempPatchFile } from '../exec/shell';
export { run, runPassive, runVisible } from '../exec/runner';
export { git, buildGitShellCommand, compactGitArgs, type GitArgs, type GitResult, type GitRunOptions } from '../exec/gitCommand';
export { GIT_REPOS_BASE, isSharedStorage, clearVirtualDeclined } from '../virtual/state';
export { askVirtualGitConsent } from '../virtual/consent';
export { buildVirtualExcludeShellScript } from '../virtual/exclude';
export { migrateRootVirtualPointerToMscode, resolveVirtualGitDirForRun } from '../virtual/pointer';
export { enableVirtualGit, migrateWorkspaceGitToVirtual, type EnableVirtualGitOptions } from '../virtual/enable';
export { getAuthPrefix, getAuthArgs } from '../ops/auth';