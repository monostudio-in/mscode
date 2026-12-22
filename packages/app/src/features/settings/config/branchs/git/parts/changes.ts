import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const gitChangesSettings: IConfigurationSection['properties'] = {
  // DECORATIONS
  'git.decorations.enabled': {
    title:            'File Decorations',
    subCategory:      'Decorations',
    type:             'boolean',
    defaultValue:     true,
    order:            60,
    tags:             ['git', 'explorer', 'decorations'],
    markdownDescription:
      'Show git status badges (`M`, `U`, `A`, `D`) on files and folders in the Explorer.',
  },

  'git.untrackedChanges': {
    title:            'Untracked Files Position',
    subCategory:      'Decorations',
    type:             'select',
    defaultValue:     'mixed',
    order:            61,
    tags:             ['git', 'decorations'],
    markdownDescription:
      'Controls where untracked files appear in the **Changes** section.',
    enum:             ['mixed', 'separate', 'hidden'],
    enumItemLabels:   ['Mixed with changes', 'Separate section', 'Hidden'],
    enumDescriptions: [
      'Untracked files appear in the same **Changes** list as modified files.',
      'Untracked files appear in their own **Untracked** section.',
      'Untracked files are not shown in the Source Control panel.',
    ],
  },

  'git.changes.showFileIcons': {
    title:            'Changes: File Icons',
    subCategory:      'Decorations',
    type:             'select',
    defaultValue:     'sameAsExplorer',
    order:            61.5,
    tags:             ['git', 'decorations', 'icons'],
    markdownDescription:
      'Controls file icons in the Source Control **Changes** tree.\n\nDefaults to the same behaviour as the Explorer (`#workbench.explorer.showFileIcons#`).',
    enum:             ['sameAsExplorer', 'show', 'hide'],
    enumItemLabels:   ['Same as Explorer', 'Show icons', "Don't show"],
    enumDescriptions: [
      'Follow `#workbench.explorer.showFileIcons#`.',
      'Always show file icons in the Changes list.',
      'Never show file icons in the Changes list.',
    ],
  },

  'git.changes.showFolderIcons': {
    title:            'Changes: Folder Icons',
    subCategory:      'Decorations',
    type:             'select',
    defaultValue:     'sameAsExplorer',
    order:            61.6,
    tags:             ['git', 'decorations', 'icons'],
    markdownDescription:
      'Controls folder icons in the Source Control **Changes** tree.\n\nDefaults to the same behaviour as the Explorer (`#workbench.explorer.showFolderIcons#`).',
    enum:             ['sameAsExplorer', 'show', 'hide'],
    enumItemLabels:   ['Same as Explorer', 'Show icons', "Don't show"],
    enumDescriptions: [
      'Follow `#workbench.explorer.showFolderIcons#`.',
      'Always show folder icons in the Changes list.',
      'Never show folder icons in the Changes list.',
    ],
  },

  'git.countBadge': {
    title:            'Activity Bar Badge',
    subCategory:      'Decorations',
    type:             'select',
    defaultValue:     'all',
    order:            62,
    tags:             ['git', 'decorations', 'badge'],
    markdownDescription:
      'Controls the number shown on the **Source Control** icon in the Activity Bar.',
    enum:             ['all', 'tracked', 'off'],
    enumItemLabels:   ['All changes', 'Tracked changes only', 'Off'],
  },

  // CHANGES
  'git.showPartiallyStaged': {
    title:            'Show Partially Staged Files',
    subCategory:      'Changes',
    type:             'boolean',
    defaultValue:     true,
    order:            55,
    tags:             ['git', 'changes', 'staged'],
    markdownDescription:
      'Show partially staged files in the unstaged changes list.',
  },

  'git.confirmDiscard': {
    title:            'Confirm Discard',
    subCategory:      'Changes',
    type:             'boolean',
    defaultValue:     true,
    order:            56,
    tags:             ['git', 'changes', 'discard'],
    markdownDescription:
      'Show a confirmation dialog before discarding changes in a file.',
  },

  'git.defaultChangesSortOrder': {
    title:            'Default Changes Sort Order',
    subCategory:      'Changes',
    type:             'select',
    defaultValue:     'discovery',
    order:            57,
    tags:             ['git', 'changes', 'sort'],
    markdownDescription:
      'Controls the default sorting order of files in the **Changes** and **Staged Changes** sections.',
    enum:             ['discovery', 'name', 'path', 'status'],
    enumItemLabels:   ['Discovery Time (Default)', 'Name (Alphabetical)', 'File Path', 'Git Status'],
  },

  'scm.defaultViewMode': {
    title:            'Default View Mode',
    subCategory:      'Changes',
    type:             'select',
    defaultValue:     'tree',
    order:            58,
    tags:             ['git', 'scm', 'changes', 'view', 'list', 'tree'],
    markdownDescription:
      'Controls whether changes are displayed as a hierarchical **Tree** or flat **List** by default.',
    enum:             ['tree', 'list'],
    enumItemLabels:   ['Tree', 'List'],
  },

  'git.discardUntrackedChangesToTrash': {
    title:            'Move Discarded Untracked Files to Backup Trash',
    subCategory:      'Changes',
    type:             'boolean',
    defaultValue:     true,
    order:            59,
    tags:             ['git', 'changes', 'discard', 'trash', 'backup'],
    markdownDescription:
      'When discarding an untracked file on mobile, move it to `.mscode/trash/<timestamp>/` instead of permanently deleting it.',
  },

  'git.multiSelect': {
    title:            'Enable Multi-Select in Changes',
    subCategory:      'Changes',
    type:             'boolean',
    defaultValue:     true,
    order:            59.5,
    tags:             ['git', 'changes', 'select', 'batch'],
    markdownDescription:
      'Allow long-pressing files in Source Control Changes to select multiple files for batch Stage, Unstage, or Discard.',
  },

  'git.safeDiscard': {
    title:            'Safe Discard (Snapshot Backup)',
    subCategory:      'Changes',
    type:             'boolean',
    defaultValue:     true,
    order:            59.6,
    tags:             ['git', 'changes', 'discard', 'undo', 'backup'],
    markdownDescription:
      'Create a snapshot ref (`refs/mscode/discard/<ts>`) before discarding tracked changes so you can undo accidental discards.',
  },
};
