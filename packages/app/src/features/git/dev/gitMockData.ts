// src/features/git/dev/gitMockData.ts
// Interactive web preview mock data & datasets (NEVER runs on native Android).
// Lets users test P0–P4 Source Control UI flows in the browser preview.

import type {
  GitBranch,
  GitChangedFile,
  GitCommit,
  GitCommitChangedFile,
  GitGraphCommit,
  GitRepository,
  GitStash,
} from '../types';
import type { GitReflogEntry, GitSubmoduleEntry, GitWorktreeEntry } from '../core/parse/p3Parsers';
import type { GitRemoteInfo } from '../core/ops/remotesMgmt';
import type { SshKeyInfo } from '../core/ops/sshKeys';

export const MOCK_WS = '/workspace';

export const MOCK_UNSTAGED: GitChangedFile[] = [
  { path: `${MOCK_WS}/src/App.tsx`, name: 'App.tsx', status: 'modified' },
  { path: `${MOCK_WS}/src/main.tsx`, name: 'main.tsx', status: 'modified' },
  { path: `${MOCK_WS}/src/features/NewFeature.ts`, name: 'NewFeature.ts', status: 'untracked' },
  { path: `${MOCK_WS}/src/components/Button.tsx`, name: 'Button.tsx', status: 'modified' },
  { path: `${MOCK_WS}/src/utils/helpers.ts`, name: 'helpers.ts', status: 'deleted' },
];

export const MOCK_STAGED: GitChangedFile[] = [
  { path: `${MOCK_WS}/src/index.css`, name: 'index.css', status: 'added' },
  { path: `${MOCK_WS}/README.md`, name: 'README.md', status: 'modified' },
];

export const MOCK_CONFLICTS: GitChangedFile[] = [
  { path: `${MOCK_WS}/src/config/theme.ts`, name: 'theme.ts', status: 'conflicted', conflictKind: 'UU' },
  { path: `${MOCK_WS}/src/App.tsx`, name: 'App.tsx', status: 'conflicted', conflictKind: 'UU' },
];

export const MOCK_CONFLICT_FILE_CONTENT = `export const themeConfig = {
  mode: 'dark',
<<<<<<< HEAD (feat/git-plugin)
  accentColor: '#4fc1ff',
  borderRadius: 6,
  compactRows: true,
||||||| base
  accentColor: '#007acc',
  borderRadius: 4,
=======
  accentColor: '#73c991',
  borderRadius: 8,
  denseMode: false,
>>>>>>> origin/main
  fontFamily: 'JetBrains Mono',
};

export function getThemeLabel(isDark: boolean): string {
<<<<<<< HEAD (feat/git-plugin)
  return isDark ? 'Mono Dark+' : 'Mono Light+';
=======
  return isDark ? 'Midnight Dark' : 'Daylight';
>>>>>>> origin/main
}
`;

export const MOCK_BRANCHES: GitBranch[] = [
  { name: 'main', isCurrent: false, isRemote: false, upstream: 'origin/main', ahead: 0, behind: 2 },
  { name: 'feat/git-plugin', isCurrent: true, isRemote: false, upstream: 'origin/feat/git-plugin', ahead: 2, behind: 1 },
  { name: 'fix/navbar-bug', isCurrent: false, isRemote: false, upstream: undefined, ahead: 1, behind: 0 },
  { name: 'origin/main', isCurrent: false, isRemote: true, upstream: undefined, ahead: 0, behind: 0 },
  { name: 'origin/feat/git-plugin', isCurrent: false, isRemote: true, upstream: undefined, ahead: 0, behind: 0 },
];

export const MOCK_TAGS: string[] = ['v2.4.0', 'v2.3.1', 'v2.0.0'];

export const MOCK_STASHES: GitStash[] = [
  { index: 0, description: 'WIP on feat/git-plugin: polish mobile sheet padding' },
  { index: 1, description: 'On main: quick experiment with diff colors' },
];

