import { describe, expect, test } from 'bun:test';
import {
  applyPagerEdgeResistance,
  closeFilePickerTab,
  createFilePickerTab,
  EMPTY_FILE_PICKER_TABS,
  getBasenameFromPath,
  getNextTabNumber,
  getStorageTabLabel,
  getTabDisplayLabel,
  getTabIdForPagerIndex,
  getTabPagerIndex,
  normalizeFilePickerTabsSnapshot,
  resolveNewTabAction,
  resolveSwipeTargetIndex,
  shouldShowFilePickerTabBar,
  shouldShowTabPeekButton,
  SWIPE_EDGE_RESISTANCE,
  type FilePickerTabsSnapshot,
} from '../src/ui/components/FilePicker/filePickerTabs';

describe('normalizeFilePickerTabsSnapshot', () => {
  test('returns empty snapshot for invalid values', () => {
    expect(normalizeFilePickerTabsSnapshot(null)).toEqual(EMPTY_FILE_PICKER_TABS);
    expect(normalizeFilePickerTabsSnapshot(undefined)).toEqual(EMPTY_FILE_PICKER_TABS);
    expect(normalizeFilePickerTabsSnapshot('bad')).toEqual(EMPTY_FILE_PICKER_TABS);
  });

  test('drops ROOT or empty-path tabs and sanitizes navStack & scrollByPath', () => {
    const normalized = normalizeFilePickerTabsSnapshot({
      tabs: [
        { id: 'drop-root', number: 1, path: 'ROOT' },
        { id: 'drop-empty', number: 2, path: '   ' },
        {
          id: 't1',
          number: 1,
          path: '/storage/emulated/0/Projects',
          navStack: ['/storage/emulated/0'],
          scrollByPath: { '/storage/emulated/0': 123.7, bad: -5, nan: Number.NaN },
        },
        {
          id: 't1', // duplicate ID should be regenerated
          number: -3, // invalid number should become max + 1
          path: '/workspace/app',
        },
      ],
      activeTabId: 't1',
    });

    expect(normalized.tabs.length).toBe(2);
    expect(normalized.tabs[0]).toEqual({
      id: 't1',
      number: 1,
      path: '/storage/emulated/0/Projects',
      navStack: ['ROOT', '/storage/emulated/0', '/storage/emulated/0/Projects'],
      scrollByPath: { '/storage/emulated/0': 124 },
    });
    expect(normalized.tabs[1].id).not.toBe('t1');
    expect(normalized.tabs[1].number).toBe(2);
    expect(normalized.tabs[1].navStack).toEqual(['ROOT', '/workspace/app']);
    expect(normalized.tabs[1].scrollByPath).toBeUndefined();
    expect(normalized.activeTabId).toBe('t1');
  });

  test('clears activeTabId when it does not exist in tabs', () => {
    const normalized = normalizeFilePickerTabsSnapshot({
      tabs: [{ id: 'a', number: 1, path: '/a' }],
      activeTabId: 'missing',
    });
    expect(normalized.activeTabId).toBeNull();
  });
});

