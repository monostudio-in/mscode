// src/ui/components/FilePicker/filePickerTabs.ts
// Pure tab state & Android-like horizontal pager math helpers (no @/ imports for direct bun test).

export interface FilePickerTab {
  id: string;
  /** Sequential display number shown as `Tab 1`, `Tab 2`, etc. */
  number: number;
  /** Active directory path inside this tab (never `'ROOT'`). */
  path: string;
  /** Full navigation stack for reliable back navigation (including content:// SAF URIs). */
  navStack: string[];
  /** Last remembered scroll positions keyed by directory path. */
  scrollByPath?: Record<string, number>;
}

export interface FilePickerTabsSnapshot {
  tabs: FilePickerTab[];
  /** Currently active tab ID, or `null` when viewing the `+` Storage/Recent root screen. */
  activeTabId: string | null;
}

export const EMPTY_FILE_PICKER_TABS: FilePickerTabsSnapshot = {
  tabs: [],
  activeTabId: null,
};

export const SWIPE_COMMIT_RATIO = 0.28;
export const SWIPE_VELOCITY_THRESHOLD = 0.45; // px/ms
export const SWIPE_AXIS_LOCK_PX = 10;
export const SWIPE_EDGE_RESISTANCE = 0.22;

function sanitizeNavStack(path: string, rawStack?: unknown): string[] {
  if (Array.isArray(rawStack)) {
    const cleaned = rawStack.filter(
      (entry): entry is string => typeof entry === 'string' && entry.trim().length > 0,
    );
    if (cleaned.length > 0) {
      if (cleaned[0] !== 'ROOT') cleaned.unshift('ROOT');
      if (cleaned[cleaned.length - 1] !== path) cleaned.push(path);
      return cleaned;
    }
  }
  return ['ROOT', path];
}

function sanitizeScrollMap(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, number> = {};
  let hasAny = false;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      out[k] = Math.round(v);
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

/** Validates and normalizes persisted global FilePicker tabs JSON. */
export function normalizeFilePickerTabsSnapshot(raw: unknown): FilePickerTabsSnapshot {
  if (!raw || typeof raw !== 'object') {
    return { tabs: [], activeTabId: null };
  }

  const obj = raw as { tabs?: unknown; activeTabId?: unknown };
  const rawTabs = Array.isArray(obj.tabs) ? obj.tabs : [];
  const seenIds = new Set<string>();
  const tabs: FilePickerTab[] = [];
  let maxNumber = 0;

  for (const item of rawTabs) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<FilePickerTab>;
    const path = typeof rec.path === 'string' ? rec.path.trim() : '';
    if (!path || path === 'ROOT') continue;

    let id = typeof rec.id === 'string' && rec.id.trim().length > 0 ? rec.id.trim() : '';
    if (!id || seenIds.has(id)) {
      id = `fp-tab-${Date.now().toString(36)}-${tabs.length + 1}`;
    }
    seenIds.add(id);

    const parsedNum = Number(rec.number);
    const number =
      Number.isInteger(parsedNum) && parsedNum > 0 ? parsedNum : maxNumber + 1;
    if (number > maxNumber) maxNumber = number;

    tabs.push({
      id,
      number,
      path,
      navStack: sanitizeNavStack(path, rec.navStack),
      scrollByPath: sanitizeScrollMap(rec.scrollByPath),
    });
  }

  const rawActiveId = typeof obj.activeTabId === 'string' ? obj.activeTabId : null;
  const activeTabId =
    rawActiveId && tabs.some((t) => t.id === rawActiveId) ? rawActiveId : null;

  return { tabs, activeTabId };
}

/** Next sequential tab number (`1` when empty, otherwise `max + 1`). */
export function getNextTabNumber(tabs: FilePickerTab[]): number {
  if (tabs.length === 0) return 1;
  let max = 0;
  for (const t of tabs) {
    if (t.number > max) max = t.number;
  }
  return max + 1;
}

const KNOWN_ROOT_LABELS: Record<string, string> = {
  '/storage/emulated/0': 'Internal Storage',
};

/**
 * Returns the readable label for a File Picker tab:
 * - Folder tabs show their folder name (e.g. `.../Code` -> `Code`).
 * - Storage root page (`ROOT` or missing path) shows `Tab ${number}`.
 */
export function getTabDisplayLabel(tab: Pick<FilePickerTab, 'number'> & { path?: string }): string {
  const rawPath = typeof tab.path === 'string' ? tab.path.trim() : '';
  if (!rawPath || rawPath === 'ROOT') {
    return `Tab ${tab.number}`;
  }
  const normalized = rawPath.replace(/[\\/]+$/, '');
  const known = KNOWN_ROOT_LABELS[normalized];
  if (known) return known;
  const base = getBasenameFromPath(rawPath);
  return base || `Tab ${tab.number}`;
}

/** Label for the single Storage/Home tab (`Tab 1` when empty, otherwise `Tab N`). */
export function getStorageTabLabel(tabs: FilePickerTab[]): string {
  return `Tab ${getNextTabNumber(tabs)}`;
}

/**
 * Resolves clicking the `+` (New Tab) button in the File Picker:
 * - If a Storage tab already exists (or Home `null` is already open), jumps to it instead of duplicating.
 */
