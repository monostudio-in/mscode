// packages/app/src/features/explorerVisualizer/types.ts

export type VizLayoutMode =
  | 'tidyH'
  | 'tidyV'
  | 'radial'
  | 'mindmap'
  | 'indented'
  | 'treemap'
  | 'sunburst';

export type VizColorBy =
  | 'type'
  | 'git'
  | 'size'
  | 'mtime'
  | 'diagnostics'
  | 'open'
  | 'bookmarks'
  | 'depth';

export type VizSizeBy = 'uniform' | 'size' | 'children';
export type VizWireStyle = 'curve' | 'elbow' | 'straight';
export type VizNodeShape = 'pill' | 'card' | 'dot';
export type VizHost = 'sidebar' | 'tab' | 'modal';
export type VizFilterMode = 'fuzzy' | 'substring' | 'glob';
export type VizFilterChip = 'all' | 'folders' | 'files' | 'git' | 'open' | 'bookmarks';
export type VizDensity = 'compact' | 'normal' | 'spacious';
export type VizSortOrder = 'foldersFirst-name' | 'name' | 'size' | 'mtime' | 'type';

export interface VizCamera {
  x: number;
  y: number;
  k: number;
}

export interface VizNodeFlags {
  collapsed: boolean;
  faded: boolean;
  pinned: boolean;
  matched: boolean;
  onMatchPath: boolean;
  selected: boolean;
  open: boolean;
  bookmarked: boolean;
  isCluster: boolean;
}

export interface VizNode {
  id: string;
  parentId: string | null;
  name: string;
  ext: string;
  isDir: boolean;
  hidden: boolean;
  ignored: boolean;
  size: number;
  mtime: number;
  childCount: number;
  depth: number;
  isLoaded: boolean;
  flags: VizNodeFlags;
  gitBadge?: string;
  gitColor?: string;
  diagBadge?: string;
  diagColor?: string;
  isVirtualGit?: boolean;
  clusterCount?: number;
}

export interface VizSavedView {
  id: string;
  name: string;
  layout: VizLayoutMode;
  camera: VizCamera;
  filterQuery: string;
  filterMode: VizFilterMode;
  colorBy: VizColorBy;
  showHidden: boolean;
  faded: string[];
  collapsed: string[];
  pinned: string[];
  isolateRoot: string | null;
  savedAt: number;
}

export interface VizLayoutInputNode {
  id: string;
  parentIndex: number; // -1 for root
  childIndices: number[];
  isDir: boolean;
  weight: number; // size/child/uniform weight
  width: number;
  height: number;
  depth: number;
  name: string;
}

export interface VizLayoutConfig {
  layout: VizLayoutMode;
  nodeSpacing: number;
  levelSpacing: number;
  canvasW?: number;
  canvasH?: number;
}

export interface VizLayoutOutput {
  xs: Float32Array;
  ys: Float32Array;
  ws: Float32Array;
  hs: Float32Array;
  /** Optional polar fields for sunburst arcs: [innerR, outerR, startAngle, endAngle] */
  arcs?: Float32Array;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface VizPalette {
  background: string;
  wire: string;
  wireHighlight: string;
  wireFaded: string;
  hiddenWire: string;
  node: string;
  nodeDir: string;
  nodeBorder: string;
  nodeHighlight: string;
  nodeSelected: string;
  hiddenFile: string;
  cluster: string;
  label: string;
  labelMuted: string;
  labelBright: string;
  accent: string;
  surface: string;
  minimapBg: string;
  minimapBorder: string;
  minimapViewport: string;
  gitAdded: string;
  gitModified: string;
  gitUntracked: string;
  gitDeleted: string;
  diagError: string;
  diagWarn: string;
  heatLow: string;
  heatMid: string;
  heatHigh: string;
  isLight: boolean;
}