export const MOCK_REPOSITORIES: GitRepository[] = [
  {
    id: MOCK_WS,
    name: 'monoide',
    path: MOCK_WS,
    branch: 'feat/git-plugin',
    ahead: 2,
    behind: 1,
    isActive: true,
  },
  {
    id: `${MOCK_WS}/packages/ui-kit`,
    name: 'ui-kit',
    path: `${MOCK_WS}/packages/ui-kit`,
    branch: 'main',
    ahead: 0,
    behind: 0,
    isActive: false,
  },
];

export const MOCK_COMMITS: GitCommit[] = [
  { hash: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', shortHash: 'a1b2c3d', message: 'feat(git): add 3-way merge editor and reflog view', author: 'cranonic', date: '18 mins ago' },
  { hash: 'b2c3d4e5f60718293a4b5c6d7e8f9012345679', shortHash: 'b2c3d4e', message: 'feat(git): add author identity switcher & settings card', author: 'monostudio-in', date: '2 hours ago' },
  { hash: 'c3d4e5f60718293a4b5c6d7e8f901234567a', shortHash: 'c3d4e5f', message: 'Merge pull request #42 from monostudio/fix-tabs', author: 'cranonic', date: '5 hours ago' },
  { hash: 'd4e5f60718293a4b5c6d7e8f901234567b', shortHash: 'd4e5f60', message: 'fix: explorer badge propagation for staged files', author: 'monostudio-in', date: '1 day ago' },
  { hash: 'e5f60718293a4b5c6d7e8f901234567c', shortHash: 'e5f6071', message: 'chore: update dependencies and icon tokens', author: 'cranonic', date: '2 days ago' },
];

export const MOCK_GRAPH_COMMITS: GitGraphCommit[] = [
  {
    ...MOCK_COMMITS[0]!,
    parents: [MOCK_COMMITS[1]!.hash],
    refs: ['HEAD -> feat/git-plugin', 'origin/feat/git-plugin'],
  },
  {
    ...MOCK_COMMITS[1]!,
    parents: [MOCK_COMMITS[2]!.hash],
    refs: [],
  },
  {
    ...MOCK_COMMITS[2]!,
    parents: [MOCK_COMMITS[3]!.hash, MOCK_COMMITS[4]!.hash],
    refs: ['main', 'origin/main', 'tag: v2.4.0'],
  },
  {
    ...MOCK_COMMITS[3]!,
    parents: [MOCK_COMMITS[4]!.hash],
    refs: ['fix/navbar-bug'],
  },
  {
    ...MOCK_COMMITS[4]!,
    parents: [],
    refs: ['tag: v2.3.1'],
  },
];

export const MOCK_COMMIT_FILES: GitCommitChangedFile[] = [
  { path: 'src/features/git/components/GitIdentityModal.tsx', name: 'GitIdentityModal.tsx', status: 'modified' },
  { path: 'src/features/git/ui/merge/MergeEditorView.tsx', name: 'MergeEditorView.tsx', status: 'added' },
  { path: 'src/features/git/ui/settings/GitIdentitySettingsCard.tsx', name: 'GitIdentitySettingsCard.tsx', status: 'added' },
  { path: 'src/legacy/oldGitPrompt.ts', name: 'oldGitPrompt.ts', status: 'deleted' },
];

export const MOCK_REMOTES: GitRemoteInfo[] = [
  {
    name: 'origin',
    fetchUrl: 'https://github.com/monostudio-in/mscode.git',
    pushUrl: 'https://github.com/monostudio-in/mscode.git',
  },
  {
    name: 'upstream',
    fetchUrl: 'git@github.com:monostudio-in/mscode-upstream.git',
    pushUrl: 'git@github.com:monostudio-in/mscode-upstream.git',
  },
];

export const MOCK_WORKTREES: GitWorktreeEntry[] = [
  { path: '/workspace', head: 'a1b2c3d', branch: 'feat/git-plugin', isDetached: false, isBare: false },
  { path: '/workspace-wt/release', head: 'c3d4e5f', branch: 'main', isDetached: false, isBare: false },
];

export const MOCK_SUBMODULES: GitSubmoduleEntry[] = [
  { name: 'mono-icons', path: 'packages/mono-icons', commit: '91ab2c3', state: 'clean', describe: 'v1.4.2' },
  { name: 'syntax-grammars', path: 'vendor/syntax-grammars', commit: '42de9f1', state: 'modified', describe: 'heads/main' },
];

export const MOCK_REFLOG: GitReflogEntry[] = [
  { hash: MOCK_COMMITS[0]!.hash, shortHash: 'a1b2c3d', selector: 'HEAD@{0}', action: 'commit', message: 'feat(git): add 3-way merge editor and reflog view', date: '18 mins ago' },
  { hash: MOCK_COMMITS[1]!.hash, shortHash: 'b2c3d4e', selector: 'HEAD@{1}', action: 'commit', message: 'feat(git): add author identity switcher & settings card', date: '2 hours ago' },
  { hash: MOCK_COMMITS[2]!.hash, shortHash: 'c3d4e5f', selector: 'HEAD@{2}', action: 'checkout', message: 'moving from main to feat/git-plugin', date: '4 hours ago' },
  { hash: MOCK_COMMITS[3]!.hash, shortHash: 'd4e5f60', selector: 'HEAD@{3}', action: 'rebase (finish)', message: 'returning to refs/heads/feat/git-plugin', date: '1 day ago' },
];

export const MOCK_SSH_KEYS: SshKeyInfo[] = [
  {
    name: 'id_ed25519',
    path: '~/.ssh/id_ed25519',
    type: 'ed25519',
    publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockDemoKeyForBrowserTestingOnly9xYz mscode@android',
  },
];

export async function injectGitMock(): Promise<void> {
  const { useGitStore, GIT_STATUS_META } = await import('../store/gitStore');
  const { useDecorationStore } = await import('@/features/explorer/store/decorationStore');
  const { useExplorerStore } = await import('@/features/explorer/store/exploreStore');

  // Ensure web preview always has a mock workspacePath if none is open yet
  if (!useExplorerStore.getState().workspacePath) {
    useExplorerStore.setState({ workspacePath: MOCK_WS });
  }

  const allFiles = [...MOCK_STAGED, ...MOCK_UNSTAGED];
  const decorations: Record<string, { badge: string; color: string; tooltip: string; propagate: boolean }> = {};
  allFiles.forEach((f) => {
    const meta = GIT_STATUS_META[f.status];
    decorations[f.path] = { badge: meta.badge, color: meta.color, tooltip: meta.label, propagate: true };
  });

  useGitStore.setState({
    isGitRepo: true,
    isLoading: false,
    error: null,
    activeRepoRoot: MOCK_WS,
    repositories: MOCK_REPOSITORIES,
    stagedFiles: MOCK_STAGED,
    unstagedFiles: MOCK_UNSTAGED,
    mergeChanges: [],
    currentBranch: 'feat/git-plugin',
    branches: MOCK_BRANCHES,
    tags: MOCK_TAGS,
    stashes: MOCK_STASHES,
    recentCommits: MOCK_COMMITS,
    hasUpstream: true,
    upstream: 'origin/feat/git-plugin',
    ahead: 2,
    behind: 1,
    commitMessage: '',
    sequencer: { kind: null, conflicts: 0 },
    authorIdentity: {
      name: 'cranonic',
      email: 'monostudio.com@gmail.com',
      scope: 'global',
      hasLocalOverride: false,
      localName: '',
      localEmail: '',
      globalName: 'cranonic',
      globalEmail: 'monostudio.com@gmail.com',
    },
  });

  useDecorationStore.getState().setDecorations(decorations);
  console.info('[gitMockData] Interactive P0–P4 mock data injected into gitStore ✓');
}