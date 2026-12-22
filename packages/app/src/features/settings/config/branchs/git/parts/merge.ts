import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const gitMergeSettings: IConfigurationSection['properties'] = {
  'git.mergeEditor': {
    title: 'Enable 3-Way Merge Editor',
    subCategory: 'Merge',
    type: 'boolean',
    defaultValue: true,
    order: 80,
    tags: ['git', 'merge', 'conflict'],
    markdownDescription: 'Open conflicted files in the built-in 3-way Merge Editor (tabs on phone, 3-pane on tablet/desktop).',
  },
  'git.autoStash': {
    title: 'Auto Stash Before Pull/Rebase',
    subCategory: 'Merge',
    type: 'boolean',
    defaultValue: false,
    order: 81,
    tags: ['git', 'merge', 'rebase', 'stash'],
    markdownDescription: 'Automatically stash uncommitted changes before pulling or rebasing and restore them afterward.',
  },
};
