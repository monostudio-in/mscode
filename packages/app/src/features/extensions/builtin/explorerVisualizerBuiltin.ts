// packages/app/src/features/extensions/builtin/explorerVisualizerBuiltin.ts
// First-party built-in extension wrapping Explorer Visualizer.
// Listed under Extensions as installed by default and exposes settings under Extensions > Explorer Visualizer.
// Can later be extracted directly into a standalone .msxt extension without coupling to core workbench code.

import type { BuiltinExtensionEntry } from './types';
import { explorerVisualizerSection } from '@/features/settings/config/branchs/explorerVisualizer/explorerVisualizerSettings';
import {
  bootstrapExplorerVisualizer,
  disposeExplorerVisualizer,
} from '@/features/explorerVisualizer/bootstrapExplorerVisualizer';

const EXT_ID = 'mscode.explorer-visualizer';

const VISUALIZER_ICON_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">` +
      `<rect width="64" height="64" rx="14" fill="#1b2434"/>` +
      `<path d="M18 32h14m0 0l10-14m-10 14l10 14m-10-14h14" stroke="#58a6ff" stroke-width="3.2" stroke-linecap="round"/>` +
      `<circle cx="16" cy="32" r="5" fill="#58a6ff"/>` +
      `<circle cx="46" cy="18" r="4.5" fill="#7ee787"/>` +
      `<circle cx="46" cy="32" r="4.5" fill="#d2a8ff"/>` +
      `<circle cx="46" cy="46" r="4.5" fill="#ffa657"/>` +
      `</svg>`,
  );

function buildExtensionConfigProperties(): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [key, def] of Object.entries(explorerVisualizerSection.properties)) {
    out[key] = {
      ...def,
      category: 'Extensions',
      subCategory: 'Explorer Visualizer',
      default: def.defaultValue,
    };
  }
  return out;
}

const configProperties = buildExtensionConfigProperties();

const manifest = {
  id: EXT_ID,
  name: 'Explorer Visualizer',
  publisher: 'MS Code',
  version: '1.1.0',
  description:
    'Interactive zoomable Canvas 2D project tree explorer with 7 layouts, zoom-adaptive sunburst, drag-and-drop move, filter wire highlights, minimap, and exports.',
  category: 'Visualization',
  tags: ['explorer', 'visualizer', 'tree', 'graph', 'sunburst', 'treemap', 'mindmap'],
  iconColor: '#1b2434',
  iconLetter: 'EV',
  activates: ['onStartupFinished', '*'],
  readme: 'README.md',
  changelog: 'CHANGELOG.md',
  contributes: {
    configuration: {
      title: 'Explorer Visualizer',
      properties: configProperties,
    },
    commands: [
      { command: 'explorerVisualizer.open', title: 'Explorer Visualizer: Open' },
      { command: 'explorerVisualizer.openInSidebar', title: 'Explorer Visualizer: Open in Sidebar' },
      { command: 'explorerVisualizer.openInTab', title: 'Explorer Visualizer: Open in Editor Tab' },
      { command: 'explorerVisualizer.openInModal', title: 'Explorer Visualizer: Open in Modal Sheet' },
      { command: 'explorerVisualizer.toggle', title: 'Explorer Visualizer: Toggle' },
      { command: 'explorerVisualizer.fit', title: 'Explorer Visualizer: Fit to View' },
      { command: 'explorerVisualizer.refresh', title: 'Explorer Visualizer: Refresh' },
      { command: 'explorerVisualizer.setLayout', title: 'Explorer Visualizer: Switch Layout' },
      { command: 'explorerVisualizer.search', title: 'Explorer Visualizer: Filter / Search Tree' },
    ],
  },
};

export const EXPLORER_VISUALIZER_BUILTIN: BuiltinExtensionEntry = {
  id: EXT_ID,
  storeDir: `builtin://${EXT_ID}`,
  manifest,
  iconUrl: VISUALIZER_ICON_SVG,
  jsonFiles: {
    'manifest.json': manifest,
  },
  textFiles: {
    'README.md': [
      '# Explorer Visualizer',
      '',
      'Zoomable Canvas 2D project tree visualizer built for Mono Studio.',
      '',
      '## Features',
      '- 7 layouts: Horizontal Tree, Vertical Tree, Radial Rings, Mind Map, Indented Wire, Treemap, and zoom-adaptive Sunburst.',
      '- Drag-and-drop move onto folder nodes with conflict detection and undo toast.',
      '- Filter with fuzzy, substring, and glob matching plus animated root-to-match wire flow.',
      '- Open in Sidebar, Editor Tab, or Modal Sheet (or enable its dedicated Activity Bar icon in Settings → Extensions → Explorer Visualizer).',
      '- Export as PNG, SVG, Markdown, Mermaid, or JSON.',
    ].join('\n'),
    'CHANGELOG.md': [
      '## 1.1.0',
      '- Fixed DPI scaling (`workbench.display.dpiScale` / `body` zoom) for canvas sizing, pointer/touch hit-testing, and minimap navigation.',
      '- Changed default layout on first install to `Indented Wire` (`indented`).',
      '- Enabled Activity Bar icon by default (`explorerVisualizer.activityBar.show: true`).',
      '',
      '## 1.0.0',
      '- Initial built-in extension release.',
      '- Settings moved under Extensions → Explorer Visualizer.',
      '- Added drag-and-drop move and Google Maps-style zoom-adaptive Sunburst rendering.',
    ].join('\n'),
    'LICENSE.txt': 'MIT License — MS Code Explorer Visualizer.',
  },
  activate(context) {
    bootstrapExplorerVisualizer();
    context.subscriptions.push({
      dispose: () => disposeExplorerVisualizer(),
    });
  },
  deactivate() {
    disposeExplorerVisualizer();
  },
};
