// src/features/statusbar/utils/statusBarLayout.ts
import type { StatusBarItem } from '../store/statusBarStore';

export type StatusBarPosition = 'bottom' | 'top' | 'left' | 'right';
export type StatusBarSplitMode = 'noSplit' | 'top' | 'left' | 'right';

export interface CustomStatusBarItemConfig {
  id?: string;
  label?: string;
  icon?: string;
  command?: string;
  alignment?: 'left' | 'right';
  tooltip?: string;
  priority?: number;
  color?: string;
}

/**
 * Basic right-side editor controls that move to the split bar when
 * `workbench.statusBar.split` is enabled (`top` | `left` | `right`).
 * Extension items (`lsp-status`, Prettier, Go Live, etc.), `lang-mode`,
 * custom command buttons, and notifications stay on the primary bar.
 */
export const BASIC_SPLIT_ITEM_IDS = new Set<string>([
  'quick-keyboard',
  'eol',
  'encoding',
  'indent',
  'cursor-pos',
]);

/** Preferred order for basic split items: [quick key], CRLF, UTF-8, Sp:2, Ln:X Col:Y */
const BASIC_SPLIT_ORDER: Record<string, number> = {
  'quick-keyboard': 10,
  eol: 20,
  encoding: 30,
  indent: 40,
  'cursor-pos': 50,
};

/** Maps built-in status bar item IDs to their visibility toggle setting keys. */
export const STATUS_BAR_ITEM_TOGGLE_MAP: Record<string, string> = {
  'git.branch': 'workbench.statusBar.items.git',
  'git.sync': 'workbench.statusBar.items.git',
  'git.blame': 'workbench.statusBar.items.git',
  'problems': 'workbench.statusBar.items.problems',
  'problems-error': 'workbench.statusBar.items.problems',
  'problems-warn': 'workbench.statusBar.items.problems',
  'cursor-pos': 'workbench.statusBar.items.cursor',
  indent: 'workbench.statusBar.items.indentation',
  encoding: 'workbench.statusBar.items.encoding',
  eol: 'workbench.statusBar.items.eol',
  'lang-mode': 'workbench.statusBar.items.language',
  'quick-keyboard': 'workbench.statusBar.items.quickKeyboard',
  'lsp-status': 'workbench.statusBar.items.lsp',
  'ts-lsp-status': 'workbench.statusBar.items.lsp',
  'php-lsp-status': 'workbench.statusBar.items.lsp',
  'language-support.php.php-lsp-status': 'workbench.statusBar.items.lsp',
  'vue-lsp-status': 'workbench.statusBar.items.lsp',
  'language-support.vue.vue-lsp-status': 'workbench.statusBar.items.lsp',
  'notif-bell': 'workbench.statusBar.items.notifications',
};

export function normalizeStatusBarPosition(raw: unknown): StatusBarPosition {
  if (raw === 'top' || raw === 'left' || raw === 'right' || raw === 'bottom') {
    return raw;
  }
  return 'bottom';
}

export function normalizeStatusBarSplit(raw: unknown): StatusBarSplitMode {
  if (raw === 'top' || raw === 'left' || raw === 'right' || raw === 'noSplit') {
    return raw;
  }
  return 'noSplit';
}

export function resolveStatusBarHeight(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 24;
  return Math.max(18, Math.min(48, Math.round(num)));
}

export function isStatusBarItemEnabledBySettings(
  itemId: string,
  settings: Record<string, unknown>,
): boolean {
  const settingKey =
    STATUS_BAR_ITEM_TOGGLE_MAP[itemId] ??
    (itemId.endsWith('.php-lsp-status') || itemId.endsWith('.lsp-status')
      ? 'workbench.statusBar.items.lsp'
      : undefined);
  if (!settingKey) return true;
  return settings[settingKey] !== false;
}

export function resolveCustomStatusBarItems(
  raw: unknown,
  executeCommand: (commandId: string) => void,
): StatusBarItem[] {
  if (!Array.isArray(raw)) return [];
  const resolved: StatusBarItem[] = [];
  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const cfg = entry as CustomStatusBarItemConfig;
    const label = typeof cfg.label === 'string' ? cfg.label.trim() : '';
    const icon = typeof cfg.icon === 'string' ? cfg.icon.trim() : '';
    const cmd = typeof cfg.command === 'string' ? cfg.command.trim() : '';
    if (!label && !icon) return;

    const id =
      typeof cfg.id === 'string' && cfg.id.trim().length > 0
        ? `custom.${cfg.id.trim()}`
        : `custom.statusbar.${idx}`;

    resolved.push({
      id,
      alignment: cfg.alignment === 'left' ? 'left' : 'right',
      priority: typeof cfg.priority === 'number' && Number.isFinite(cfg.priority) ? cfg.priority : 30 - idx,
      label: label || undefined,
      icon: icon || undefined,
      color: typeof cfg.color === 'string' && cfg.color.trim() ? cfg.color.trim() : undefined,
      tooltip: (typeof cfg.tooltip === 'string' && cfg.tooltip.trim()) || label || cmd || undefined,
      command: cmd || undefined,
      onClick: cmd ? () => executeCommand(cmd) : undefined,
    });
  });
  return resolved;
}

