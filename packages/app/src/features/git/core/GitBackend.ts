// src/features/git/core/GitBackend.ts

import {
  run,
  runPassive,
  isGitReadyPassive,
  runShellOutput,
  shellQuote,
  getSafeCwd,
  migrateWorkspaceGitToVirtual,
}                                                                 from './modules/gitRunner';
import { getConfig, setConfig, getUserIdentity }                  from './modules/gitConfig';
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

export const GitBackend = {
  run,
  runPassive,
  isGitReadyPassive,
  runShellOutput,
  shellQuote,
  getSafeCwd,

  // Config & Identity
  getConfig,
  setConfig,
  getUserIdentity,

  // Status & state
  getStatus,
  getStatusSummary,
  getRepoInProgressState,
  isRebasing,
  abortRebase,
  getIgnoredPaths,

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
} as const;

export type GitBackendType = typeof GitBackend;
