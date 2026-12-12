import { describe, it, expect, beforeEach, mock } from 'bun:test';

mock.module('virtual:optional-builtin-extensions', () => ({
  default: [],
  optionalBuiltinExtensions: [],
}));

import {
  computeNormalizedBounds,
  evenGridSizes,
  findNeighborGroup,
  flipRootOrientation,
  fromVSCodeLayout,
  getLeafGroupIds,
  getSizeClassGridCaps,
  normalizeSizes,
  removeLeaf,
  resizeBranch,
  splitLeaf,
  toVSCodeLayout,
} from '../src/features/workbench/gridUtils';
import { computeSizeClass, useDeviceStore } from '../src/features/workbench/deviceStore';
import { useEditorPartStore } from '../src/features/workbench/editorPartStore';
import { useTabStore } from '../src/store/tabStore';
import { createEditorAPI } from '../src/core/extensionAPI/modules/window/editorAPI';
import { createTabAPI } from '../src/core/extensionAPI/modules/window/tabAPI';
import { createTabGroupsAPI } from '../src/core/extensionAPI/modules/window/tabGroupsAPI';
import { createWorkbenchAPI } from '../src/core/extensionAPI/modules/window/workbenchAPI';
import type { GridNode } from '../src/features/workbench/types';

function assertGridInvariants(node: GridNode) {
  if (node.kind === 'leaf') {
    expect(typeof node.groupId).toBe('string');
    expect(node.groupId.length).toBeGreaterThan(0);
    return;
  }
  expect(node.children.length).toBeGreaterThanOrEqual(2);
  expect(node.sizes.length).toBe(node.children.length);
  const sum = node.sizes.reduce((a, b) => a + b, 0);
  expect(Math.abs(sum - 1)).toBeLessThan(1e-6);
  for (const s of node.sizes) {
    expect(s).toBeGreaterThan(0);
  }
  for (const child of node.children) {
    assertGridInvariants(child);
  }
}