export function filterVisibleStatusBarItems(
  items: StatusBarItem[],
  settings: Record<string, unknown>,
  evaluateWhen: (when: string) => boolean,
): StatusBarItem[] {
  return items.filter((item) => {
    if (item.hidden) return false;
    if (!isStatusBarItemEnabledBySettings(item.id, settings)) return false;
    if (item.when && !evaluateWhen(item.when)) return false;
    return true;
  });
}

export interface PartitionedStatusBarItems {
  primaryLeft: StatusBarItem[];
  primaryRight: StatusBarItem[];
  splitItems: StatusBarItem[];
}

export function partitionStatusBarItems(
  visibleItems: StatusBarItem[],
  splitMode: StatusBarSplitMode,
): PartitionedStatusBarItems {
  const byPriorityDesc = (a: StatusBarItem, b: StatusBarItem) =>
    (b.priority ?? 0) - (a.priority ?? 0);

  const byRightOrder = (a: StatusBarItem, b: StatusBarItem) => {
    const aPinned = a.pinned ? 1 : 0;
    const bPinned = b.pinned ? 1 : 0;
    if (aPinned !== bPinned) return aPinned - bPinned;
    return byPriorityDesc(a, b);
  };

  const byLeftOrder = (a: StatusBarItem, b: StatusBarItem) => {
    const aPinned = a.pinned ? 1 : 0;
    const bPinned = b.pinned ? 1 : 0;
    if (aPinned !== bPinned) return bPinned - aPinned;
    return byPriorityDesc(a, b);
  };

  if (splitMode === 'noSplit') {
    const primaryLeft = visibleItems.filter((i) => i.alignment === 'left').sort(byLeftOrder);
    const primaryRight = visibleItems.filter((i) => i.alignment === 'right').sort(byRightOrder);
    return { primaryLeft, primaryRight, splitItems: [] };
  }

  const splitItems = visibleItems
    .filter((i) => BASIC_SPLIT_ITEM_IDS.has(i.id))
    .sort((a, b) => (BASIC_SPLIT_ORDER[a.id] ?? 100) - (BASIC_SPLIT_ORDER[b.id] ?? 100));

  const primaryLeft = visibleItems
    .filter((i) => i.alignment === 'left' && !BASIC_SPLIT_ITEM_IDS.has(i.id))
    .sort(byLeftOrder);

  const primaryRight = visibleItems
    .filter((i) => i.alignment === 'right' && !BASIC_SPLIT_ITEM_IDS.has(i.id))
    .sort(byRightOrder);

  return { primaryLeft, primaryRight, splitItems };
}

export interface OverflowSplitResult {
  visibleIndices: number[];
  overflowIndices: number[];
}

/**
 * Computes which item indices fit in `availableSize` and which strictly overflow.
 * When all items fit, `overflowIndices` is empty. When overflowing, reserves space
 * for the `...` button + pinned items first, then packs remaining items in order.
 * Overflowing items are excluded from `visibleIndices` so they never render clipped.
 */
export function computeOverflowSplit(
  itemSizes: readonly number[],
  availableSize: number,
  moreButtonSize: number,
  pinnedFlags?: readonly boolean[],
  gap = 0,
): OverflowSplitResult {
  const count = itemSizes.length;
  if (count === 0) return { visibleIndices: [], overflowIndices: [] };
  if (!Number.isFinite(availableSize) || availableSize <= 0) {
    return { visibleIndices: itemSizes.map((_, i) => i), overflowIndices: [] };
  }

  const totalNatural =
    itemSizes.reduce((acc, s) => acc + Math.max(0, s), 0) + Math.max(0, count - 1) * gap;

  // Tolerance of 1px for sub-pixel rounding
  if (totalNatural <= availableSize + 1) {
    return {
      visibleIndices: itemSizes.map((_, i) => i),
      overflowIndices: [],
    };
  }

  const isPinned = (i: number) => Boolean(pinnedFlags?.[i]);
  let budget = Math.max(0, availableSize - Math.max(0, moreButtonSize) - gap);

  // Reserve space for pinned items first
  const pinnedSet = new Set<number>();
  for (let i = 0; i < count; i++) {
    if (isPinned(i)) {
      const sz = Math.max(0, itemSizes[i] ?? 0);
      pinnedSet.add(i);
      budget = Math.max(0, budget - sz - gap);
    }
  }

  const visibleSet = new Set<number>(pinnedSet);
  const overflowIndices: number[] = [];

  for (let i = 0; i < count; i++) {
    if (pinnedSet.has(i)) continue;
    const sz = Math.max(0, itemSizes[i] ?? 0);
    const needed = sz + (visibleSet.size > 0 ? gap : 0);
    if (needed <= budget + 0.5) {
      visibleSet.add(i);
      budget -= needed;
    } else {
      overflowIndices.push(i);
    }
  }

  // If every non-pinned item actually fit after reservation, double-check
  const visibleIndices: number[] = [];
  for (let i = 0; i < count; i++) {
    if (visibleSet.has(i)) visibleIndices.push(i);
  }

  return { visibleIndices, overflowIndices };
}
