import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const gitCommitSettings: IConfigurationSection['properties'] = {
  'git.enableSmartCommit': {
    title:            'Enable Smart Commit',
    subCategory:      'Commit',
    type:             'boolean',
    defaultValue:     false,
    order:            10,
    tags:             ['git', 'commit'],
    markdownDescription:
      'Commit all changes when there are no staged changes.\n\nWhen enabled, clicking **Commit** with nothing staged will automatically stage and commit all modified tracked files.',
  },

  'git.smartCommitChanges': {
    title:            'Smart Commit Changes',
    subCategory:      'Commit',
    type:             'select',
    defaultValue:     'all',
    order:            11,
    tags:             ['git', 'commit'],
    markdownDescription:
      'Controls which changes are committed when `#git.enableSmartCommit#` is enabled and there are no staged changes.',
    enum:             ['all', 'tracked'],
    enumItemLabels:   ['All changes', 'Tracked changes only'],
    enumDescriptions: [
      'Stage and commit all modified and untracked files.',
      'Stage and commit only already-tracked (modified) files — ignores new untracked files.',
    ],
  },

  'git.postCommitCommand': {
    title:            'Post-Commit Command',
    subCategory:      'Commit',
    type:             'select',
    defaultValue:     'none',
    order:            12,
    tags:             ['git', 'commit', 'sync'],
    markdownDescription:
      'Runs a git command after every successful commit.',
    enum:             ['none', 'push', 'sync'],
    enumItemLabels:   ['None', 'Push', 'Sync (Pull then Push)'],
    enumDescriptions: [
      'Do nothing after committing.',
      'Run `git push` after committing.',
      'Run pull first, then push after committing.',
    ],
  },

  'git.requireGitUserConfig': {
    title:            'Require Git User Config',
    subCategory:      'Commit',
    type:             'boolean',
    defaultValue:     true,
    order:            13,
    tags:             ['git', 'commit'],
    markdownDescription:
      'Require `user.name` and `user.email` to be set in git config before allowing a commit.\n\n> Sign in to GitHub to set these automatically.',
  },

  'git.inputValidation': {
    title:            'Commit Message Validation',
    subCategory:      'Commit',
    type:             'select',
    defaultValue:     'warn',
    order:            14,
    tags:             ['git', 'commit'],
    markdownDescription:
      'Controls when to show a validation warning in the commit message input box.',
    enum:             ['always', 'warn', 'off'],
    enumItemLabels:   ['Always show', 'Warn only', 'Off'],
    enumDescriptions: [
      'Always show the character count indicator.',
      'Show a warning indicator when the message exceeds the limit.',
      'Never show commit message validation.',
    ],
  },

  'git.inputValidationLength': {
    title:            'Commit Message Max Length',
    subCategory:      'Commit',
    type:             'number',
    defaultValue:     72,
    minimum:          20,
    maximum:          500,
    order:            15,
    tags:             ['git', 'commit'],
    markdownDescription:
      'The maximum number of characters in the commit message subject line before a warning is shown.',
  },

  'git.useCommitInputAsStashMessage': {
    title:            'Use Commit Input as Stash Message',
    subCategory:      'Commit',
    type:             'boolean',
    defaultValue:     false,
    order:            16,
    tags:             ['git', 'commit', 'stash'],
    markdownDescription:
      'Use the commit message text box content as the stash description when running **Stash**.',
  },

  'git.useEditorAsCommitInput': {
    title:            'Use Editor as Commit Input',
    subCategory:      'Commit',
    type:             'boolean',
    defaultValue:     false,
    order:            17,
    tags:             ['git', 'commit', 'editor'],
    markdownDescription:
      'Open a dedicated commit message editor modal/tab (`COMMIT_EDITMSG`) when committing with an empty input box or pressing Expand.',
  },

  'git.commitMessageHistory.size': {
    title:            'Commit Message History Size',
    subCategory:      'Commit',
    type:             'number',
    defaultValue:     20,
    minimum:          5,
    maximum:          100,
    order:            18,
    tags:             ['git', 'commit', 'history'],
    markdownDescription:
      'Maximum number of recent commit messages remembered per repository for quick recall (Alt+Up/Down or History sheet).',
  },

  'git.commitTemplate': {
    title:            'Commit Message Template Path',
    subCategory:      'Commit',
    type:             'string',
    defaultValue:     '',
    order:            19,
    tags:             ['git', 'commit', 'template'],
    markdownDescription:
      'Optional path to a commit message template file. Leave empty to follow `git config commit.template`.',
  },

  'git.showCommitOptions': {
    title:            'Show Commit Options Button',
    subCategory:      'Commit',
    type:             'boolean',
    defaultValue:     true,
    order:            19.1,
    tags:             ['git', 'commit', 'options'],
    markdownDescription:
      'Show quick action buttons (Message History, Expand Editor, Commit Options) in the Source Control commit box.',
  },

  'git.addCoAuthorTrailer': {
    title:            'Default Co-Author Trailer',
    subCategory:      'Commit',
    type:             'string',
    defaultValue:     '',
    order:            19.2,
    tags:             ['git', 'commit', 'coauthor'],
    markdownDescription:
      'Optional default `Name <email>` appended as a `Co-authored-by:` trailer when enabled in Commit Options.',
  },

  'git.verboseCommit': {
    title:            'Verbose Commits',
    subCategory:      'Commit',
    type:             'boolean',
    defaultValue:     false,
    order:            19.3,
    tags:             ['git', 'commit', 'verbose'],
    markdownDescription:
      'Pass `--verbose` to `git commit` by default.',
  },

  'git.authorIdentity': {
    title:            'Git Author Identity',
    subCategory:      'Commit',
    type:             'string',
    defaultValue:     '',
    order:            13.1,
    tags:             ['git', 'identity', 'author', 'user.name', 'user.email', 'global', 'local'],
    markdownDescription:
      'View and change your commit author `user.name` and `user.email` globally or for the active repository only.',
  },
};