describe('tab numbering and creation', () => {
  test('computes next tab number and shows folder basename or Tab N for Storage', () => {
    expect(getNextTabNumber([])).toBe(1);
    expect(getStorageTabLabel([])).toBe('Tab 1');
    expect(getTabDisplayLabel({ number: 1, path: 'ROOT' })).toBe('Tab 1');
    expect(getTabDisplayLabel({ number: 3 })).toBe('Tab 3');

    const t1 = createFilePickerTab([], '/dir/Code', undefined, 't1');
    expect(t1.number).toBe(1);
    expect(getTabDisplayLabel(t1)).toBe('Code');

    const t2 = createFilePickerTab([t1], '/storage/emulated/0', ['ROOT'], 't2');
    expect(t2.number).toBe(2);
    expect(getTabDisplayLabel(t2)).toBe('Internal Storage');

    expect(getStorageTabLabel([t1, t2])).toBe('Tab 3');

    // After closing Tab 1, next tab still increments from max existing number.
    expect(getNextTabNumber([t2])).toBe(3);
  });

  test('jumps to existing Storage tab instead of creating a duplicate', () => {
    const t1 = createFilePickerTab([], '/dir/Code', undefined, 't1');
    expect(resolveNewTabAction({ tabs: [], activeTabId: null })).toEqual({ kind: 'noop' });
    expect(resolveNewTabAction({ tabs: [t1], activeTabId: null })).toEqual({ kind: 'noop' });
    expect(resolveNewTabAction({ tabs: [t1], activeTabId: 't1' })).toEqual({ kind: 'switch', tabId: null });
    const legacyStorage = { id: 's1', number: 2, path: 'ROOT', navStack: ['ROOT'] };
    expect(resolveNewTabAction({ tabs: [t1, legacyStorage], activeTabId: 't1' })).toEqual({
      kind: 'switch',
      tabId: 's1',
    });
    expect(resolveNewTabAction({ tabs: [t1, legacyStorage], activeTabId: 's1' })).toEqual({ kind: 'noop' });
  });
});

describe('closeFilePickerTab', () => {
  const t1 = createFilePickerTab([], '/one', undefined, 't1');
  const t2 = createFilePickerTab([t1], '/two', undefined, 't2');
  const t3 = createFilePickerTab([t1, t2], '/three', undefined, 't3');

  test('returns same snapshot when tabId does not exist', () => {
    const snap: FilePickerTabsSnapshot = { tabs: [t1], activeTabId: 't1' };
    expect(closeFilePickerTab(snap, 'unknown')).toBe(snap);
  });

  test('keeps activeTabId when closing an inactive tab', () => {
    const next = closeFilePickerTab({ tabs: [t1, t2, t3], activeTabId: 't2' }, 't1');
    expect(next.tabs.map((t) => t.id)).toEqual(['t2', 't3']);
    expect(next.activeTabId).toBe('t2');
  });

  test('prefers right neighbor when closing active middle tab', () => {
    const next = closeFilePickerTab({ tabs: [t1, t2, t3], activeTabId: 't2' }, 't2');
    expect(next.tabs.map((t) => t.id)).toEqual(['t1', 't3']);
    expect(next.activeTabId).toBe('t3');
  });

  test('falls back to left neighbor when closing active last tab', () => {
    const next = closeFilePickerTab({ tabs: [t1, t2], activeTabId: 't2' }, 't2');
    expect(next.tabs.map((t) => t.id)).toEqual(['t1']);
    expect(next.tabs[0].number).toBe(1);
    expect(next.activeTabId).toBe('t1');
  });

  test('renumbers sole remaining tab to 1 while keeping folder label', () => {
    const next = closeFilePickerTab({ tabs: [t1, t2], activeTabId: 't2' }, 't1');
    expect(next.tabs.map((t) => t.id)).toEqual(['t2']);
    expect(next.tabs[0].number).toBe(1);
    expect(getTabDisplayLabel(next.tabs[0])).toBe('two');
    expect(getTabDisplayLabel({ number: next.tabs[0].number, path: 'ROOT' })).toBe('Tab 1');
    expect(next.activeTabId).toBe('t2');
  });

  test('returns to root (null activeTabId) when closing last remaining tab', () => {
    const next = closeFilePickerTab({ tabs: [t1], activeTabId: 't1' }, 't1');
    expect(next).toEqual(EMPTY_FILE_PICKER_TABS);
  });
});

