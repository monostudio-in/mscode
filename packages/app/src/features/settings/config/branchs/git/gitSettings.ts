// src/features/settings/config/branchs/git/gitSettings.ts
// Composed from domain parts (preserves all 39 existing keys + adds 5 P0 keys).

import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';
import { gitGeneralSettings } from './parts/general';
import { gitCommitSettings }  from './parts/commit';
import { gitRemoteSettings }  from './parts/remote';
import { gitBranchSettings }  from './parts/branch';
import { gitStashSettings }   from './parts/stash';
import { gitChangesSettings } from './parts/changes';
import { gitBlameSettings }     from './parts/blame';
import { gitVirtualSettings }   from './parts/virtual';
import { gitGraphSettings }     from './parts/graph';
import { gitMergeSettings }     from './parts/merge';
import { gitWorktreesSettings } from './parts/worktrees';
import { gitTimelineSettings }  from './parts/timeline';

export const gitSection: IConfigurationSection = {
  id:    'git',
  title: 'Source Control',
  order: 50,
  properties: {
    ...gitGeneralSettings,
    ...gitCommitSettings,
    ...gitRemoteSettings,
    ...gitBranchSettings,
    ...gitStashSettings,
    ...gitChangesSettings,
    ...gitGraphSettings,
    ...gitBlameSettings,
    ...gitMergeSettings,
    ...gitWorktreesSettings,
    ...gitTimelineSettings,
    ...gitVirtualSettings,
  },
};