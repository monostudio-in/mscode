import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const gitStashSettings: IConfigurationSection['properties'] = {
  'git.stashIncludeUntracked': {
    title:            'Stash Untracked Files',
    subCategory:      'Stash',
    type:             'boolean',
    defaultValue:     true,
    order:            50,
    tags:             ['git', 'stash'],
    markdownDescription:
      'Include untracked files when stashing changes (`git stash --include-untracked`).',
  },
};
