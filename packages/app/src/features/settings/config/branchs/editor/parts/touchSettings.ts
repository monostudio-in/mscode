// src/features/settings/config/branchs/editor/parts/touchSettings.ts
import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const touchProperties: IConfigurationSection['properties'] = {
  // ── Native Mono Editor Touch & Mobile APIs ───────────────────────────────

  'editor.pinchZoom': {
    title: 'Pinch To Zoom',
    type: 'boolean',
    subCategory: 'Touch',
    defaultValue: true,
    order: 1,
    tags: ['touch', 'mobile', 'zoom', 'mono'],
    description: 'Allow two-finger pinch gestures on touch devices to smoothly zoom the editor font size.',
  },

  'editor.mobileQuickKeys.enabled': {
    title: 'Bottom Mobile Quick Keys Bar',
    type: 'boolean',
    subCategory: 'Touch',
    defaultValue: false,
    order: 2,
    tags: ['touch', 'mobile', 'keyboard', 'mono'],
    description: 'Show the built-in Mono Editor mobile quick coding keys bar at the bottom of the editor (disabled by default).',
  },

  'editor.teardrops.visibility': {
    title: 'Teardrop Visibility',
    type: 'select',
    subCategory: 'Touch',
    defaultValue: 'auto',
    order: 2.5,
    tags: ['touch', 'mobile', 'mouse', 'teardrops', 'visibility', 'handles', 'mono'],
    enum: ['auto', 'hide', 'show'],
    enumItemLabels: ['Auto (Hide on Mouse)', 'Hide', 'Show'],
    enumDescriptions: [
      'Automatically hide teardrop handles when a mouse is detected and show them on touch.',
      'Always hide teardrop handles.',
      'Always allow teardrop handles on both touch and mouse.',
    ],
    description: 'Controls whether cursor and selection teardrop handles are shown.',
  },

  'editor.teardrops.hideOnScroll': {
    title: 'Hide Teardrops While Scrolling',
    type: 'boolean',
    subCategory: 'Touch',
    defaultValue: false,
    order: 3,
    tags: ['touch', 'mobile', 'teardrops', 'scroll', 'handles', 'mono'],
    description:
      'Hide selection and cursor teardrop handles while scrolling and show them again when scrolling stops. Off by default so teardrops stay visible while scrolling.',
  },

  'editor.teardrops.idleFadeDelay': {
    title: 'Teardrop Idle Fade Delay',
    type: 'string',
    subCategory: 'Touch',
    defaultValue: '10',
    order: 4,
    tags: ['touch', 'mobile', 'teardrops', 'fade', 'idle', 'timer', 'mono'],
    description:
      'Time in seconds before idle teardrop handles fade to low opacity. Choose Never to keep teardrops at full opacity.',
  },

  'editor.teardrops.idleHideDelay': {
    title: 'Teardrop Idle Hide Delay',
    type: 'string',
    subCategory: 'Touch',
    defaultValue: '20',
    order: 5,
    tags: ['touch', 'mobile', 'teardrops', 'hide', 'idle', 'timer', 'mono'],
    description:
      'Time in seconds with no cursor or touch activity before teardrop handles automatically hide. Choose Never to disable automatic hiding.',
  },

  'editor.teardrops.hitbox.left': {
    title: 'Teardrop Touch Hitbox: Left Padding',
    type: 'number',
    subCategory: 'Touch',
    defaultValue: 10,
    minimum: 0,
    maximum: 48,
    order: 6,
    tags: ['touch', 'mobile', 'teardrops', 'hitbox', 'padding', 'left', 'mono'],
    description:
      'Extra invisible touch area (in pixels) extending to the left of each teardrop handle so slight off-center touches still grab the handle.',
  },

  'editor.teardrops.hitbox.bottom': {
    title: 'Teardrop Touch Hitbox: Bottom Padding',
    type: 'number',
    subCategory: 'Touch',
    defaultValue: 12,
    minimum: 0,
    maximum: 48,
    order: 7,
    tags: ['touch', 'mobile', 'teardrops', 'hitbox', 'padding', 'bottom', 'mono'],
    description:
      'Extra invisible touch area (in pixels) extending below each teardrop handle for easier thumb grabbing.',
  },

  'editor.teardrops.hitbox.right': {
    title: 'Teardrop Touch Hitbox: Right Padding',
    type: 'number',
    subCategory: 'Touch',
    defaultValue: 10,
    minimum: 0,
    maximum: 48,
    order: 8,
    tags: ['touch', 'mobile', 'teardrops', 'hitbox', 'padding', 'right', 'mono'],
    description:
      'Extra invisible touch area (in pixels) extending to the right of each teardrop handle so slight off-center touches still grab the handle.',
  },

  // ── Planned Touch Settings ───────────────────────────────────────────────

  'editor.teardrops.lens.enabled': {
    title: 'Selection Magnifier Lens',
    type: 'boolean',
    subCategory: 'Touch',
    defaultValue: false,
    order: 11,
    tags: ['touch', 'teardrops', 'lens'],
    supportStatus: 'not-available',
    supportNote: 'Planned for Mono Editor touch selection loupe.',
    description:
      'Show a rectangular magnifier near the finger while dragging selection handles — similar to the Android text selection loupe.',
  },

  'editor.teardrops.lens.scale': {
    title: 'Magnifier Scale',
    type: 'number',
    subCategory: 'Touch',
    defaultValue: 1.6,
    minimum: 1.2,
    maximum: 3,
    order: 12,
    tags: ['touch', 'teardrops', 'lens'],
    supportStatus: 'not-available',
    description: 'Zoom level of the selection magnifier lens.',
  },
};
