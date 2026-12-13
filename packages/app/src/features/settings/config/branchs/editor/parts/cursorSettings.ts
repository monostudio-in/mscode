// src/features/settings/config/branchs/editor/parts/cursorSettings.ts
import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const cursorProperties: IConfigurationSection['properties'] = {
  'editor.cursorStyle': {
    title: 'Cursor Style',
    type: 'image_select_option',
    subCategory: 'Cursor',
    defaultValue: 'line',
    order: 1,
    tags: ['cursor', 'mono'],
    description: 'Controls the cursor style.',
    enum: ['line', 'block', 'underline', 'line-thin', 'block-outline', 'underline-thin'],
    enumItemLabels: ['Line', 'Block', 'Underline', 'Line (thin)', 'Block outline', 'Underline (thin)'],
  },

  'editor.cursorBlinking': {
    title: 'Cursor Blinking',
    type: 'image_select_option',
    subCategory: 'Cursor',
    defaultValue: 'blink',
    order: 2,
    tags: ['cursor', 'mono'],
    description: 'Controls the cursor animation style.',
    enum: ['blink', 'smooth', 'phase', 'expand', 'solid'],
    enumItemLabels: ['Blink', 'Smooth', 'Phase', 'Expand', 'Solid'],
    enumDescriptions: [
      'The editor cursor blinks.',
      'The editor cursor fades in and out smoothly.',
      'The editor cursor blinks with a phase shifting.',
      'The editor cursor expands and contracts.',
      'No cursor animation — always visible.',
    ],
  },

  'editor.cursorSurroundingLines': {
    title: 'Cursor Surrounding Lines',
    type: 'number',
    subCategory: 'Cursor',
    defaultValue: 0,
    minimum: 0,
    maximum: 50,
    order: 3,
    tags: ['cursor', 'scroll', 'mono'],
    markdownDescription: 'Controls the minimal number of visible leading and trailing lines (scrolloff) surrounding the cursor.',
  },

  'editor.cursorRevealLines': {
    title: 'Cursor Reveal Margin Lines',
    type: 'number',
    subCategory: 'Cursor',
    defaultValue: 1,
    minimum: 0,
    maximum: 20,
    order: 4,
    tags: ['cursor', 'scroll', 'reveal', 'mono'],
    markdownDescription:
      'Controls how many lines inside the viewport edge to reveal when scrolling an out-of-viewport cursor back into view. Already-visible lines do not auto-scroll while typing.',
  },

  'editor.dynamicCaretColor': {
    title: 'Dynamic Caret Color',
    type: 'boolean',
    subCategory: 'Cursor',
    defaultValue: false,
    order: 5,
    tags: ['cursor', 'mono'],
    description: 'Automatically adapts the caret color to match the syntax token color at the cursor position.',
  },

  'editor.cursorWidth': {
    title: 'Cursor Width',
    type: 'number',
    subCategory: 'Cursor',
    defaultValue: 2,
    minimum: 1,
    maximum: 10,
    order: 6,
    tags: ['cursor', 'mono'],
    markdownDescription: 'Controls the width of the cursor when `#editor.cursorStyle#` is set to `line`.',
  },

  'editor.cursorSurroundingLinesStyle': {
    title: 'Cursor Surrounding Lines Style',
    type: 'image_select_option',
    subCategory: 'Cursor',
    defaultValue: 'default',
    order: 7,
    tags: ['cursor', 'mono'],
    description: 'Controls when cursorSurroundingLines should be enforced.',
    enum: ['default', 'all'],
    enumItemLabels: ['Default', 'All'],
    enumDescriptions: [
      'cursorSurroundingLines is enforced only in the cursor movement commands.',
      'cursorSurroundingLines is enforced always.',
    ],
  },

  'editor.cursorSmoothCaretAnimation': {
    title: 'Cursor Smooth Caret Animation',
    type: 'image_select_option',
    subCategory: 'Cursor',
    defaultValue: 'off',
    order: 8,
    tags: ['cursor', 'mono'],
    description: 'Controls whether the smooth caret animation should be enabled.',
    enum: ['off', 'explicit', 'on'],
    enumItemLabels: ['Off', 'Explicit', 'On'],
    enumDescriptions: [
      'Smooth caret animation is disabled.',
      'Smooth caret animation is enabled only when the user moves the cursor with an explicit gesture.',
      'Smooth caret animation is always enabled.',
    ],
  },

  'editor.multiCursorModifier': {
    title: 'Multi Cursor Modifier',
    type: 'select',
    subCategory: 'Cursor',
    defaultValue: 'alt',
    order: 9,
    tags: ['cursor', 'multicursor', 'mono'],
    markdownDescription: 'The modifier to be used to add multiple cursors with the mouse. `ctrlCmd` maps to `Ctrl` on Windows/Linux and `Cmd` on macOS.',
    enum: ['ctrlCmd', 'alt'],
    enumItemLabels: ['Ctrl / Cmd', 'Alt'],
  },

  'editor.multiCursorPaste': {
    title: 'Multi Cursor Paste',
    type: 'select',
    subCategory: 'Cursor',
    defaultValue: 'spread',
    order: 10,
    tags: ['cursor', 'multicursor', 'mono'],
    description: 'Controls pasting when the line count of the pasted text matches the cursor count.',
    enum: ['spread', 'full'],
    enumItemLabels: ['Spread', 'Full'],
    enumDescriptions: [
      'Each cursor pastes a single line of the text.',
      'Each cursor pastes the full text.',
    ],
  },

  'editor.multiCursorLimit': {
    title: 'Multi Cursor Limit',
    type: 'number',
    subCategory: 'Cursor',
    defaultValue: 10000,
    minimum: 1,
    maximum: 100000,
    order: 11,
    tags: ['cursor', 'multicursor', 'mono'],
    markdownDescription: 'Controls the max number of cursors that can be in an active editor at once.',
  },
};
