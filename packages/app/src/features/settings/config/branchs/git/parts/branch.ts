import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const gitBranchSettings: IConfigurationSection['properties'] = {
  'git.branchSortOrder': {
    title:            'Branch Sort Order',
    subCategory:      'Branch',
    type:             'select',
    defaultValue:     'committerdate',
    order:            40,
    tags:             ['git', 'branch'],
    markdownDescription:
      'Controls the sort order when showing branches in the branch picker.',
    enum:             ['committerdate', 'name', 'creatordate'],
    enumItemLabels:   ['Last commit date', 'Name (alphabetical)', 'Branch creation date'],
  },

  'git.branchPrefix': {
    title:            'Branch Name Prefix',
    subCategory:      'Branch',
    type:             'string',
    defaultValue:     '',
    order:            41,
    tags:             ['git', 'branch'],
    markdownDescription:
      'A string prefix that is always prepended when creating a new branch.\n\n> Example: `feat/` → new branch input becomes `feat/my-feature`',
  },

  'git.branchWhitespaceChar': {
    title:            'Branch Whitespace Character',
    subCategory:      'Branch',
    type:             'string',
    defaultValue:     '-',
    order:            42,
    tags:             ['git', 'branch'],
    markdownDescription:
      'The character used to replace spaces when creating a new branch name.\n\n> Example: `my feature` becomes `my-feature`',
  },

  'git.branchValidationRegex': {
    title:            'Branch Name Validation Regex',
    subCategory:      'Branch',
    type:             'string',
    defaultValue:     '',
    order:            43,
    tags:             ['git', 'branch'],
    markdownDescription:
      'A regular expression to validate new branch names.\n\n> Leave empty to disable validation.\n\n**Example:** `^[a-z0-9/_-]+$` allows only lowercase letters, numbers, slashes and dashes.',
  },

  'git.checkoutType': {
    title:            'Checkout Branch Type',
    subCategory:      'Branch',
    type:             'select',
    defaultValue:     'all',
    order:            44,
    tags:             ['git', 'branch', 'checkout'],
    markdownDescription:
      'Controls which types of branches appear in the **Checkout to...** branch picker.',
    enum:             ['all', 'local', 'remote', 'tags'],
    enumItemLabels:   ['All branches & tags', 'Local branches only', 'Remote branches only', 'Tags only'],
  },

  'git.confirmBranchDelete': {
    title:            'Confirm Branch Delete',
    subCategory:      'Branch',
    type:             'boolean',
    defaultValue:     true,
    order:            45,
    tags:             ['git', 'branch'],
    markdownDescription:
      'Show a confirmation dialog before deleting a branch.',
  },

  'git.branchRandomName.enable': {
    title:            'Suggest Random Branch Name',
    subCategory:      'Branch',
    type:             'boolean',
    defaultValue:     false,
    order:            46,
    tags:             ['git', 'branch', 'random'],
    markdownDescription:
      'Offer a generated random branch name (e.g., `swift-falcon-412`) when creating a new branch.',
  },

  'git.branchProtection': {
    title:            'Protected Branches',
    subCategory:      'Branch',
    type:             'array',
    defaultValue:     [],
    order:            47,
    tags:             ['git', 'branch', 'protection', 'main'],
    markdownDescription:
      'Branch name patterns (e.g., `main`, `release/*`) that trigger a warning before committing directly.',
  },

  'git.branchProtectionPrompt': {
    title:            'Branch Protection Prompt',
    subCategory:      'Branch',
    type:             'select',
    defaultValue:     'alwaysPrompt',
    order:            48,
    tags:             ['git', 'branch', 'protection'],
    enum:             ['alwaysPrompt', 'alwaysCommitToNewBranch', 'alwaysCommit'],
    enumItemLabels:   ['Always Prompt', 'Always Commit to New Branch', 'Always Commit'],
    markdownDescription:
      'Action taken when committing directly onto a branch listed in `#git.branchProtection#`.',
  },

  'git.pruneMergedBranches.confirm': {
    title:            'Confirm Pruning Merged Branches',
    subCategory:      'Branch',
    type:             'boolean',
    defaultValue:     true,
    order:            49,
    tags:             ['git', 'branch', 'prune'],
    markdownDescription:
      'Ask for confirmation before deleting merged local branches during Prune Merged Branches.',
  },
};