export function resolveNewTabAction(
  snapshot: FilePickerTabsSnapshot,
): { kind: 'switch'; tabId: string | null } | { kind: 'noop' } {
  const existingStorage = snapshot.tabs.find((t) => !t.path || t.path.trim() === 'ROOT');
  if (existingStorage) {
    return snapshot.activeTabId === existingStorage.id
      ? { kind: 'noop' }
      : { kind: 'switch', tabId: existingStorage.id };
  }
  if (snapshot.activeTabId === null) {
    return { kind: 'noop' };
  }
  return { kind: 'switch', tabId: null };
}

export function createFilePickerTab(
  existingTabs: FilePickerTab[],
  path: string,
  navStack?: string[],
  customId?: string,
): FilePickerTab {
  const number = getNextTabNumber(existingTabs);
  const id =
    customId ||
    `fp-tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  return {
    id,
    number,
    path,
    navStack: sanitizeNavStack(path, navStack),
  };
}

export function closeFilePickerTab(
  snapshot: FilePickerTabsSnapshot,
  tabId: string,
): FilePickerTabsSnapshot {
  const idx = snapshot.tabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return snapshot;

  const nextTabs = snapshot.tabs.filter((t) => t.id !== tabId);
  if (nextTabs.length === 0) {
    return { tabs: [], activeTabId: null };
  }

  const normalizedTabs =
    nextTabs.length === 1 && nextTabs[0].number !== 1
      ? [{ ...nextTabs[0], number: 1 }]
      : nextTabs;

  if (snapshot.activeTabId !== tabId) {
    return { tabs: normalizedTabs, activeTabId: snapshot.activeTabId };
  }

  // Prefer the neighbor to the right, otherwise the one to the left.
  const nextActive = normalizedTabs[idx] ?? normalizedTabs[idx - 1] ?? null;
  return {
    tabs: normalizedTabs,
    activeTabId: nextActive ? nextActive.id : null,
  };
}

/**
 * Spatial pager index mapping:
 *   0       => Home (`+` Storage Locations & Recent Workspaces)
 *   1 .. N  => Open tabs (`tabs[0]` .. `tabs[N - 1]`)
 * Placing Home at index 0 aligns the right-edge `>` peek button naturally with `Tab 1` to the right.
 */
export function getTabPagerIndex(snapshot: FilePickerTabsSnapshot): number {
  if (!snapshot.activeTabId) return 0;
  const idx = snapshot.tabs.findIndex((t) => t.id === snapshot.activeTabId);
  return idx >= 0 ? idx + 1 : 0;
}

export function getTabIdForPagerIndex(
  tabs: FilePickerTab[],
  pagerIndex: number,
): string | null {
  if (pagerIndex <= 0) return null;
  const tab = tabs[pagerIndex - 1];
  return tab ? tab.id : null;
}

/** Show the right-edge `>` swipe-hint button only on the Home/New-Tab screen when ≥1 tab is open. */
export function shouldShowTabPeekButton(snapshot: FilePickerTabsSnapshot): boolean {
  return snapshot.activeTabId === null && snapshot.tabs.length >= 1;
}

/** Tab bar is always visible in FilePicker (showing `Tab 1` even when only a single tab or root view is open). */
export function shouldShowFilePickerTabBar(_snapshot: FilePickerTabsSnapshot): boolean {
  return true;
}

/** Applies rubber-band resistance at outer pager edges (index 0 pulling right, last index pulling left). */
export function applyPagerEdgeResistance(
  rawOffsetX: number,
  currentIndex: number,
  totalPages: number,
): number {
  if (totalPages <= 1) return rawOffsetX * SWIPE_EDGE_RESISTANCE;
  if (currentIndex === 0 && rawOffsetX > 0) {
    return rawOffsetX * SWIPE_EDGE_RESISTANCE;
  }
  if (currentIndex === totalPages - 1 && rawOffsetX < 0) {
    return rawOffsetX * SWIPE_EDGE_RESISTANCE;
  }
  return rawOffsetX;
}

/** Resolves which pager index to snap to after a horizontal drag release. */
export function resolveSwipeTargetIndex(
  currentIndex: number,
  totalPages: number,
  offsetX: number,
  velocityX: number,
  pageWidth: number,
): number {
  if (totalPages <= 1 || pageWidth <= 0) return currentIndex;
  const threshold = pageWidth * SWIPE_COMMIT_RATIO;

  const commitNext = offsetX < -threshold || velocityX < -SWIPE_VELOCITY_THRESHOLD;
  const commitPrev = offsetX > threshold || velocityX > SWIPE_VELOCITY_THRESHOLD;

  if (commitNext && currentIndex < totalPages - 1) {
    return currentIndex + 1;
  }
  if (commitPrev && currentIndex > 0) {
    return currentIndex - 1;
  }
  return currentIndex;
}

/** Helper to derive a readable item name from a file path or content URI. */
export function getBasenameFromPath(path: string): string {
  if (!path) return '';
  let raw = path;
  if (path.startsWith('content://')) {
    try {
      const doc = path.match(/\/document\/([^?#]+)/);
      const tree = !doc ? path.match(/\/tree\/([^?#]+)/) : null;
      if (doc) {
        raw = decodeURIComponent(doc[1]);
      } else if (tree) {
        raw = decodeURIComponent(tree[1]);
      }
      // SAF doc IDs often look like "primary:Projects/Code" or "raw:/storage/.../Code"
      const colonIdx = raw.lastIndexOf(':');
      if (!raw.startsWith('/') && colonIdx >= 0) {
        raw = raw.slice(colonIdx + 1);
      }
    } catch {
      raw = path;
    }
  }
  const clean = raw.replace(/[\\/]+$/, '');
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}
