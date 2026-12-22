import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const gitBlameSettings: IConfigurationSection['properties'] = {
  'git.blame.enabled': {
    title:            'Inline Git Blame',
    subCategory:      'Blame',
    type:             'boolean',
    defaultValue:     true,
    order:            70,
    tags:             ['git', 'blame', 'editor'],
    markdownDescription:
      'Show author, relative time, and commit summary inline at the end of the active editor line.',
  },

  'git.blame.statusBar': {
    title:            'Status Bar Blame',
    subCategory:      'Blame',
    type:             'boolean',
    defaultValue:     false,
    order:            71,
    tags:             ['git', 'blame', 'statusbar'],
    markdownDescription:
      'Show Git blame attribution for the current cursor line in the bottom Status Bar.',
  },

  'git.blame.ignoreWhitespace': {
    title:            'Ignore Whitespace in Blame',
    subCategory:      'Blame',
    type:             'boolean',
    defaultValue:     false,
    order:            72,
    tags:             ['git', 'blame', 'whitespace'],
    markdownDescription:
      'Ignore whitespace-only edits when computing blame annotations (`git blame -w`).',
  },

  'git.blame.editorDecoration.template': {
    title:            'Inline Blame Template',
    subCategory:      'Blame',
    type:             'string',
    defaultValue:     '${authorName}, ${authorDateAgo} • ${subject}',
    order:            73,
    tags:             ['git', 'blame', 'template'],
    markdownDescription:
      'Template for inline editor blame text. Supports `${authorName}`, `${authorDateAgo}`, `${subject}`, `${shortHash}`.',
  },

  'git.blame.statusBarItem.template': {
    title:            'Status Bar Blame Template',
    subCategory:      'Blame',
    type:             'string',
    defaultValue:     '${authorName} (${authorDateAgo})',
    order:            74,
    tags:             ['git', 'blame', 'statusbar', 'template'],
    markdownDescription:
      'Template for the bottom status bar blame item.',
  },

  'git.blame.editorDecoration.disableHover': {
    title:            'Disable Inline Blame Hover',
    subCategory:      'Blame',
    type:             'boolean',
    defaultValue:     false,
    order:            75,
    tags:             ['git', 'blame', 'hover'],
    markdownDescription:
      'Disable hover popups on inline Git blame decorations.',
  },
};