describe('pager mapping and visibility flags', () => {
  const t1 = createFilePickerTab([], '/one', undefined, 't1');
  const t2 = createFilePickerTab([t1], '/two', undefined, 't2');

  test('maps Home to index 0 and tabs to 1..N', () => {
    expect(getTabPagerIndex({ tabs: [t1, t2], activeTabId: null })).toBe(0);
    expect(getTabPagerIndex({ tabs: [t1, t2], activeTabId: 't1' })).toBe(1);
    expect(getTabPagerIndex({ tabs: [t1, t2], activeTabId: 't2' })).toBe(2);
    expect(getTabPagerIndex({ tabs: [t1, t2], activeTabId: 'nope' })).toBe(0);

    expect(getTabIdForPagerIndex([t1, t2], 0)).toBeNull();
    expect(getTabIdForPagerIndex([t1, t2], -1)).toBeNull();
    expect(getTabIdForPagerIndex([t1, t2], 1)).toBe('t1');
    expect(getTabIdForPagerIndex([t1, t2], 2)).toBe('t2');
    expect(getTabIdForPagerIndex([t1, t2], 3)).toBeNull();
  });

  test('controls tab bar and right-edge peek button visibility', () => {
    expect(shouldShowFilePickerTabBar(EMPTY_FILE_PICKER_TABS)).toBe(true);
    expect(shouldShowTabPeekButton(EMPTY_FILE_PICKER_TABS)).toBe(false);

    // Home screen with open tab: tab bar stays visible, peek hint shown.
    const homeWithTab: FilePickerTabsSnapshot = { tabs: [t1], activeTabId: null };
    expect(shouldShowFilePickerTabBar(homeWithTab)).toBe(true);
    expect(shouldShowTabPeekButton(homeWithTab)).toBe(true);

    // Inside active tab: tab bar shown, peek hint hidden.
    const insideTab: FilePickerTabsSnapshot = { tabs: [t1], activeTabId: 't1' };
    expect(shouldShowFilePickerTabBar(insideTab)).toBe(true);
    expect(shouldShowTabPeekButton(insideTab)).toBe(false);
  });
});

describe('swipe resistance and target resolution', () => {
  test('applies edge resistance at outer boundaries only', () => {
    expect(applyPagerEdgeResistance(100, 0, 3)).toBeCloseTo(100 * SWIPE_EDGE_RESISTANCE);
    expect(applyPagerEdgeResistance(-100, 0, 3)).toBe(-100);
    expect(applyPagerEdgeResistance(-100, 2, 3)).toBeCloseTo(-100 * SWIPE_EDGE_RESISTANCE);
    expect(applyPagerEdgeResistance(100, 2, 3)).toBe(100);
    expect(applyPagerEdgeResistance(100, 1, 3)).toBe(100);
    expect(applyPagerEdgeResistance(-100, 1, 3)).toBe(-100);
    expect(applyPagerEdgeResistance(-100, 0, 1)).toBeCloseTo(-100 * SWIPE_EDGE_RESISTANCE);
  });

  test('commits tab change past distance or velocity threshold', () => {
    // 28% of 400px = 112px
    expect(resolveSwipeTargetIndex(0, 3, -80, -0.1, 400)).toBe(0);
    expect(resolveSwipeTargetIndex(0, 3, -120, -0.1, 400)).toBe(1);
    expect(resolveSwipeTargetIndex(0, 3, -30, -0.6, 400)).toBe(1);
    expect(resolveSwipeTargetIndex(1, 3, 120, 0.1, 400)).toBe(0);
    expect(resolveSwipeTargetIndex(1, 3, 25, 0.7, 400)).toBe(0);
    // Clamps at boundaries
    expect(resolveSwipeTargetIndex(0, 3, 200, 1.0, 400)).toBe(0);
    expect(resolveSwipeTargetIndex(2, 3, -200, -1.0, 400)).toBe(2);
    expect(resolveSwipeTargetIndex(0, 1, -200, -1.0, 400)).toBe(0);
  });
});

describe('getBasenameFromPath', () => {
  test('extracts basename for POSIX paths and SAF content URIs', () => {
    expect(getBasenameFromPath('')).toBe('');
    expect(getBasenameFromPath('/storage/emulated/0/Projects/app/')).toBe('app');
    expect(
      getBasenameFromPath(
        'content://com.android.externalstorage.documents/tree/primary%3AWork/document/primary%3AWork%2Fsrc%2Findex.ts',
      ),
    ).toBe('index.ts');
    expect(
      getBasenameFromPath('content://com.android.externalstorage.documents/tree/primary%3AProjects%2FCode'),
    ).toBe('Code');
  });
});
