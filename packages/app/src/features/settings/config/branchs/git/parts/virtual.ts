import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const gitVirtualSettings: IConfigurationSection['properties'] = {
  'git.virtualGit.storageCleanup': {
    title:            'Virtual Git Storage Cleanup',
    subCategory:      'Virtual Git Storage',
    type:             'button',
    defaultValue:     null,
    order:            80,
    tags:             ['git', 'virtual', 'storage', 'cleanup', 'orphan', 'sdcard'],
    buttonLabel:      'Clean Up Orphan Repos…',
    buttonAction:     'git.virtualGit.storageCleanup',
    markdownDescription:
      'Scan internal app storage (`.mscode_git_repos`) for orphaned Virtual Git repositories from deleted or unlinked shared-storage folders and reclaim space safely.',
  },

  'git.virtualGit.migrateWorkspace': {
    title:            'Migrate Workspace .git to Virtual Storage',
    subCategory:      'Virtual Git Storage',
    type:             'button',
    defaultValue:     null,
    order:            81,
    tags:             ['git', 'virtual', 'migrate', 'sdcard', 'storage'],
    buttonLabel:      'Migrate .git…',
    buttonAction:     'git.virtualGit.migrateWorkspace',
    markdownDescription:
      'Move the open shared-storage workspace `.git` directory into internal Virtual Git storage linked via `.mscode/.git`. Large `.git` folders (>50 MB) offer Fresh, Last N Commits, or Full options.',
  },
};
