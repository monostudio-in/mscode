// src/features/git/types.ts
// ─── All shared types for the git feature ─────────────────────────────────────

export type GitFileStatus =
  | 'modified'
  | 'untracked'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'conflicted';

export interface GitChangedFile {
  path:     string;
  name:     string;
  status:   GitFileStatus;
  oldPath?: string;
  isDirectory?: boolean;
}

export interface GitCommitChangedFile {
  path:     string;
  name:     string;
  status:   'added' | 'modified' | 'deleted' | 'renamed';
  oldPath?: string;
}

export interface GitBranch {
  name:      string;
  isRemote:  boolean;
  isCurrent: boolean;
  upstream?: string;
  ahead:     number;
  behind:    number;
}

export interface GitCommit {
  hash:      string;
  shortHash: string;
  message:   string;
  author:    string;
  date:      string;
}

export interface GitGraphCommit extends GitCommit {
  parents: string[];
  refs:    string[];
}

export interface GitStash {
  index: number;
  description: string;
}

export interface GitRepository {
  id:        string;
  name:      string;
  path:      string;
  branch:    string;
  ahead:     number;
  behind:    number;
  isParent?: boolean;
  isActive?: boolean;
}

export type GitSortMode = 'discovery' | 'name' | 'path' | 'status';

export interface GitStatusMetadata {
  badge: string;
  color: string;
  label: string;
  decoration: 'normal' | 'line-through';
  style: 'normal' | 'italic';
}

export const GIT_STATUS_META: Record<GitFileStatus, GitStatusMetadata> = {
  modified:   { badge: 'M', color: '#e2c08d', label: 'Modified',   decoration: 'normal',       style: 'normal' },
  untracked:  { badge: 'U', color: '#73c991', label: 'Untracked',  decoration: 'normal',       style: 'normal' },
  added:      { badge: 'A', color: '#73c991', label: 'Added',      decoration: 'normal',       style: 'normal' },
  deleted:    { badge: 'D', color: '#f44747', label: 'Deleted',    decoration: 'line-through', style: 'normal' },
  renamed:    { badge: 'R', color: '#4fc1ff', label: 'Renamed',    decoration: 'normal',       style: 'normal' },
  conflicted: { badge: 'C', color: '#e06c75', label: 'Conflicted', decoration: 'normal',       style: 'italic' },
};

export interface UISlice {
  commitMessage:    string;
  showRepositories: boolean;
  showChanges:      boolean;
  sortMode:         GitSortMode;

  stagedSectionExpanded:   boolean;
  unstagedSectionExpanded: boolean;
  expandedChangeFolders:   Record<string, true>;

  setCommitMessage:             (msg: string) => void;
  toggleRepositories:           () => void;
  toggleChanges:                () => void;
  setSortMode:                  (mode: GitSortMode) => void;
  setStagedSectionExpanded:     (v: boolean) => void;
  setUnstagedSectionExpanded:   (v: boolean) => void;
  setChangeFolderExpanded:      (path: string, expanded: boolean) => void;
  setExpandedChangeFolders:     (paths: string[], expanded: boolean) => void;
  replaceExpandedChangeFolders: (map: Record<string, true>) => void;
}

export interface StatusSlice {
  isGitRepo:              boolean;
  isLoading:              boolean;
  isRebasing:             boolean;
  isMerging:              boolean;
  hasConflicts:           boolean;
  ahead:                  number;
  behind:                 number;
  upstream?:              string;
  error:                  string | null;
  stagedFiles:            GitChangedFile[];
  unstagedFiles:          GitChangedFile[];
  hasUpstream:            boolean;
  repositories:           GitRepository[];
  stashes:                GitStash[];
  tags:                   string[];
  showPartiallyStaged:    boolean;
  activeRepoRoot:         string | null;
  isParentRepo:           boolean;
  detectedParentRepoPath: string | null;
  hasLocalRepo:           boolean;

  refresh:                  (opts?: { userInitiated?: boolean }) => Promise<void>;
  openParentRepoForSession: (parentPath?: string) => Promise<void>;
  selectRepository:         (repoPath: string) => Promise<void>;

  stageFile:    (path: string) => Promise<void>;
  unstageFile:  (path: string) => Promise<void>;
  stageAll:     () => Promise<void>;
  unstageAll:   () => Promise<void>;
  discardFile:  (path: string) => Promise<void>;
  discardAll:   () => Promise<void>;

  stash:          (opts?: { includeUntracked?: boolean; staged?: boolean }) => Promise<void>;
  applyStash:     (latest?: boolean) => Promise<void>;
  popStash:       (latest?: boolean) => Promise<void>;
  dropStash:      () => Promise<void>;
  dropAllStashes: () => Promise<void>;
  viewStash:      (index?: number) => Promise<void>;
}

export interface BranchSlice {
  currentBranch: string;
  branches:      GitBranch[];

  checkout:           (branch: string) => Promise<void>;
  openBranchPalette:  () => Promise<void>;
  checkoutViaPalette: () => Promise<void>;

  mergeBranch:        () => Promise<void>;
  rebaseBranch:       () => Promise<void>;
  createBranch:       () => Promise<void>;
  createBranchFrom:   () => Promise<void>;
  renameBranch:       () => Promise<void>;
  deleteBranch:       () => Promise<void>;
  deleteRemoteBranch: () => Promise<void>;
}

export interface CommitSlice {
  recentCommits:    GitCommit[];
  commitFilesCache: Record<string, GitCommitChangedFile[]>;

  _executePostCommit:  () => Promise<void>;
  _validateUserConfig: (cwd: string) => Promise<boolean>;

  fetchCommitFiles: (hash: string) => Promise<GitCommitChangedFile[]>;
  commit:           (opts?: { all?: boolean; signoff?: boolean }) => Promise<void>;
  commitAmend:      (opts?: { all?: boolean; signoff?: boolean }) => Promise<void>;

  commitAndPush:    () => Promise<void>;
  commitAndSync:    () => Promise<void>;
  undoLastCommit:   () => Promise<void>;
  cherryPickCommit: (hash: string) => Promise<void>;
  revertCommit:     (hash: string) => Promise<void>;

  abortRebase:      () => Promise<void>;
}

export interface RemoteSlice {
  fetch:        () => Promise<void>;
  fetchPrune:   () => Promise<void>;
  fetchAll:     () => Promise<void>;
  pull:         () => Promise<void>;
  pullRebase:   () => Promise<void>;
  pullFrom:     () => Promise<void>;
  push:         () => Promise<void>;
  pushTo:       () => Promise<void>;
  sync:         () => Promise<void>;
  addRemote:    () => Promise<void>;
  removeRemote: () => Promise<void>;
}

export interface RepoSlice {
  initRepo:      () => Promise<void>;
  cloneRepo:     () => Promise<void>;
  publishBranch: () => Promise<void>;

  createTag:     () => Promise<void>;
  deleteTag:     () => Promise<void>;
  pushTags:      () => Promise<void>;
}

export type GitState =
  UISlice &
  StatusSlice &
  BranchSlice &
  CommitSlice &
  RemoteSlice &
  RepoSlice;