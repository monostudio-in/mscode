// src/features/settings/config/branchs/editor/parts/minimapSettings.ts
import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const minimapProperties: IConfigurationSection['properties'] = {
  'editor.minimap.enabled': {
    title: 'Minimap Enabled',
    type: 'image_select_option',
    subCategory: 'Minimap',
    defaultValue: false,
    order: 1,
    tags: ['minimap', 'mono'],
    description: 'Controls whether the minimap is shown.',
    options: [
      { value: true, label: 'On', description: 'Render a miniature overview of the file on the side.' },
      { value: false, label: 'Off', description: 'Hide the minimap to save horizontal space.' },
    ],
  },

  'editor.minimap.side': {
    title: 'Minimap Side',
    type: 'image_select_option',
    subCategory: 'Minimap',
    defaultValue: 'right',
    order: 2,
    tags: ['minimap', 'mono'],
    description: 'Controls the side where to render the minimap.',
    enum: ['left', 'right'],
    enumItemLabels: ['Left', 'Right'],
  },

  'editor.minimap.width': {
    title: 'Minimap Width',
    type: 'number',
    subCategory: 'Minimap',
    defaultValue: 84,
    minimum: 40,
    maximum: 300,
    order: 3,
    tags: ['minimap', 'mono'],
    description: 'Controls the width of the minimap in pixels.',
  },

  'editor.minimap.showSlider': {
    title: 'Minimap Show Slider',
    type: 'image_select_option',
    subCategory: 'Minimap',
    defaultValue: 'mouseover',
    order: 4,
    tags: ['minimap', 'mono'],
    description: 'Controls when the minimap slider is shown.',
    enum: ['always', 'mouseover'],
    enumItemLabels: ['Always', 'Mouse Over'],
  },

  'editor.minimap.renderCharacters': {
    title: 'Minimap Render Characters',
    type: 'boolean',
    subCategory: 'Minimap',
    defaultValue: true,
    order: 5,
    tags: ['minimap', 'mono'],
    description: 'Render the actual characters on a line as opposed to color blocks.',
  },

  'editor.minimap.maxColumn': {
    title: 'Minimap Max Column',
    type: 'number',
    subCategory: 'Minimap',
    defaultValue: 120,
    minimum: 20,
    maximum: 10000,
    order: 6,
    tags: ['minimap', 'mono'],
    description: 'Limit the width of the minimap to render at most a certain number of columns.',
  },

  'editor.minimap.autohide': {
    title: 'Minimap Autohide',
    type: 'boolean',
    subCategory: 'Minimap',
    defaultValue: false,
    order: 7,
    tags: ['minimap', 'mono'],
    description: 'Controls whether the minimap is hidden automatically until hovered.',
  },

  'editor.minimap.size': {
    title: 'Minimap Size',
    type: 'select',
    subCategory: 'Minimap',
    defaultValue: 'proportional',
    order: 8,
    tags: ['minimap', 'mono'],
    description: 'Controls the size of the minimap.',
    enum: ['proportional', 'fill', 'fit'],
    enumItemLabels: ['Proportional', 'Fill', 'Fit'],
    enumDescriptions: [
      'The minimap has the same size as the editor contents (and might scroll).',
      'The minimap will stretch or shrink as necessary to fill the height of the editor (no scrolling).',
      'The minimap will shrink as necessary to never be larger than the editor (no scrolling).',
    ],
  },

  'editor.minimap.scale': {
    title: 'Minimap Scale',
    type: 'select',
    subCategory: 'Minimap',
    defaultValue: '1',
    order: 9,
    tags: ['minimap', 'mono'],
    description: "Scale of content drawn in the minimap. Larger values reduce the minimap's relative size.",
    enum: ['1', '2', '3'],
    enumItemLabels: ['1×', '2×', '3×'],
  },

  'editor.minimap.showRegionSectionHeaders': {
    title: 'Minimap Region Section Headers',
    type: 'boolean',
    subCategory: 'Minimap',
    defaultValue: true,
    order: 10,
    tags: ['minimap', 'mono'],
    description: 'Controls whether named regions are shown as section headers in the minimap.',
  },

  'editor.minimap.showMarkSectionHeaders': {
    title: 'Minimap Mark Section Headers',
    type: 'boolean',
    subCategory: 'Minimap',
    defaultValue: true,
    order: 11,
    tags: ['minimap', 'mono'],
    description: 'Controls whether MARK: comments are shown as section headers in the minimap.',
  },
};
