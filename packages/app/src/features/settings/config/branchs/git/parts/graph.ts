import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const gitGraphSettings: IConfigurationSection['properties'] = {
  'scm.graph.showIncomingChanges': {
    title: 'Show Incoming Changes in Graph',
    subCategory: 'Graph',
    type: 'boolean',
    defaultValue: true,
    order: 60,
    tags: ['git', 'graph', 'scm', 'incoming'],
    markdownDescription: 'Display an **Incoming** pseudo-node when the remote branch is ahead of your local branch.',
  },
  'scm.graph.showOutgoingChanges': {
    title: 'Show Outgoing Changes in Graph',
    subCategory: 'Graph',
    type: 'boolean',
    defaultValue: true,
    order: 61,
    tags: ['git', 'graph', 'scm', 'outgoing'],
    markdownDescription: 'Display an **Outgoing** pseudo-node when local commits have not been pushed yet.',
  },
  'scm.graph.pageSize': {
    title: 'Graph Page Size',
    subCategory: 'Graph',
    type: 'number',
    defaultValue: 50,
    minimum: 20,
    maximum: 500,
    order: 62,
    tags: ['git', 'graph', 'performance'],
    markdownDescription: 'Number of commits loaded per page in the Commit Graph.',
  },
  'scm.graph.showRefChips': {
    title: 'Show Branch & Tag Chips in Graph',
    subCategory: 'Graph',
    type: 'boolean',
    defaultValue: true,
    order: 63,
    tags: ['git', 'graph', 'branch', 'tag'],
    markdownDescription: 'Display interactive branch, remote, and tag chips next to commits in the Commit Graph.',
  },
};
