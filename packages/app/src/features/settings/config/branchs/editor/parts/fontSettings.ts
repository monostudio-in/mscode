// src/features/settings/config/branchs/editor/parts/fontSettings.ts
import type { IConfigurationSection } from '@/core/extensionAPI/registry/configurationRegistry';

export const fontProperties: IConfigurationSection['properties'] = {
  'editor.fontSize': {
    title: 'Font Size',
    type: 'number',
    subCategory: 'Font',
    defaultValue: 10,
    minimum: 6,
    maximum: 100,
    order: 1,
    tags: ['font', 'mono'],
    markdownDescription: 'Controls the font size in pixels. For example: `10`, `12`, `14`, `16`.',
  },

  'editor.fontFamily': {
    title: 'Font Family',
    type: 'string',
    subCategory: 'Font',
    defaultValue: 'Fira Code',
    order: 2,
    tags: ['font', 'mono'],
    markdownDescription: `Controls the font family. Pick from **30+ built-in programming fonts** above or type any custom comma-separated font stack.

Built-in fonts include \`Fira Code\`, \`JetBrains Mono\`, \`Cascadia Code\`, \`Google Sans Code\`, \`Source Code Pro\`, \`IBM Plex Mono\`, \`Roboto Mono\`, \`Geist Mono\`, \`Victor Mono\`, \`Inconsolata\`, \`Ubuntu Mono\`, \`Space Mono\`, \`Martian Mono\`, \`Azeret Mono\`, \`Red Hat Mono\`, \`Recursive\`, \`Noto Sans Mono\`, \`DM Mono\`, \`Overpass Mono\`, \`B612 Mono\`, and more.`,
  },

  'editor.fontWeight': {
    title: 'Font Weight',
    type: 'select',
    subCategory: 'Font',
    defaultValue: '500',
    order: 3,
    tags: ['font', 'mono'],
    markdownDescription: 'Controls the font weight. This setting will only take effect if the chosen `#editor.fontFamily#` supports it.',
    enum: ['normal', 'bold', '100', '200', '300', '400', '500', '600', '700', '800', '900'],
    enumItemLabels: [
      'Normal', 'Bold',
      '100 — Thin', '200 — Extra Light', '300 — Light', '400 — Regular',
      '500 — Medium', '600 — Semi Bold', '700 — Bold', '800 — Extra Bold', '900 — Black',
    ],
  },

  'editor.fontLigatures': {
    title: 'Font Ligatures',
    type: 'image_select_option',
    subCategory: 'Font',
    defaultValue: true,
    order: 4,
    tags: ['font', 'mono'],
    markdownDescription:
      'Enables/disables font ligatures. \n\n' +
      '| Characters | Becomes |\n' +
      '| :--- | :--- |\n' +
      '| `=>` | ➔ |\n' +
      '| `!==` | ≢ |\n\n' +
      '> **Note:** Requires a font that supports ligatures (e.g., Fira Code).',
    options: [
      { value: true, label: 'Enabled (➔ ≢)', description: 'Combine multi-character operators into ligature glyphs.' },
      { value: false, label: 'Disabled (=> !==)', description: 'Render individual ASCII glyphs separately.' },
    ],
  },

  'editor.lineHeight': {
    title: 'Line Height',
    type: 'number',
    subCategory: 'Font',
    defaultValue: 0,
    minimum: 0,
    maximum: 150,
    order: 6,
    tags: ['font', 'mono'],
    markdownDescription:
      'Controls the line height. \n' +
      '- Use `0` to automatically compute the line height from the font size.\n' +
      '- Values between `0` and `8` will be used as a multiplier with the font size.\n' +
      '- Values `>= 8` will be used as absolute pixel values.',
  },
};