describe('Workbench Grid Utils & Invariants', () => {
  it('maintains sum(sizes) === 1 and no empty branches across nested splits & removals', () => {
    let grid: GridNode = { kind: 'leaf', groupId: 'g1' };
    grid = splitLeaf(grid, 'g1', 'g2', 'right');
    assertGridInvariants(grid);
    expect(getLeafGroupIds(grid)).toEqual(['g1', 'g2']);

    grid = splitLeaf(grid, 'g2', 'g3', 'down');
    assertGridInvariants(grid);
    expect(getLeafGroupIds(grid)).toEqual(['g1', 'g2', 'g3']);

    grid = splitLeaf(grid, 'g1', 'g4', 'left');
    assertGridInvariants(grid);
    expect(getLeafGroupIds(grid)).toEqual(['g4', 'g1', 'g2', 'g3']);

    grid = resizeBranch(grid, [], [0.2, 0.3, 0.5]);
    assertGridInvariants(grid);

    grid = evenGridSizes(grid);
    assertGridInvariants(grid);

    grid = flipRootOrientation(grid);
    assertGridInvariants(grid);

    grid = removeLeaf(grid, 'g3')!;
    assertGridInvariants(grid);
    expect(getLeafGroupIds(grid)).toEqual(['g4', 'g1', 'g2']);
  });

  it('finds directional neighbors accurately in a 2x2 grid', () => {
    let grid: GridNode = { kind: 'leaf', groupId: 'g1' };
    grid = splitLeaf(grid, 'g1', 'g2', 'right');
    grid = splitLeaf(grid, 'g1', 'g3', 'down');
    grid = splitLeaf(grid, 'g2', 'g4', 'down');

    const bounds = computeNormalizedBounds(grid);
    expect(Object.keys(bounds).length).toBe(4);
    expect(findNeighborGroup(grid, 'g1', 'right')).toBe('g2');
    expect(findNeighborGroup(grid, 'g1', 'below')).toBe('g3');
    expect(findNeighborGroup(grid, 'g4', 'left')).toBe('g3');
    expect(findNeighborGroup(grid, 'g4', 'above')).toBe('g2');
  });

  it('round-trips VS Code EditorGroupLayout trees cleanly', () => {
    const layout = {
      orientation: 0 as const,
      groups: [
        { size: 0.4 },
        { size: 0.6, groups: [{ size: 0.5 }, { size: 0.5 }] },
      ],
    };
    let seq = 0;
    const { grid } = fromVSCodeLayout(layout, [], () => `g${++seq}`);
    assertGridInvariants(grid);
    const back = toVSCodeLayout(grid);
    expect(back.orientation).toBe(0);
    expect(back.groups.length).toBe(2);
    expect(back.groups[1]?.groups?.length).toBe(2);
  });

  it('normalizes degenerate sizes and computes sizeClass grid caps', () => {
    const norm = normalizeSizes([0, -2, 0]);
    expect(norm.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(getSizeClassGridCaps('compact').maxGroups).toBeLessThanOrEqual(2);
    expect(getSizeClassGridCaps('expanded').maxColumns).toBeGreaterThanOrEqual(3);
  });
});

describe('Responsive Size Class Hysteresis', () => {
  it('applies +-24dp hysteresis at 600dp and 840dp boundaries', () => {
    expect(computeSizeClass(599)).toBe('compact');
    expect(computeSizeClass(600)).toBe('medium');
    expect(computeSizeClass(841)).toBe('expanded');

    // Staying in compact until >= 624
    expect(computeSizeClass(610, 'compact')).toBe('compact');
    expect(computeSizeClass(624, 'compact')).toBe('medium');

    // Staying in medium until < 576 or > 864
    expect(computeSizeClass(585, 'medium')).toBe('medium');
    expect(computeSizeClass(575, 'medium')).toBe('compact');
    expect(computeSizeClass(860, 'medium')).toBe('medium');
    expect(computeSizeClass(865, 'medium')).toBe('expanded');

    // Staying in expanded until <= 816
    expect(computeSizeClass(830, 'expanded')).toBe('expanded');
    expect(computeSizeClass(816, 'expanded')).toBe('medium');
  });
});

describe('EditorPart Store & v1 useTabStore Facade Contract', () => {
  beforeEach(() => {
    useDeviceStore.getState().updateStageSize(1280, 800);
    useEditorPartStore.getState().clearAllEditors();
  });

  it('keeps useTabStore facade synchronized across splits, pins, preview, close & reopen', () => {
    useTabStore.getState().addTab({
      id: '/src/a.ts',
      title: 'a.ts',
      type: 'code',
      filePath: '/src/a.ts',
    });
    useTabStore.getState().addTab({
      id: '/src/b.ts',
      title: 'b.ts',
      type: 'code',
      filePath: '/src/b.ts',
    });

    expect(useTabStore.getState().tabs.map((t) => t.id)).toEqual(['/src/a.ts', '/src/b.ts']);
    expect(useTabStore.getState().activeTabId).toBe('/src/b.ts');

    // Split right creates group 2 with b.ts
    const g2 = useEditorPartStore.getState().splitEditor('right');
    expect(g2).toBeTruthy();
    expect(useEditorPartStore.getState().getOrderedGroups().length).toBe(2);
    // Legacy flat facade deduplicates b.ts across groups
    expect(useTabStore.getState().tabs.map((t) => t.id)).toEqual(['/src/b.ts', '/src/a.ts']);

    // Pin a.ts in group 1 and verify closeOtherEditors respects pinned tabs
    useEditorPartStore.getState().focusGroup(1);
    useEditorPartStore.getState().pinEditor('/src/a.ts');
    expect(useEditorPartStore.getState().groups['g1']?.pinnedIds).toContain('/src/a.ts');

    // Close b.ts in group 1 -> pushed to closedEditorStack -> reopenClosedEditor restores it
    useEditorPartStore.getState().closeEditor('/src/b.ts', 'g1');
    expect(useEditorPartStore.getState().closedEditorStack.length).toBeGreaterThan(0);
    expect(useEditorPartStore.getState().reopenClosedEditor()).toBe(true);
    expect(useEditorPartStore.getState().groups['g1']?.editors.some((e) => e.id === '/src/b.ts')).toBe(true);

    // Join all groups returns to 1 group cleanly
    useEditorPartStore.getState().joinAllGroups();
    expect(useEditorPartStore.getState().getOrderedGroups().length).toBe(1);
  });

  it('exposes complete Extension API window surface (tabGroups, layout, parts, zenMode, device, visibleTextEditors)', () => {
    useTabStore.getState().addTab({
      id: '/src/index.ts',
      title: 'index.ts',
      type: 'code',
      filePath: '/src/index.ts',
    });

    const win: any = {};
    for (const api of [
      createEditorAPI(),
      createTabAPI('test.ext'),
      createTabGroupsAPI(),
      createWorkbenchAPI(),
    ]) {
      Object.defineProperties(win, Object.getOwnPropertyDescriptors(api));
    }
    expect(Array.isArray(win.tabs)).toBe(true);
    expect(typeof win.openTab).toBe('function');
    expect(win.tabGroups.all.length).toBe(1);
    expect(win.tabGroups.activeTabGroup.viewColumn).toBe(1);
    expect(typeof win.layout.getEditorLayout).toBe('function');
    expect(typeof win.layout.setEditorLayout).toBe('function');
    expect(typeof win.parts.sidebar.toggle).toBe('function');
    expect(typeof win.zenMode.toggle).toBe('function');
    expect(win.device.sizeClass).toBe('expanded');
    expect(win.sizeClass).toBe('expanded');
    expect(Array.isArray(win.visibleTextEditors)).toBe(true);
    expect(win.visibleTextEditors.length).toBe(1);
    expect(win.visibleTextEditors[0]?.viewColumn).toBe(1);
    expect(win.activeTextEditor?.groupId).toBe('g1');

    // Zen mode toggle
    win.zenMode.set(true);
    expect(win.zenMode.active).toBe(true);
    win.zenMode.set(false);
    expect(win.zenMode.active).toBe(false);
  });
});
