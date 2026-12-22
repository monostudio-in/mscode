import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const gitRemoteSettings: IConfigurationSection['properties'] = {
  // AUTO FETCH
  'git.autofetch': {
    title:            'Auto Fetch',
    subCategory:      'Auto Fetch',
    type:             'boolean',
    defaultValue:     false,
    order:            20,
    tags:             ['git', 'fetch', 'remote'],
    markdownDescription:
      'Automatically fetch changes from the remote server in the background.\n\n> Requires network access. The interval is controlled by `#git.autofetchPeriod#`.',
  },

  'git.autofetchPeriod': {
    title:            'Auto Fetch Period (seconds)',
    subCategory:      'Auto Fetch',
    type:             'number',
    defaultValue:     180,
    minimum:          30,
    maximum:          3600,
    order:            21,
    tags:             ['git', 'fetch', 'remote'],
    markdownDescription:
      'How often (in seconds) to automatically fetch from the remote when `#git.autofetch#` is enabled.\n\n- Default: `180` (3 minutes)\n- Minimum: `30` seconds',
  },

  // SYNC (PULL / PUSH)
  'git.confirmSync': {
    title:            'Confirm Before Sync',
    subCategory:      'Sync',
    type:             'boolean',
    defaultValue:     true,
    order:            30,
    tags:             ['git', 'sync'],
    markdownDescription:
      'Show a confirmation dialog before synchronizing (pull + push) a branch.',
  },

  'git.rebaseWhenSync': {
    title:            'Rebase When Syncing',
    subCategory:      'Sync',
    type:             'boolean',
    defaultValue:     false,
    order:            31,
    tags:             ['git', 'sync', 'rebase'],
    markdownDescription:
      'Use `git rebase` instead of `git merge` when syncing branches.\n\n> This keeps the commit history linear.',
  },

  'git.fetchOnPull': {
    title:            'Fetch Before Pull',
    subCategory:      'Sync',
    type:             'boolean',
    defaultValue:     false,
    order:            32,
    tags:             ['git', 'pull', 'fetch'],
    markdownDescription:
      'Run `git fetch` before every `git pull` to get the latest remote state first.',
  },

  'git.pruneOnFetch': {
    title:            'Prune on Fetch',
    subCategory:      'Sync',
    type:             'boolean',
    defaultValue:     false,
    order:            33,
    tags:             ['git', 'fetch', 'remote'],
    markdownDescription:
      'Prune deleted remote branches when fetching (`git fetch --prune`).',
  },

  'git.pullBeforePush': {
    title:            'Pull Before Push',
    subCategory:      'Sync',
    type:             'boolean',
    defaultValue:     false,
    order:            34,
    tags:             ['git', 'push', 'pull'],
    markdownDescription:
      'Automatically pull from the remote before pushing, to reduce the chance of rejected pushes.',
  },

  // FORCE PUSH (P0)
  'git.allowForcePush': {
    title:            'Allow Force Push',
    subCategory:      'Sync',
    type:             'boolean',
    defaultValue:     false,
    order:            35,
    tags:             ['git', 'push', 'force'],
    markdownDescription:
      'Enable **Force Push** actions in Source Control menus and push-rejected recovery toasts.',
  },

  'git.useForcePushWithLease': {
    title:            'Use Force Push With Lease',
    subCategory:      'Sync',
    type:             'boolean',
    defaultValue:     true,
    order:            36,
    tags:             ['git', 'push', 'force'],
    markdownDescription:
      'Use `--force-with-lease` instead of raw `--force` to avoid overwriting teammates’ new commits on the remote.',
  },

  'git.confirmForcePush': {
    title:            'Confirm Force Push',
    subCategory:      'Sync',
    type:             'boolean',
    defaultValue:     true,
    order:            37,
    tags:             ['git', 'push', 'force'],
    markdownDescription:
      'Always show a confirmation modal before executing a Force Push.',
  },

  'git.followTagsWhenSync': {
    title:            'Follow Tags When Syncing',
    subCategory:      'Sync',
    type:             'boolean',
    defaultValue:     false,
    order:            38,
    tags:             ['git', 'sync', 'tags', 'push'],
    markdownDescription:
      'Automatically push annotated tags reachable from pushed commits during Sync (`--follow-tags`).',
  },

  'git.showPushSuccessNotification': {
    title:            'Show Push Success Notification',
    subCategory:      'Sync',
    type:             'boolean',
    defaultValue:     false,
    order:            39,
    tags:             ['git', 'push', 'notification'],
    markdownDescription:
      'Show a toast notification after every successful push operation.',
  },
};
