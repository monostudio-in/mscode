import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const gitGeneralSettings: IConfigurationSection['properties'] = {
  'git.enabled': {
    title:            'Enable Git',
    subCategory:      'General',
    type:             'boolean',
    defaultValue:     true,
    order:            1,
    tags:             ['git', 'general'],
    markdownDescription: 'Whether git integration is enabled.',
  },

  'git.defaultBranchName': {
    title:            'Default Branch Name',
    subCategory:      'General',
    type:             'string',
    defaultValue:     'main',
    order:            2,
    tags:             ['git', 'branch'],
    markdownDescription:
      'The default branch name when initializing a new repository.\n\n> Common values: `main`, `master`, `trunk`',
  },

  'git.ignoreLimitWarning': {
    title:            'Ignore File Limit Warning',
    subCategory:      'General',
    type:             'boolean',
    defaultValue:     false,
    order:            3,
    tags:             ['git', 'performance'],
    markdownDescription:
      'Suppresses the "too many files" warning when a repository contains more files than the status limit.',
  },

  'git.statusLimit': {
    title:            'Status File Limit',
    subCategory:      'General',
    type:             'number',
    defaultValue:     10000,
    minimum:          100,
    maximum:          100000,
    order:            4,
    tags:             ['git', 'performance'],
    markdownDescription:
      'The maximum number of changes that Git will show. If exceeded, a warning is shown.',
  },

  'git.openRepositoryInParentFolders': {
    title:            'Open Repository in Parent Folders',
    subCategory:      'General',
    type:             'select',
    defaultValue:     'prompt',
    order:            5,
    tags:             ['git', 'repository', 'parent'],
    markdownDescription:
      'Controls whether a Git repository in a parent folder should be opened when the currently opened folder does not contain its own `.git` directory.',
    enum:             ['prompt', 'always', 'never'],
    enumItemLabels:   ['Prompt (Default)', 'Always', 'Never'],
    enumDescriptions: [
      'Ask once per folder/session before opening a Git repository found in a parent folder.',
      'Automatically open a Git repository found in a parent folder.',
      'Never open repositories from parent folders; only use repositories inside the opened folder.',
    ],
  },

  'git.repositoryScanMaxDepth': {
    title:            'Repository Scan Max Depth',
    subCategory:      'General',
    type:             'number',
    defaultValue:     1,
    minimum:          0,
    maximum:          10,
    order:            6,
    tags:             ['git', 'repository', 'scan', 'nested'],
    markdownDescription:
      'Controls how many subfolder levels deep Source Control scans for nested Git repositories when opening a folder (default `1`). Set to `0` to disable subfolder scanning.',
  },

  'git.operationTimeoutSec': {
    title:            'Operation Timeout (seconds)',
    subCategory:      'General',
    type:             'number',
    defaultValue:     120,
    minimum:          10,
    maximum:          600,
    order:            7,
    tags:             ['git', 'performance', 'timeout'],
    markdownDescription:
      'Maximum time (in seconds) allowed for a single Git command before aborting it.',
  },

  'git.optionalLocks': {
    title:            'Use Optional Locks',
    subCategory:      'General',
    type:             'boolean',
    defaultValue:     false,
    order:            8,
    tags:             ['git', 'performance', 'lock'],
    markdownDescription:
      'Allow read-only Git commands (like `status`) to take optional locks on the index. Disabled by default to prevent stale `.git/index.lock` errors on mobile.',
  },

  'git.trustAllRepositories': {
    title:            'Trust Repositories on Shared Storage',
    subCategory:      'General',
    type:             'boolean',
    defaultValue:     false,
    order:            9,
    tags:             ['git', 'safe', 'directory', 'ownership', 'trust'],
    markdownDescription:
      'When Git reports a dubious ownership error, automatically offer or trust the repository path in global `safe.directory`.',
  },
};
