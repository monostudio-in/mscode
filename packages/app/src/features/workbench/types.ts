// src/features/workbench/types.ts
import type { Tab } from '@/store/tabStore';

export type GroupId = string;

/**
 * Split axis for a branch in the editor grid tree.
 * - `'h'`: Horizontal split (columns placed side-by-side left-to-right).
 * - `'v'`: Vertical split (rows stacked top-to-bottom).
 */
export type GridOrientation = 'h' | 'v';

export type SplitDirection = 'right' | 'left' | 'down' | 'up';
export type GroupDirection = 'next' | 'previous' | 'left' | 'right' | 'above' | 'below';
export type LayoutPreset =
  | 'single'
  | 'twoColumns'
  | 'threeColumns'
  | 'twoRows'
  | 'threeRows'
  | 'twoByTwo'
  | 'twoRowsRight'
  | 'twoColumnsBottom';

export type GridNode =
  | { kind: 'leaf'; groupId: GroupId }
  | { kind: 'branch'; orientation: GridOrientation; children: GridNode[]; sizes: number[] };

export interface EditorGroup {
  id: GroupId;
  editors: Tab[];
  activeEditorId: string | null;
  previewEditorId: string | null;
  pinnedIds: string[];
  mru: string[];
  locked: boolean;
  maximized: boolean;
}

export interface GroupBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ClosedEditorEntry {
  tab: Tab;
  groupId: GroupId;
  index: number;
  pinned: boolean;
  closedAt: number;
}

export interface NavigationHistoryEntry {
  groupId: GroupId;
  tabId: string;
  filePath?: string;
  line?: number;
  column?: number;
  timestamp: number;
}

/**
 * VS Code-compatible EditorGroupLayout descriptor (`0` = horizontal columns, `1` = vertical rows).
 */
export interface EditorGroupLayoutNode {
  size?: number;
  groups?: EditorGroupLayoutNode[];
}

export interface EditorGroupLayout {
  orientation: 0 | 1;
  groups: EditorGroupLayoutNode[];
}

export interface EditorLayoutResult {
  applied: boolean;
  clamped: boolean;
  maxColumns: number;
  maxRows: number;
  layout: EditorGroupLayout;
}

export type SizeClass = 'compact' | 'medium' | 'expanded';
export type FormFactor = 'phone' | 'tablet' | 'foldable' | 'desktop';
export type PointerType = 'touch' | 'mouse' | 'pen';
export type DeviceOrientation = 'portrait' | 'landscape';
export type FoldablePosture = 'flat' | 'half-open' | 'folded';

export interface SafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface KeyboardState {
  visible: boolean;
  height: number;
}

export interface DeviceInfo {
  sizeClass: SizeClass;
  formFactor: FormFactor;
  orientation: DeviceOrientation;
  pointer: PointerType;
  hasHardwareKeyboard: boolean;
  posture?: FoldablePosture;
  safeArea: SafeAreaInsets;
  keyboard: KeyboardState;
}

export interface DeviceChangeEvent extends DeviceInfo {
  previousSizeClass: SizeClass;
  changedKeys: Array<keyof DeviceInfo>;
}

export interface OpenEditorOptions {
  group?: GroupId | number | 'active' | 'beside';
  viewColumn?: number;
  preview?: boolean;
  pinned?: boolean;
  preserveFocus?: boolean;
  index?: number;
}

export interface PersistedWorkbenchStateV2 {
  version: 2;
  grid: GridNode;
  groups: Record<GroupId, EditorGroup>;
  activeGroupId: GroupId;
  mruGroupIds: GroupId[];
  /** Legacy v1 flat fields retained alongside v2 for seamless downgrade/rollback compatibility. */
  tabs: Tab[];
  activeTabId: string | null;
  recentTabIds: string[];
  tabBarScrollLeft: number;
  savedAt: number;
}

export const DEFAULT_GROUP_ID: GroupId = 'g1';

export function makeViewKey(groupId: GroupId, tabId: string): string {
  return `${groupId}::${tabId}`;
}

export function parseViewKey(viewKey: string): { groupId: GroupId; tabId: string } {
  const sep = viewKey.indexOf('::');
  if (sep < 0) return { groupId: DEFAULT_GROUP_ID, tabId: viewKey };
  return {
    groupId: viewKey.slice(0, sep) || DEFAULT_GROUP_ID,
    tabId: viewKey.slice(sep + 2),
  };
}
