// src/features/git/core/GitBackend.ts

import {
  run,
  runPassive,
  isGitReadyPassive,
  runShellOutput,
  shellQuote,
  getSafeCwd,
  migrateWorkspaceGitToVirtual,
  git,
}                                                                 from './modules/gitRunner';
import { getConfig, setConfig, unsetConfig, getUserIdentity, getDetailedUserIdentity } from './modules/gitConfig';
import {
  getStatus,
  getStatusSummary,
  getRepoInProgressState,
  isRebasing,
  abortRebase,
  getIgnoredPaths,
}                                                                 from './modules/gitStatus';
import {
  getCurrentBranch, listBranches, checkout, createBranch,
  deleteBranch, deleteRemoteBranch, renameBranch,
  merge, rebase,
}                                                                 from './modules/gitBranches';
import {
  stage, stageAll, unstage, unstageAll, discard, applyPatch,
}                                                                 from './modules/gitStaging';
import {
  commit, commitAmend, undoLastCommit, getRecentCommits,
  getCommitFiles, getCommitParentHash, getFileHistory,
  getCommitGraph, cherryPick, revertCommit, hasHeadCommit,
}                                                                 from './modules/gitCommits';
import {
  getRemotes, fetch, fetchPrune, fetchAll, pull, pullRebase,
  pullFrom, push, pushTo, pushSetUpstream,
  addRemote, removeRemote,
}                                                                 from './modules/gitRemotes';
import { init, clone, createGithubRepo }                          from './modules/gitRepo';
import {
  getStashes, getStashFiles, stash, stashApply,
  stashPop, stashDrop, stashClear,
}                                                                 from './modules/gitStash';
import { getTags, createTag, deleteTag, pushTags }                from './modules/gitTags';
import { getFileContent }                                         from './modules/gitDiff';
import { getFileBlame }                                           from './modules/gitBlame';
import {
  getSequencerState,
  mergeAbort,
  mergeContinue,
  rebaseContinue,
  rebaseSkip,
  rebaseAbort,
  cherryPickContinue,
  cherryPickAbort,
  revertContinue,
  revertAbort,
  acceptConflictSide,
  hasConflictMarkers,
}                                                                 from './ops/sequencer';
import {
  resetToRef,
  createBackupRef,
  countCommitsDroppedByReset,
  checkRepoIndexLock,
  removeRepoIndexLock,
}                                                                 from './ops/reset';
import { pushForce }                                              from './ops/pushForce';
import { appendToGitignore, buildIgnorePattern, untrackCached }   from './ops/ignore';
import { trustRepository }                                        from './ops/trust';
import { readCommitTemplate }                                     from './ops/commitTemplate';
import { commitWithOptions, appendCoAuthorTrailers }              from './ops/commitOptions';
import {
  stageAllTracked,
  stageAllUntracked,
  stageMany,
  unstageMany,
  moveUntrackedToTrash,
}                                                                 from './ops/discardSafe';
import { checkoutDetached }                                       from './ops/checkoutRef';
import { listRemotesDetailed, renameRemote, setRemoteUrl }          from './ops/remotesMgmt';
import {
  generateRandomBranchName,
  isProtectedBranch,
  listMergedBranches,
  pruneMergedBranches,
  compareRefs,
}                                                                 from './ops/branchTools';
import { getCommitParents, revertMergeCommit }                    from './ops/revertMerge';
import { createDiscardSnapshot, restoreDiscardSnapshot }          from './ops/safeDiscard';
import { getConflictStages, parseConflictBlocks, applyMergeBlockChoice } from './ops/mergeEditor';
import { listWorktrees, addWorktree, removeWorktree }             from './ops/worktrees';
import { listSubmodules, updateSubmodules, syncSubmodules }       from './ops/submodules';
import { getReflog, restoreReflogEntry }                          from './ops/reflog';
import { listSshKeys, generateEd25519Key }                        from './ops/sshKeys';
import { parseRemoteRepoUrl, getCommitRemoteUrl }                 from './hosting/hostingProvider';

export const GitBackend = {
  run,
  runPassive,
  isGitReadyPassive,
  runShellOutput,
  shellQuote,
  getSafeCwd,
  git,

  // Config & Identity
  getConfig,
  setConfig,
  unsetConfig,
  getUserIdentity,
  getDetailedUserIdentity,

  // Status & state
  getStatus,
  getStatusSummary,
  getRepoInProgressState,
  getSequencerState,
  isRebasing,
  abortRebase,
  getIgnoredPaths,

  // Sequencer & conflict resolution (P0)
  mergeAbort,
  mergeContinue,
  rebaseContinue,
  rebaseSkip,
  rebaseAbort,
  cherryPickContinue,
  cherryPickAbort,
  revertContinue,
  revertAbort,
  acceptConflictSide,
  hasConflictMarkers,

  // Reset & Lock recovery (P0)
  resetToRef,
  createBackupRef,
  countCommitsDroppedByReset,
  checkRepoIndexLock,
  removeRepoIndexLock,

  // Branches
  getCurrentBranch,
  listBranches,
  checkout,
  createBranch,
  deleteBranch,
  deleteRemoteBranch,
  renameBranch,
  merge,
  rebase,

  // Staging & Patching
  stage,
  stageAll,
  unstage,
  unstageAll,
  discard,
  applyPatch,

  // Commits & History
  commit,
  commitAmend,
  undoLastCommit,
  getRecentCommits,
  getCommitFiles,
  getCommitParentHash,
  getFileHistory,
  getCommitGraph,
  cherryPick,
  revertCommit,
  hasHeadCommit,

  // Remote operations
  getRemotes,
  fetch,
  fetchPrune,
  fetchAll,
  pull,
  pullRebase,
  pullFrom,
  push,
  pushForce,
  pushTo,
  pushSetUpstream,
  addRemote,
  removeRemote,

  // Repository lifecycle
  init,
  clone,
  createGithubRepo,
  migrateWorkspaceGitToVirtual,

  // Stash
  getStashes,
  getStashFiles,
  stash,
  stashApply,
  stashPop,
  stashDrop,
  stashClear,

  // Tags
  getTags,
  createTag,
  deleteTag,
  pushTags,

  // Diff & Blame
  getFileContent,
  getFileBlame,

  // P1 operations
  appendToGitignore,
  buildIgnorePattern,
  untrackCached,
  trustRepository,
  readCommitTemplate,
  commitWithOptions,
  appendCoAuthorTrailers,
  stageAllTracked,
  stageAllUntracked,
  stageMany,
  unstageMany,
  moveUntrackedToTrash,
  checkoutDetached,

  // P2–P4 operations
  listRemotesDetailed,
  renameRemote,
  setRemoteUrl,
  generateRandomBranchName,
  isProtectedBranch,
  listMergedBranches,
  pruneMergedBranches,
  compareRefs,
  getCommitParents,
  revertMergeCommit,
  createDiscardSnapshot,
  restoreDiscardSnapshot,
  getConflictStages,
  parseConflictBlocks,
  applyMergeBlockChoice,
  listWorktrees,
  addWorktree,
  removeWorktree,
  listSubmodules,
  updateSubmodules,
  syncSubmodules,
  getReflog,
  restoreReflogEntry,
  listSshKeys,
  generateEd25519Key,
  parseRemoteRepoUrl,
  getCommitRemoteUrl,
} as const;

export type GitBackendType = typeof GitBackend;
