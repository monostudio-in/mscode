import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const gitTimelineSettings: IConfigurationSection['properties'] = {
  'git.timeline.showAuthor': {
    title: 'Show Author in Timeline',
    subCategory: 'Timeline',
    type: 'boolean',
    defaultValue: true,
    order: 92,
    tags: ['git', 'timeline', 'history'],
    markdownDescription: 'Show the commit author name next to each Timeline entry.',
  },
  'git.timeline.date': {
    title: 'Timeline Date Mode',
    subCategory: 'Timeline',
    type: 'select',
    defaultValue: 'committed',
    order: 93,
    tags: ['git', 'timeline', 'date'],
    enum: ['committed', 'authored'],
    enumItemLabels: ['Committed Date', 'Authored Date'],
    markdownDescription: 'Controls which commit timestamp is displayed in the Explorer Timeline view.',
  },
  'git.timeline.showUncommitted': {
    title: 'Show Uncommitted Entry in Timeline',
    subCategory: 'Timeline',
    type: 'boolean',
    defaultValue: false,
    order: 94,
    tags: ['git', 'timeline', 'uncommitted'],
    markdownDescription: 'Display a top entry representing uncommitted changes for the active file.',
  },
};
