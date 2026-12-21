// packages/app/src/features/explorerVisualizer/vizPalette.ts
// Reads theme tokens from CSS custom properties once per theme change — zero hardcoded UI colors.

import type { VizPalette } from './types';

function readVar(styles: CSSStyleDeclaration, names: string[], fallback: string): string {
  for (const name of names) {
    const val = styles.getPropertyValue(name).trim();
    if (val) return val;
  }
  return fallback;
}

function parseHexLuminance(color: string): number {
  const c = color.trim();
  const m = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return 0.2;
  let hex = m[1]!;
  if (hex.length === 3) {
    hex = hex[0]! + hex[0]! + hex[1]! + hex[1]! + hex[2]! + hex[2]!;
  }
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function buildVizPalette(): VizPalette {
  const root = typeof document !== 'undefined' ? document.documentElement : null;
  const styles = root ? getComputedStyle(root) : null;

  const get = (names: string[], fallback: string) =>
    styles ? readVar(styles, names, fallback) : fallback;

  const background = get(['--ms-viz-bg', '--ms-bg-main'], '#1e1e1e');
  const isLight = parseHexLuminance(background) > 0.55;

  const accent = get(['--ms-accent'], '#007acc');
  const surface = get(['--ms-bg-side'], isLight ? '#f3f3f3' : '#252526');
  const border = get(['--ms-border-light', '--ms-menu-border', '--ms-separator'], isLight ? '#d4d4d4' : '#3c3c3c');
  const label = get(['--ms-viz-label', '--ms-text-main'], isLight ? '#1e1e1e' : '#cccccc');
  const labelMuted = get(['--ms-viz-label-faded', '--ms-text-faded'], isLight ? '#6a6a6a' : '#858585');
  const labelBright = get(['--ms-text-bright'], isLight ? '#000000' : '#ffffff');

  return {
    background,
    wire: get(['--ms-viz-wire', '--ms-border-dark', '--ms-border-light'], isLight ? '#b8bec6' : '#555b66'),
    wireHighlight: get(['--ms-viz-wire-highlight', '--ms-accent'], accent),
    wireFaded: get(['--ms-viz-wire-faded', '--ms-border-light'], border),
    hiddenWire: get(['--ms-viz-hidden-wire', '--ms-text-faded'], labelMuted),
    node: get(['--ms-viz-node', '--ms-bg-side'], surface),
    nodeDir: get(['--ms-viz-node-dir', '--ms-bg-surface'], isLight ? '#e8eaed' : '#2f3136'),
    nodeBorder: get(['--ms-viz-node-border', '--ms-border-light'], border),
    nodeHighlight: get(['--ms-viz-node-highlight', '--ms-accent'], accent),
    nodeSelected: get(['--ms-viz-node-selected', '--ms-accent'], accent),
    hiddenFile: get(['--ms-viz-hidden-file', '--ms-code-fg', '--ms-text-faded'], isLight ? '#7c6591' : '#b794d4'),
    cluster: get(['--ms-viz-cluster', '--ms-bg-surface'], isLight ? '#e1e5eb' : '#333742'),
    label,
    labelMuted,
    labelBright,
    accent,
    surface,
    minimapBg: get(['--ms-viz-minimap-bg', '--ms-bg-side'], surface),
    minimapBorder: get(['--ms-viz-minimap-border', '--ms-border-light'], border),
    minimapViewport: get(['--ms-viz-minimap-viewport', '--ms-accent'], accent),
    gitAdded: get(['--ms-git-added-color', '--ms-git-untracked-color'], isLight ? '#2e7d32' : '#73c991'),
    gitModified: get(['--ms-git-modified-color'], isLight ? '#b26a00' : '#e2c08d'),
    gitUntracked: get(['--ms-git-untracked-color'], isLight ? '#2e7d32' : '#73c991'),
    gitDeleted: get(['--ms-git-deleted-color'], isLight ? '#c62828' : '#c74e39'),
    diagError: get(['--ms-error-color', '--ms-git-deleted-color'], isLight ? '#d32f2f' : '#f14c4c'),
    diagWarn: get(['--ms-warning-color', '--ms-git-modified-color'], isLight ? '#ed6c02' : '#cca700'),
    heatLow: get(['--ms-accent'], accent),
    heatMid: get(['--ms-git-modified-color'], '#e2c08d'),
    heatHigh: get(['--ms-error-color', '--ms-git-deleted-color'], '#f14c4c'),
    isLight,
  };
}
