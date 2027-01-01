// src/ui/components/FilePicker/FilePickerModal.tsx
import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Modal } from '../Modal/Modal';
import { useFilePickerStore } from '@/store/filePickerStore';
import { useFilePickerTabStore } from '@/store/filePickerTabStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useMenuStore } from '@/store/menuStore'; 
import { useRecentStore } from '@/store/recentStore';
import { useBackButtonStore } from '@/store/backButtonStore';
import { fs } from '@/core/fileSystem';
import type { FileStat } from '@/core/fileSystem/IFileSystem';
import { Icon } from '../Icon/IconRegistry'; 
import { installMsxtExtensionWithFeedback, isMsxtFile } from '@/features/extensions/services/msxtIconService';
import { findMatchingFilterIndexForFileName } from '@/features/editor/utils/untitledLanguageAutoDetect';

import { FilePickerToolbar, type SortMode } from './FilePickerToolbar';
import {
  FilePickerList,
  type InlineEditState,
  type FilePickerListHandle,
  type FilePickerNavTransition,
  type FilePickerOutgoingPage,
} from './FilePickerList';
import { FilePickerFooter } from './FilePickerFooter';
import { folderMetaCache } from './filePickerMeta';
import {
  SWIPE_AXIS_LOCK_PX,
  applyPagerEdgeResistance,
  getBasenameFromPath,
  getStorageTabLabel,
  getTabDisplayLabel,
  getTabIdForPagerIndex,
  getTabPagerIndex,
  resolveNewTabAction,
  resolveSwipeTargetIndex,
  shouldShowFilePickerTabBar,
  shouldShowTabPeekButton,
  type FilePickerTab,
} from './filePickerTabs';
import './FilePicker.css';
import { CompressModal } from './compress';
import type { CompressSource } from './compress';
import { Button } from '../Button/Button';
import { t, useLocale } from '@/core/l10n';

const HOME_SNAPSHOT_KEY = '__HOME__';
const EMPTY_SELECTED_PATHS: Set<string> = new Set();
const NOOP = () => {};
const NOOP_CONTEXT = (_e: unknown, _item?: FileStat) => {};

interface CapturedPageSnapshot {
  node: HTMLElement;
  scrollTop: number;
  path: string;
  signature: string;
}

/** Pure filter + sort matching the active FilePickerList view so cold tab previews never mismatch. */
function filterAndSortFilePickerItems(
  items: FileStat[],
  showHidden: boolean,
  searchQuery: string,
  activeExtensions: string[] | undefined,
  sortMode: SortMode,
): FileStat[] {
  const trimmedQuery = searchQuery.trim().toLowerCase();
  const list = items.filter((item) => {
    if (!showHidden && item.name.startsWith('.')) return false;
    if (trimmedQuery && !item.name.toLowerCase().includes(trimmedQuery)) return false;
    if (item.isDirectory) return true;
    if (activeExtensions && activeExtensions.length > 0) {
      const ext = item.name.split('.').pop() || '';
      return activeExtensions.includes(ext);
    }
    return true;
  });

  list.sort((a, b) => {
    if (sortMode === 'time') {
      const ta = a.mtime ?? a.ctime ?? 0;
      const tb = b.mtime ?? b.ctime ?? 0;
      if (ta !== tb) return tb - ta;
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    }
    if (sortMode === 'size') {
      const sa = a.isDirectory ? (folderMetaCache.get(a.path)?.sizeBytes ?? -1) : (a.size ?? -1);
      const sb = b.isDirectory ? (folderMetaCache.get(b.path)?.sizeBytes ?? -1) : (b.size ?? -1);
      if (sa !== sb) return sb - sa;
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    }
    if (sortMode === 'type') {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    }
    if (sortMode === 'name-desc') {
      return b.name.localeCompare(a.name, undefined, { sensitivity: 'base' });
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
  return list;
}

/** Mounts a frozen DOM clone of a tab at its exact scroll offset for zero-jolt Android-like sliding. */
const NeighborSnapshotView: React.FC<{ snapshot: CapturedPageSnapshot }> = ({ snapshot }) => {
  const hostRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const cloned = snapshot.node.cloneNode(true) as HTMLElement;
    const clonedList = cloned.querySelector('.ms-filepicker-list') as HTMLElement | null;
    if (clonedList) {
      clonedList.style.overflow = 'hidden';
    }
    host.replaceChildren(cloned);
    if (clonedList && snapshot.scrollTop > 0) {
      clonedList.scrollTop = snapshot.scrollTop;
    }
    return () => {
      host.replaceChildren();
    };
  }, [snapshot]);

  return <div ref={hostRef} className="ms-filepicker-snapshot-host" aria-hidden="true" />;
};

type ClipboardEntry = { path: string; name: string; isCut: boolean };

type PickerDialogState =
  | { kind: 'notice'; title: string; message: string }
  | { kind: 'confirm-delete'; item: FileStat }
  | { kind: 'confirm-delete-multi'; items: Array<{ path: string; name: string }> }
  | { kind: 'rename-storage'; item: FileStat; value: string }
  | null;

const LAST_DIR_STORAGE_KEY = 'mscode.filePicker.lastDir';
const LAST_STACK_STORAGE_KEY = 'mscode.filePicker.lastNavStack';

function readSavedLastDir(): { path: string; stack: string[] } | null {
  try {
    const savedPath = localStorage.getItem(LAST_DIR_STORAGE_KEY);
    if (!savedPath || savedPath === 'ROOT') return null;
    let stack: string[] = ['ROOT', savedPath];
    const rawStack = localStorage.getItem(LAST_STACK_STORAGE_KEY);
    if (rawStack) {
      const parsed = JSON.parse(rawStack);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed[parsed.length - 1] === savedPath) {
        stack = parsed.filter((s): s is string => typeof s === 'string' && s.length > 0);
      }
    }
    return { path: savedPath, stack };
  } catch {
    return null;
  }
}

function saveLastDir(path: string, stack: string[]): void {
  try {
    localStorage.setItem(LAST_DIR_STORAGE_KEY, path);
    localStorage.setItem(LAST_STACK_STORAGE_KEY, JSON.stringify(stack));
  } catch {
    // ignore storage quota errors
  }
}

export const FilePickerModal: React.FC = () => {
  useLocale();
  const { isOpen, options, closePicker } = useFilePickerStore();
  // Preserve last options during close so <Modal> plays its full Material 3 exit animation
  const cachedOptionsRef = useRef(options);
  if (options) {
    cachedOptionsRef.current = options;
  }
  const activeOptions = options ?? cachedOptionsRef.current;

  const settings = useSettingsStore(s => s.settings);
  const openMode = settings['workbench.explorer.openMode'] ?? 'singleClick';
  const rememberLastDirectory = settings['workbench.filePicker.rememberLastDirectory'] ?? true;
  const defaultShowHidden = settings['workbench.filePicker.showHiddenFiles'] ?? true;
  const showFileSize = settings['workbench.filePicker.showFileSize'] ?? true;
  const showTimestamps = settings['workbench.filePicker.showTimestamps'] ?? true;
  const showFolderCounts = settings['workbench.filePicker.showFolderCounts'] ?? true;
  const showFolderSize = settings['workbench.filePicker.showFolderSize'] ?? true;
  const showBookmarksBar = settings['workbench.filePicker.showBookmarksBar'] ?? true;
  const showRecentTab = settings['workbench.filePicker.showRecentTab'] ?? true;
  const isSystemRootUnlocked =
    String(settings['workbench.filePicker.unlockSystemRoot'] ?? '')
      .trim()
      .toLowerCase() === 'monostudio';

  const { openMenu } = useMenuStore(); 
  
  //  BOOKMARKS & RECENT STATE
  const { bookmarks, recentWorkspaces } = useRecentStore();

  //  GLOBALLY PERSISTED FILEPICKER TABS
  const fpTabs = useFilePickerTabStore((s) => s.tabs);
  const activeTabId = useFilePickerTabStore((s) => s.activeTabId);
  const loadFpTabs = useFilePickerTabStore((s) => s.loadTabs);
  const openPathInNewTab = useFilePickerTabStore((s) => s.openPathInNewTab);
  const ensureTabForPath = useFilePickerTabStore((s) => s.ensureTabForPath);
  const setActiveFpTab = useFilePickerTabStore((s) => s.setActiveTab);
  const updateTabLocation = useFilePickerTabStore((s) => s.updateTabLocation);
  const closeFpTab = useFilePickerTabStore((s) => s.closeTab);
  const saveTabScroll = useFilePickerTabStore((s) => s.saveTabScroll);

  // State
  const [currentPath, setCurrentPath] = useState<string>('ROOT');
  const [rootView, setRootView] = useState<'storage' | 'recent'>('storage'); //  Home Page Tab State
  const [allItems, setAllItems] = useState<FileStat[]>([]);
  const [loadedPath, setLoadedPath] = useState<string>('ROOT');
  const [rootStorages, setRootStorages] = useState<FileStat[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  
  // Advanced Features
  const [fileNameInput, setFileNameInput] = useState('');
  const [activeFilterIndex, setActiveFilterIndex] = useState(0);
  const [inlineEdit, setInlineEdit] = useState<InlineEditState | null>(null);
  const [clipboard, setClipboard] = useState<ClipboardEntry[] | null>(null);

  /** Navigation stack — reliable back for content:// SAF paths */
  const [navStack, setNavStack] = useState<string[]>(['ROOT']);
  const [showHidden, setShowHidden] = useState<boolean>(Boolean(defaultShowHidden));
  const [sortMode, setSortMode] = useState<SortMode>('time');
  const [searchQuery, setSearchQuery] = useState('');
  const [markMode, setMarkMode] = useState(false);
  const [compressOpen, setCompressOpen] = useState(false);
  const [compressSources, setCompressSources] = useState<CompressSource[]>([]);
  const [dialogState, setDialogState] = useState<PickerDialogState>(null);
  const [isPeeking, setIsPeeking] = useState(false);

  // Scroll & back-navigation memory + metadata refresh state + tab swipe refs
  const listRef = useRef<FilePickerListHandle>(null);
  const scrollPositionsRef = useRef<Map<string, number>>(new Map());
  const dirCacheRef = useRef<Map<string, FileStat[]>>(new Map());
  const safUriByPathRef = useRef<Map<string, string>>(new Map());
  const scrollNonceRef = useRef(0);
  const navSeqRef = useRef(0);
  const readGenRef = useRef(0);
  const backHandlerRef = useRef<() => boolean>(() => false);
  const pagerViewportRef = useRef<HTMLDivElement>(null);
  const pagerTrackRef = useRef<HTMLDivElement>(null);
  const activePageRef = useRef<HTMLDivElement>(null);
  const pageSnapshotsRef = useRef<Map<string, CapturedPageSnapshot>>(new Map());
  const peekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swipeSnapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const justSwipedUntilRef = useRef(0);
  const swipeRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    lastX: number;
    lastT: number;
    v: number;
    dx: number;
    locked: boolean;
    cancelled: boolean;
  } | null>(null);
  const [lastReturnedPath, setLastReturnedPath] = useState<string | null>(null);
  const [pendingScrollTop, setPendingScrollTop] = useState<{ path: string; top: number; nonce: number } | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [navTransition, setNavTransition] = useState<FilePickerNavTransition>({ dir: 'none', seq: 0 });
  const [outgoingPage, setOutgoingPage] = useState<FilePickerOutgoingPage | null>(null);
  const [, setDirCacheTick] = useState(0);

  const scheduleScroll = useCallback((path: string, top: number) => {
    scrollNonceRef.current += 1;
    setPendingScrollTop({ path, top, nonce: scrollNonceRef.current });
  }, []);

  const handleScrollRestored = useCallback(() => {
    setPendingScrollTop(null);
  }, []);

  const handleNavTransitionEnd = useCallback(() => {
    setOutgoingPage(null);
  }, []);

  // Load globally persisted FilePicker tabs on mount
  useEffect(() => {
    void loadFpTabs();
  }, [loadFpTabs]);

  const snapshotSignature = `${sortMode}|${showHidden ? 1 : 0}|${showFileSize ? 1 : 0}|${showTimestamps ? 1 : 0}|${showFolderCounts ? 1 : 0}|${showFolderSize ? 1 : 0}|${searchQuery}|${activeFilterIndex}|${rootView}|${activeOptions?.mode ?? ''}`;

  // Capture exact live DOM clone (including exact scrollTop, sizes, timestamps, sort, fades)
  // so left/right sliding shows an indistinguishable snapshot just like Android ViewPager.
  const captureCurrentPageSnapshot = useCallback(
    (explicitKey?: string) => {
      const pageEl = activePageRef.current;
      if (!pageEl || loadedPath !== currentPath) return;
      const key = explicitKey ?? (currentPath === 'ROOT' || !activeTabId ? HOME_SNAPSHOT_KEY : activeTabId);
      const liveList = pageEl.querySelector('.ms-filepicker-list') as HTMLElement | null;
      const scrollTop = liveList?.scrollTop ?? listRef.current?.getScrollTop() ?? 0;

      const clone = pageEl.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('.ms-filepicker-page-ghost').forEach((el) => el.remove());
      clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
      const clonedList = clone.querySelector('.ms-filepicker-list') as HTMLElement | null;
      if (clonedList) {
        clonedList.removeAttribute('data-fp-anim-seq');
        for (const cls of Array.from(clonedList.classList)) {
          if (cls.startsWith('ms-fp-')) {
            clonedList.classList.remove(cls);
          }
        }
        clonedList.style.overflow = 'hidden';
      }

      pageSnapshotsRef.current.set(key, {
        node: clone,
        scrollTop,
        path: currentPath,
        signature: snapshotSignature,
      });
    },
    [activeTabId, currentPath, loadedPath, snapshotSignature],
  );

  // Keep latest values in refs so applyTabView keeps a stable identity and
  // rootStorages updates never re-trigger the Init & Reset effect.
  const rootStoragesRef = useRef(rootStorages);
  const rootViewRef = useRef(rootView);
  const recentWorkspacesRef = useRef(recentWorkspaces);
  const optionsModeRef = useRef(options?.mode);
  useEffect(() => {
    rootStoragesRef.current = rootStorages;
    rootViewRef.current = rootView;
    recentWorkspacesRef.current = recentWorkspaces;
    optionsModeRef.current = options?.mode;
  }, [rootStorages, rootView, recentWorkspaces, options?.mode]);

  // Helper to reset view cleanly to a specific tab or Home (`null`), hydrating cached items synchronously
  // so frame 0 after a slide matches the snapshot pixel-for-pixel with zero flash.
  const applyTabView = useCallback(
    (tab: FilePickerTab | null, scrollOverride?: number) => {
      setOutgoingPage(null);
      setNavTransition({ dir: 'none', seq: 0 });
      setLastReturnedPath(null);
      setInlineEdit(null);
      setSearchQuery('');
      setSelectedPaths(new Set());
      if (optionsModeRef.current !== 'multiFile' && optionsModeRef.current !== 'multiFolder') {
        setMarkMode(false);
      }

      if (!tab) {
        const homeItems =
          rootViewRef.current === 'storage'
            ? rootStoragesRef.current
            : recentWorkspacesRef.current.map((w) => ({ name: w.name, path: w.path, isDirectory: true } as FileStat));
        setAllItems(homeItems);
        setLoadedPath('ROOT');
        setCurrentPath('ROOT');
        setNavStack(['ROOT']);
        scheduleScroll('ROOT', scrollOverride ?? 0);
        return;
      }

      const cached = dirCacheRef.current.get(tab.path);
      if (cached) {
        setAllItems(cached);
        setLoadedPath(tab.path);
      }
      const savedScroll =
        scrollOverride !== undefined
          ? scrollOverride
          : tab.scrollByPath?.[tab.path] ?? scrollPositionsRef.current.get(tab.path) ?? 0;
      setCurrentPath(tab.path);
      setNavStack(tab.navStack.length > 0 ? tab.navStack : ['ROOT', tab.path]);
      scheduleScroll(tab.path, savedScroll);
    },
    [scheduleScroll],
  );

  // ── 1. Init & Reset ──
  useEffect(() => {
    if (isOpen && options) {
      scrollPositionsRef.current.clear();
      pageSnapshotsRef.current.clear();
      setIsPeeking(false);
      setShowHidden(Boolean(defaultShowHidden));
      setFileNameInput(options.defaultName || '');
      setSelectedPaths(new Set());
      const initialIdx =
        typeof options.defaultFilterIndex === 'number' &&
        options.defaultFilterIndex >= 0 &&
        options.defaultFilterIndex < (options.filters?.length ?? 0)
          ? options.defaultFilterIndex
          : 0;
      setActiveFilterIndex(initialIdx);
      setInlineEdit(null);
      setDialogState(null);
      setRootView('storage');
      setSearchQuery('');
      setMarkMode(options.mode === 'multiFile' || options.mode === 'multiFolder');

      const tabState = useFilePickerTabStore.getState();
      if (options.defaultPath && options.defaultPath !== 'ROOT') {
        const targetTab = tabState.ensureTabForPath(options.defaultPath);
        applyTabView(targetTab, 0);
      } else if (!rememberLastDirectory) {
        tabState.setActiveTab(null);
        applyTabView(null, 0);
      } else if (tabState.activeTabId) {
        const active = tabState.tabs.find((tb) => tb.id === tabState.activeTabId) ?? null;
        if (active) {
          applyTabView(active);
        } else {
          tabState.setActiveTab(null);
          applyTabView(null, 0);
        }
      } else {
        // Check legacy lastDir only when no global tabs have been created yet
        const legacySaved = tabState.tabs.length === 0 ? readSavedLastDir() : null;
        if (legacySaved?.path) {
          const migrated = tabState.openPathInNewTab(legacySaved.path, legacySaved.stack);
          applyTabView(migrated, 0);
        } else {
          applyTabView(null, 0);
        }
      }
    } else if (!isOpen) {
      setDialogState(null);
      setOutgoingPage(null);
      setNavTransition({ dir: 'none', seq: 0 });
      setIsPeeking(false);
      if (peekTimerRef.current) {
        clearTimeout(peekTimerRef.current);
        peekTimerRef.current = null;
      }
      if (swipeSnapTimerRef.current) {
        clearTimeout(swipeSnapTimerRef.current);
        swipeSnapTimerRef.current = null;
      }
      const t = setTimeout(() => {
        scrollPositionsRef.current.clear();
        folderMetaCache.clear();
      }, 260);
      return () => clearTimeout(t);
    }
  }, [isOpen, options, rememberLastDirectory, defaultShowHidden, applyTabView]);

  // Keep legacy lastDir synced for compatibility when inside a tab
  useEffect(() => {
    if (!isOpen || !rememberLastDirectory) return;
    if (currentPath !== 'ROOT') {
      saveLastDir(currentPath, navStack);
    }
  }, [isOpen, rememberLastDirectory, currentPath, navStack]);


  const BUILTIN_ROOT_NAMES = new Set(['Internal Storage', 'MS Projects', 'MS System (Data)']);

  const isBuiltinRoot = (path: string, name?: string) => {
    if (name && BUILTIN_ROOT_NAMES.has(name)) return true;
    if (path === '/storage/emulated/0') return true;
    const norm = path.replace(/\/$/, '');
    if (/\/com\.editor\.mscode\/files$/.test(norm)) return true;
    if (/\/com\.editor\.mscode\/files\/projects$/.test(norm)) return true;
    return false;
  };

  const isLockedSystemRoot = (item: FileStat): boolean => {
    if (isSystemRootUnlocked) return false;
    if (item.name === 'MS System (Data)') return true;
    const norm = item.path.replace(/\/+$/, '');
    return /\/com\.editor\.mscode\/files$/.test(norm);
  };

  const lockedSystemPaths = useMemo(() => {
    if (isSystemRootUnlocked) return undefined;
    return rootStorages
      .filter((r) => isLockedSystemRoot(r))
      .map((r) => r.path);
  }, [isSystemRootUnlocked, rootStorages]);

  const handleLockedItemClick = () => {
    setDialogState({
      kind: 'notice',
      title: t('MS System (Data) Locked'),
      message: t(
        'This storage option is for developers. To unlock the system root folder, open Settings > Workbench > File Picker > "Unlock System Root Folder" and type "monostudio".',
      ),
    });
  };

  /** Map content:// tree URIs to real paths when document id encodes one (e.g. Termux). */
  const resolveContentUri = (pathOrUri: string): string => {
    if (!pathOrUri.startsWith('content://')) return pathOrUri;
    try {
      const m = pathOrUri.match(/\/tree\/([^?#]+)/);
      if (!m) return pathOrUri;
      let docId = decodeURIComponent(m[1]);
      let rawPath: string | null = null;
      if (docId.startsWith('primary:')) {
        const rel = docId.slice('primary:'.length);
        return rel ? `/storage/emulated/0/${rel}` : '/storage/emulated/0';
      }
      if (docId.startsWith('raw:')) {
        rawPath = docId.slice(4);
      } else if (docId.startsWith('/')) {
        // Termux's own SAF provider hands back bare-path doc IDs like
        // '/data/data/com.termux/files/home' — no 'raw:' prefix at all.
        rawPath = docId;
      }
      if (rawPath) {
        // Foreign app-private storage (e.g. Termux's /data/data/com.termux/...)
        // is only reachable through SAF/DocumentsContract, never through the
        // regular Filesystem API — even with All Files Access granted. If we
        // strip this down to a plain path, readDir() stops routing through
        // listSafChildren() and Filesystem.readdir() fails as if the folder
        // doesn't exist. Keep the content:// URI in that case.
        const isForeignAppData =
          (rawPath.startsWith('/data/data/') || rawPath.startsWith('/data/user/')) &&
          !rawPath.includes('/com.editor.monostudio/');
        return isForeignAppData ? pathOrUri : rawPath;
      }
    } catch { /* ignore */ }
    return pathOrUri;
  };

  // ── 2. Load Roots (internal + SAF document trees) ──
  const loadRoots = async () => {
    const roots: FileStat[] = [
      { name: 'Internal Storage', path: '/storage/emulated/0', isDirectory: true },
    ];
    // Show Internal Storage immediately on fresh install while app-data & SAF trees resolve.
    if (rootStoragesRef.current.length === 0) {
      setRootStorages([...roots]);
    }
    try {
      const uriRes = await Filesystem.getUri({ directory: Directory.Data, path: '' });
      const dataPath = uriRes.uri.replace('file://', '');
      const projectsPath = dataPath + '/projects';
      try {
        await Filesystem.stat({ path: projectsPath });
      } catch {
        await Filesystem.mkdir({ path: projectsPath, recursive: true });
      }
      roots.push({ name: 'MS Projects', path: projectsPath, isDirectory: true });
      roots.push({ name: 'MS System (Data)', path: dataPath, isDirectory: true });
    } catch {
      roots.push({
        name: 'MS Projects',
        path: '/data/data/com.editor.monostudio/files/projects',
        isDirectory: true,
      });
    }
    setRootStorages([...roots]);

    // User-added SAF trees (persistable directory trees only — never single-file Open With URIs).
    const nextSafUriMap = new Map<string, string>();
    const isValidSafTreeUri = (uri?: string) =>
      typeof uri === 'string' && (!uri.startsWith('content://') || uri.includes('/tree/'));

    try {
      const trees =
        typeof (fs as any).listSafTrees === 'function'
          ? await (fs as any).listSafTrees()
          : [];
      for (const t of trees || []) {
        if (!t?.uri || !isValidSafTreeUri(t.uri)) continue;
        const useSaf = !!(t as any).useSaf || !t.path;
        let path = useSaf
          ? (t.uri || '')
          : (t.path || (t.uri ? resolveContentUri(t.uri) : ''));
        if (!path || !isValidSafTreeUri(path)) continue;
        // Drop foreign absolute paths that cannot be read by Capacitor
        if (!path.startsWith('content://') && path.includes('/data/data/') && !path.includes('com.editor.monostudio')) {
          path = t.uri || path;
        }
        if (!path || !isValidSafTreeUri(path)) continue;
        nextSafUriMap.set(path, t.uri);
        if (roots.some((r) => r.path === path)) continue;
        roots.push({
          name: t.name || 'External Storage',
          path,
          isDirectory: true,
        });
      }
    } catch (e) {
      console.warn('[FilePicker] SAF list failed', e);
    }

    // Local bookmarks from previous Add Storage (path-only); prune any stray single-file content:// URIs
    try {
      const raw = localStorage.getItem('mscode.extraStorages');
      if (raw) {
        const extra = JSON.parse(raw) as Array<{ name: string; path: string; uri?: string }>;
        const validExtra = extra.filter(
          (e) => Boolean(e?.path) && isValidSafTreeUri(e.path) && (!e.uri || isValidSafTreeUri(e.uri)),
        );
        if (validExtra.length !== extra.length) {
          localStorage.setItem('mscode.extraStorages', JSON.stringify(validExtra));
        }
        for (const e of validExtra) {
          if (e.uri && isValidSafTreeUri(e.uri)) {
            nextSafUriMap.set(e.path, e.uri);
          }
          if (roots.some((r) => r.path === e.path)) continue;
          roots.push({ name: e.name || 'Storage', path: e.path, isDirectory: true });
        }
      }
    } catch {}

    safUriByPathRef.current = nextSafUriMap;
    setRootStorages(roots);
  };

  useEffect(() => {
    if (isOpen) loadRoots();
  }, [isOpen]);

  /** Open Android Document Tree picker and register the volume as a root. */
  const handleAddStorage = async () => {
    try {
      const res = await (fs as any).openFolder?.();
      if (!res?.success) {
        if (res?.error) {
          setDialogState({
            kind: 'notice',
            title: t('Storage'),
            message: res.error,
          });
        }
        return;
      }
      // Foreign app data (Termux etc.) must keep content:// — plain path is sandboxed
      const useSaf = !!(res as any).useSaf || !res.path;
      const path = useSaf
        ? (res.uri as string)
        : (res.path || (res.uri ? resolveContentUri(res.uri) : ''));
      if (!path) {
        console.warn('[FilePicker] SAF returned nothing usable', res);
        setDialogState({
          kind: 'notice',
          title: t('Storage'),
          message: t('Could not resolve the selected storage location.'),
        });
        return;
      }
      try {
        const raw = localStorage.getItem('mscode.extraStorages');
        const list: Array<{ name: string; path: string; uri?: string }> = raw ? JSON.parse(raw) : [];
        if (!list.some((x) => x.path === path || (res.uri && x.uri === res.uri))) {
          list.push({ name: res.name || 'Storage', path, uri: res.uri });
          localStorage.setItem('mscode.extraStorages', JSON.stringify(list));
        }
      } catch {}
      await loadRoots();
      navigateTo(path, 'reset');
    } catch (e) {
      console.error('[FilePicker] Add Storage failed', e);
      setDialogState({
        kind: 'notice',
        title: t('Storage'),
        message: e instanceof Error ? e.message : t('Failed to add document storage.'),
      });
    }
  };

  // ── 3. Read Files & Manage Root View ──
  const refreshFiles = useCallback(
    (invalidateCache = true) => {
      if (currentPath !== 'ROOT') {
        if (invalidateCache) {
          folderMetaCache.invalidatePrefix(currentPath);
          setRefreshVersion((v) => v + 1);
        }
        const gen = ++readGenRef.current;
        // content:// handled by AndroidFileSystem.listSafChildren
        fs.readDir(currentPath)
          .then((res) => {
            if (readGenRef.current !== gen) return;
            const list = res || [];
            dirCacheRef.current.set(currentPath, list);
            setAllItems(list);
            setLoadedPath(currentPath);
          })
          .catch((err) => {
            if (readGenRef.current !== gen) return;
            console.warn('[FilePicker] readDir', currentPath, err);
            setAllItems([]);
            setLoadedPath(currentPath);
          });
      }
    },
    [currentPath],
  );

  // Prefetch neighbor tab contents so swipe/peek previews display real items smoothly
  useEffect(() => {
    if (!isOpen || fpTabs.length === 0) return;
    const pagerIndex = getTabPagerIndex({ tabs: fpTabs, activeTabId });
    const neighborPaths: string[] = [];
    const leftId = getTabIdForPagerIndex(fpTabs, pagerIndex - 1);
    const rightId = getTabIdForPagerIndex(fpTabs, pagerIndex + 1);
    for (const id of [leftId, rightId]) {
      const tb = id ? fpTabs.find((x) => x.id === id) : null;
      if (tb && tb.path !== 'ROOT' && !dirCacheRef.current.has(tb.path)) {
        neighborPaths.push(tb.path);
      }
    }
    if (neighborPaths.length === 0) return;
    let cancelled = false;
    for (const p of neighborPaths) {
      fs.readDir(p)
        .then((res) => {
          if (cancelled) return;
          dirCacheRef.current.set(p, res || []);
          setDirCacheTick((v) => v + 1);
        })
        .catch(() => {
          /* ignore prefetch error */
        });
    }
    return () => {
      cancelled = true;
    };
  }, [isOpen, fpTabs, activeTabId]);

  useEffect(() => {
    if (!isOpen) return;
    if (currentPath === 'ROOT') {
      readGenRef.current += 1;
      if (rootView === 'storage') {
        setAllItems(rootStorages);
      } else {
        const recentItems = recentWorkspaces.map(w => ({ name: w.name, path: w.path, isDirectory: true } as FileStat));
        setAllItems(recentItems);
      }
      setLoadedPath('ROOT');
      setSelectedPaths(new Set());
    } else {
      refreshFiles(false);
    }
  }, [currentPath, isOpen, rootStorages, rootView, recentWorkspaces, refreshFiles]);

  // ── 4. Filtering Logic (memoized to avoid re-sorting on scroll or metadata updates) ──
  const visibleItems = useMemo(() => {
    if (!activeOptions) return [];
    const activeFilter = activeOptions.filters?.[activeFilterIndex];
    return filterAndSortFilePickerItems(
      allItems,
      showHidden,
      searchQuery,
      activeFilter?.extensions,
      sortMode,
    );
  }, [allItems, activeOptions, showHidden, searchQuery, activeFilterIndex, sortMode]);

  // ── 5. Navigation Handlers (with per-directory scroll memory, return highlight & Android page stack) ──
  const beginPageTransition = (dir: 'forward' | 'back') => {
    // Never snapshot stale items from a previous directory if the current directory
    // hasn't finished loading yet — otherwise the outgoing ghost shows the wrong page.
    if (loadedPath !== currentPath) {
      setOutgoingPage(null);
      setNavTransition({ dir: 'none', seq: 0 });
      return;
    }
    const seq = ++navSeqRef.current;
    const prevScroll = listRef.current?.getScrollTop() ?? 0;
    const pageMode = activeOptions?.mode ?? 'file';
    setOutgoingPage({
      items: visibleItems,
      scrollTop: prevScroll,
      isRoot: currentPath === 'ROOT',
      isStorageRootView: currentPath === 'ROOT' && rootView === 'storage',
      mode: pageMode,
      selectedPaths: new Set(selectedPaths),
      lastReturnedPath,
      showCheckBase:
        (markMode || pageMode === 'multiFile' || pageMode === 'multiFolder') &&
        currentPath !== 'ROOT',
      dir,
      seq,
    });
    setNavTransition({ dir, seq });
  };

  const navigateTo = (path: string, mode: 'push' | 'replace' | 'reset' = 'push') => {
    // Remember current folder's scroll position and snapshot before leaving it
    if (path !== currentPath) {
      captureCurrentPageSnapshot();
      const currentScroll = listRef.current?.getScrollTop() ?? 0;
      scrollPositionsRef.current.set(currentPath, currentScroll);
      if (activeTabId && currentPath !== 'ROOT') {
        saveTabScroll(activeTabId, currentPath, currentScroll);
      }
      beginPageTransition(path === 'ROOT' ? 'back' : 'forward');
    }
    setLastReturnedPath(null);

    if (path === 'ROOT') {
      setActiveFpTab(null);
      setNavStack(['ROOT']);
      setCurrentPath('ROOT');
      setSearchQuery('');
      setMarkMode(false);
      setSelectedPaths(new Set());
      scheduleScroll('ROOT', 0);
      return;
    }

    setSearchQuery('');

    // Entering any storage/recent/bookmark from Home (`+`) creates a new Tab
    if (!activeTabId) {
      const newStack = ['ROOT', path];
      const newTab = openPathInNewTab(path, newStack);
      setNavStack(newTab.navStack);
      setCurrentPath(path);
      scheduleScroll(path, 0);
      return;
    }

    let nextStack: string[];
    if (mode === 'reset') {
      nextStack = ['ROOT', path];
    } else if (mode === 'replace') {
      nextStack = navStack.length ? [...navStack.slice(0, -1), path] : ['ROOT', path];
    } else {
      nextStack = navStack[navStack.length - 1] === path ? navStack : [...navStack, path];
    }

    setNavStack(nextStack);
    updateTabLocation(activeTabId, path, nextStack);
    // Do NOT mutate scrollTop here — FilePickerList resets to 0 once the target folder finishes loading
    // so the departing scrolled folder never blinks/jumps to top before sliding out.
    setCurrentPath(path);
    scheduleScroll(path, 0);
  };

  const navigateBackToParent = (parentPath: string, nextStack: string[]) => {
    const exitedPath = currentPath;
    if (parentPath !== currentPath) {
      captureCurrentPageSnapshot();
    }
    if (activeTabId && currentPath !== 'ROOT') {
      saveTabScroll(activeTabId, currentPath, listRef.current?.getScrollTop() ?? 0);
    }
    if (parentPath === 'ROOT') {
      // Keep the current tab open in the background when going up to Storage/Recent root
      if (parentPath !== currentPath) {
        beginPageTransition('back');
      }
      setActiveFpTab(null);
      setLastReturnedPath(null);
      setNavStack(['ROOT']);
      setCurrentPath('ROOT');
      setSearchQuery('');
      setSelectedPaths(new Set());
      if (options?.mode !== 'multiFile' && options?.mode !== 'multiFolder') {
        setMarkMode(false);
      }
      scheduleScroll('ROOT', 0);
      return;
    }

    if (parentPath !== currentPath) {
      beginPageTransition('back');
    }
    const savedScroll = scrollPositionsRef.current.get(parentPath) ?? 0;
    setLastReturnedPath(exitedPath);
    setNavStack(nextStack);
    if (activeTabId) {
      updateTabLocation(activeTabId, parentPath, nextStack);
    }
    setCurrentPath(parentPath);
    setSearchQuery('');
    setSelectedPaths(new Set());
    scheduleScroll(parentPath, savedScroll);
  };

  // Switch between Home (index 0) and open tabs (1..N)
  const switchToTabId = useCallback(
    (nextTabId: string | null) => {
      captureCurrentPageSnapshot();
      if (activeTabId && currentPath !== 'ROOT') {
        const sc = listRef.current?.getScrollTop() ?? 0;
        scrollPositionsRef.current.set(currentPath, sc);
        saveTabScroll(activeTabId, currentPath, sc);
      }
      const tabState = useFilePickerTabStore.getState();
      if (nextTabId === null) {
        tabState.setActiveTab(null);
        applyTabView(null, 0);
        return;
      }
      const targetTab = tabState.tabs.find((tb) => tb.id === nextTabId) ?? null;
      tabState.setActiveTab(targetTab ? targetTab.id : null);
      applyTabView(targetTab);
    },
    [activeTabId, currentPath, captureCurrentPageSnapshot, saveTabScroll, applyTabView],
  );

  const handleCloseTab = useCallback(
    (tabId: string) => {
      const closingActive = tabId === activeTabId;
      pageSnapshotsRef.current.delete(tabId);
      closeFpTab(tabId);
      if (closingActive) {
        const after = useFilePickerTabStore.getState();
        const nextTab = after.activeTabId
          ? after.tabs.find((tb) => tb.id === after.activeTabId) ?? null
          : null;
        applyTabView(nextTab);
      }
    },
    [activeTabId, closeFpTab, applyTabView],
  );

  // Teasing double-peek bounce animation on the right-edge `>` circle button (never switches tabs!)
  const triggerPeekHint = useCallback(() => {
    if (fpTabs.length === 0) return;
    captureCurrentPageSnapshot(HOME_SNAPSHOT_KEY);
    if (peekTimerRef.current) {
      clearTimeout(peekTimerRef.current);
      peekTimerRef.current = null;
    }
    setIsPeeking(false);
    requestAnimationFrame(() => {
      setIsPeeking(true);
      peekTimerRef.current = setTimeout(() => {
        peekTimerRef.current = null;
        setIsPeeking(false);
      }, 960);
    });
  }, [fpTabs.length, captureCurrentPageSnapshot]);

  const handleGoUp = () => {
    if (currentPath === 'ROOT') return;

    // Prefer explicit navigation stack (works for content:// SAF)
    if (navStack.length > 1) {
      const next = navStack.slice(0, -1);
      navigateBackToParent(next[next.length - 1], next);
      return;
    }

    if (rootStorages.some((r) => r.path === currentPath)) {
      navigateBackToParent('ROOT', ['ROOT']);
      return;
    }
    if (recentWorkspaces.some((r) => r.path === currentPath)) {
      navigateBackToParent('ROOT', ['ROOT']);
      return;
    }

    if (!currentPath.startsWith('content://')) {
      const parts = currentPath.split('/').filter(Boolean);
      parts.pop();
      const parent = parts.length ? '/' + parts.join('/') : 'ROOT';
      navigateBackToParent(parent, parent === 'ROOT' ? ['ROOT'] : ['ROOT', parent]);
      return;
    }

    // content:// without stack: parent via document id
    try {
      const doc = currentPath.match(/^(content:\/\/[^/]+\/tree\/[^/]+)\/document\/(.+)$/);
      if (doc) {
        const treeBase = doc[1];
        const decoded = decodeURIComponent(doc[2]);
        const segs = decoded.split('/').filter(Boolean);
        if (segs.length <= 1) {
          navigateBackToParent(treeBase, ['ROOT', treeBase]);
          return;
        }
        segs.pop();
        const parentDecoded = '/' + segs.join('/');
        const treeIdMatch = treeBase.match(/\/tree\/([^/?#]+)/);
        const treeRoot = treeIdMatch ? decodeURIComponent(treeIdMatch[1]) : '';
        if (parentDecoded === treeRoot || parentDecoded.replace(/\/$/, '') === treeRoot.replace(/\/$/, '')) {
          navigateBackToParent(treeBase, ['ROOT', treeBase]);
        } else {
          const nextUri = treeBase + '/document/' + encodeURIComponent(parentDecoded);
          navigateBackToParent(nextUri, ['ROOT', nextUri]);
        }
        return;
      }
      navigateBackToParent('ROOT', ['ROOT']);
    } catch {
      navigateBackToParent('ROOT', ['ROOT']);
    }
  };

  const handleItemClick = (item: FileStat) => {
    if (!isOpen || !options) return;
    if (Date.now() < justSwipedUntilRef.current) return;
    if (currentPath === 'ROOT' && isLockedSystemRoot(item)) {
      handleLockedItemClick();
      return;
    }
    if (options.mode === 'multiFile') {
      // Folders: navigate in (keep existing marks). Files: toggle mark.
      if (item.isDirectory) {
        navigateTo(item.path.startsWith('content://') ? item.path : resolveContentUri(item.path));
        // keep selectedPaths so marks persist across folders
        return;
      }
      setMarkMode(true);
      const newSet = new Set(selectedPaths);
      if (newSet.has(item.path)) newSet.delete(item.path);
      else newSet.add(item.path);
      setSelectedPaths(newSet);
      return;
    }

    if (options.mode === 'multiFolder') {
      if (item.isDirectory) {
        navigateTo(item.path.startsWith('content://') ? item.path : resolveContentUri(item.path));
      }
      return;
    }

    setSelectedPaths(new Set([item.path]));
    if (options.mode === 'saveAs' && !item.isDirectory) {
      handleFileNameInputChange(item.name);
    }

    if (openMode === 'singleClick') {
      if (item.isDirectory) {
        navigateTo(item.path.startsWith('content://') ? item.path : resolveContentUri(item.path));
        setSelectedPaths(new Set());
      } else if (options.mode === 'file') {
        closePicker(item.path); 
      }
    }
  };

  const handleItemDoubleClick = (item: FileStat) => {
    if (!isOpen || !options) return;
    if (currentPath === 'ROOT' && isLockedSystemRoot(item)) return;
    if (openMode === 'doubleClick') {
      if (item.isDirectory) {
        navigateTo(item.path.startsWith('content://') ? item.path : resolveContentUri(item.path));
        setSelectedPaths(new Set());
      } else if (options.mode === 'file') {
        closePicker(item.path);
      }
    }
  };

  // ── 6. Inline Edit Handlers ──
  const handleInlineSubmit = async (newName: string) => {
    const trimmed = newName.trim();
    if (!inlineEdit || !trimmed) return setInlineEdit(null);
    if (!inlineEdit.isNew && trimmed === inlineEdit.initialName) {
      setInlineEdit(null);
      return;
    }
    const currentEdit = inlineEdit;
    setInlineEdit(null);
    try {
      if (currentEdit.isNew) {
        const target = `${currentEdit.targetPath}/${trimmed}`;
        if (currentEdit.isFolder) await fs.mkdir(target);
        else await fs.writeFile(target, '');
      } else {
        const parentPath = currentEdit.targetPath.substring(0, currentEdit.targetPath.lastIndexOf('/'));
        const newPath = `${parentPath}/${trimmed}`;
        await fs.rename(currentEdit.targetPath, newPath);
      }
    } catch (e) {
      console.error("FS Error", e);
    }
    refreshFiles();
  };

  // ── 6b. Android Open With (system chooser) ──
  const openWithExternal = async (item: FileStat) => {
    try {
      const { registerPlugin } = await import('@capacitor/core');
      const SafStorage = registerPlugin<{
        openWith: (opts: { path?: string; uri?: string }) => Promise<void>;
      }>('SafStorage');
      if (item.path.startsWith('content://')) {
        await SafStorage.openWith({ uri: item.path });
      } else {
        await SafStorage.openWith({ path: item.path });
      }
    } catch (e) {
      console.warn('[FilePicker] openWith failed', e);
      setDialogState({
        kind: 'notice',
        title: t('Open With'),
        message: t('Open With is not available on this device.'),
      });
    }
  };

  // ── 7. Context Menu ──
  const handleContextMenu = (
    e: React.MouseEvent | { clientX: number; clientY: number; preventDefault: () => void },
    item?: FileStat,
  ) => {
    e.preventDefault();

    if (currentPath === 'ROOT') {
      if (!item || isBuiltinRoot(item.path, item.name)) return;
      openMenu('filepicker/storage-root', e.clientX, e.clientY, [
        {
          id: 'rename-storage',
          label: 'Rename',
          icon: 'edit',
          onClick: () => {
            setDialogState({ kind: 'rename-storage', item, value: item.name });
          },
        },
        {
          id: 'remove-storage',
          label: 'Remove',
          icon: 'trash',
          onClick: () => {
            let storedUri: string | undefined;
            try {
              const raw = localStorage.getItem('mscode.extraStorages');
              const list: Array<{ name: string; path: string; uri?: string }> = raw ? JSON.parse(raw) : [];
              const matched = list.find((x) => x.path === item.path || x.uri === item.path);
              storedUri = matched?.uri;
              localStorage.setItem(
                'mscode.extraStorages',
                JSON.stringify(list.filter((x) => x.path !== item.path && x.uri !== item.path)),
              );
            } catch {}
            const uriToRelease =
              safUriByPathRef.current.get(item.path) ||
              storedUri ||
              (item.path.startsWith('content://') ? item.path : undefined);
            if (uriToRelease && typeof fs.releaseSafTree === 'function') {
              void fs.releaseSafTree(uriToRelease);
            }
            safUriByPathRef.current.delete(item.path);
            setRootStorages((prev) => prev.filter((r) => r.path !== item.path));
          },
        },
      ]);
      return;
    }

    if (!item) {
      const pasteLabel =
        clipboard && clipboard.length > 1
          ? t('Paste ({0} items)', clipboard.length)
          : t('Paste');
      openMenu('filepicker/bg', e.clientX, e.clientY, [
        { id: 'nf', label: 'New File', icon: 'new-file', onClick: () => setInlineEdit({ isNew: true, isFolder: false, initialName: 'NewFile.txt', targetPath: currentPath }) },
        { id: 'nd', label: 'New Folder', icon: 'new-folder', onClick: () => setInlineEdit({ isNew: true, isFolder: true, initialName: 'NewFolder', targetPath: currentPath }) },
        { type: 'separator', id: 's1' },
        { id: 'p', label: pasteLabel, icon: 'folder', disabled: !clipboard || clipboard.length === 0, onClick: () => void doPaste(currentPath) }
      ]);
    } else {
      const isItemMarked = selectedPaths.has(item.path);
      const batchTargets = isItemMarked && selectedPaths.size > 1 ? getSelectedItemsForBatch() : null;
      const itemsMenu: any[] = [];
      if (!item.isDirectory && isMsxtFile(item.name)) {
        itemsMenu.push({
          id: 'install-msxt-extension',
          label: 'Install Extension',
          icon: 'extensions',
          onClick: () => {
            void installMsxtExtensionWithFeedback(item.path, item.name);
          },
        });
        itemsMenu.push({ type: 'separator', id: 's-msxt' });
      }
      if (item.isDirectory) {
        itemsMenu.push({ id: 'o', label: 'Open Folder', icon: 'folder', onClick: () => navigateTo(item.path.startsWith('content://') ? item.path : resolveContentUri(item.path)) });
        itemsMenu.push({ id: 'pi', label: 'Paste inside', icon: 'folder', disabled: !clipboard, onClick: () => doPaste(item.path) });
        itemsMenu.push({ type: 'separator', id: 's1' });

        const { addBookmark, removeBookmark } = useRecentStore.getState();
        const isBookmarked = bookmarks.some(b => b.path === item.path);

        if (isBookmarked) {
          itemsMenu.push({ id: 'remove-bm', label: 'Remove Bookmark', icon: 'close', onClick: () => removeBookmark(item.path) });
        } else {
          itemsMenu.push({ id: 'add-bm', label: 'Add to Bookmarks', icon: 'star', onClick: () => addBookmark(item.name, item.path) });
        }
      }
      const canCompress = markMode && selectedPaths.size > 0;
      const multiCount = batchTargets ? batchTargets.length : 0;

      itemsMenu.push(
        { id: 'mark-this', label: isItemMarked ? 'Unmark this' : 'Mark this', icon: 'check', onClick: () => {
          setSelectedPaths((prev) => {
            const next = new Set(prev);
            if (next.has(item.path)) {
              next.delete(item.path);
              if (next.size === 0 && options?.mode !== 'multiFile' && options?.mode !== 'multiFolder') {
                setMarkMode(false);
              }
            } else {
              setMarkMode(true);
              next.add(item.path);
            }
            return next;
          });
        }},
        { id: 'mark-all', label: 'Mark all', icon: 'checklist', onClick: () => {
          setMarkMode(true);
          setSelectedPaths(new Set(visibleItems.map((i) => i.path)));
        }},
        {
          id: 'compress',
          label: canCompress && selectedPaths.size > 1 ? `Compress (${selectedPaths.size} items)…` : 'Compress…',
          icon: 'file-zip',
          disabled: !canCompress,
          onClick: () => {
            if (!canCompress) return;
            const srcs: CompressSource[] = visibleItems
              .filter((i) => selectedPaths.has(i.path))
              .map((i) => ({ path: i.path, name: i.name, isDirectory: i.isDirectory }));
            setCompressSources(srcs);
            setCompressOpen(true);
          },
        },
        { type: 'separator', id: 's-mark' },
        {
          id: 'c',
          label: batchTargets ? `Copy (${multiCount} items)` : 'Copy',
          icon: 'copy',
          onClick: () =>
            setClipboard(
              batchTargets
                ? batchTargets.map((tItem) => ({ path: tItem.path, name: tItem.name, isCut: false }))
                : [{ path: item.path, name: item.name, isCut: false }],
            ),
        },
        {
          id: 'x',
          label: batchTargets ? `Cut (${multiCount} items)` : 'Cut',
          icon: 'arrow-right',
          onClick: () =>
            setClipboard(
              batchTargets
                ? batchTargets.map((tItem) => ({ path: tItem.path, name: tItem.name, isCut: true }))
                : [{ path: item.path, name: item.name, isCut: true }],
            ),
        },
        { type: 'separator', id: 's2' },
      );
      // Open With — single file only
      if (!item.isDirectory && !batchTargets) {
        itemsMenu.push({
          id: 'open-with',
          label: 'Open With…',
          icon: 'link-external',
          onClick: () => void openWithExternal(item),
        });
      }
      if (!batchTargets) {
        itemsMenu.push({
          id: 'r',
          label: 'Rename',
          icon: 'edit',
          onClick: () => setInlineEdit({ isNew: false, isFolder: item.isDirectory, initialName: item.name, targetPath: item.path }),
        });
      }
      itemsMenu.push({
        id: 'd',
        label: batchTargets ? `Delete (${multiCount} items)` : 'Delete',
        icon: 'trash',
        onClick: () => {
          if (batchTargets) {
            setDialogState({ kind: 'confirm-delete-multi', items: batchTargets });
          } else {
            setDialogState({ kind: 'confirm-delete', item });
          }
        },
      });
      openMenu('filepicker/item', e.clientX, e.clientY, itemsMenu);
    }
  };

  const getSelectedItemsForBatch = useCallback((): Array<{ path: string; name: string }> => {
    const byPath = new Map<string, FileStat>();
    for (const it of allItems) {
      byPath.set(it.path, it);
    }
    const result: Array<{ path: string; name: string }> = [];
    selectedPaths.forEach((p) => {
      const matched = byPath.get(p);
      result.push({
        path: p,
        name: matched?.name || getBasenameFromPath(p) || p,
      });
    });
    return result;
  }, [allItems, selectedPaths]);

  const handleBatchCopy = useCallback(
    (isCut: boolean) => {
      const targets = getSelectedItemsForBatch();
      if (targets.length === 0) return;
      setClipboard(targets.map((tItem) => ({ path: tItem.path, name: tItem.name, isCut })));
      if (options?.mode !== 'multiFile' && options?.mode !== 'multiFolder') {
        setMarkMode(false);
        setSelectedPaths(new Set());
      }
      setDialogState({
        kind: 'notice',
        title: isCut ? t('Cut') : t('Copy'),
        message:
          targets.length === 1
            ? t('"{0}" ready to paste.', targets[0]!.name)
            : t('{0} items ready to paste.', targets.length),
      });
    },
    [getSelectedItemsForBatch, options?.mode],
  );

  const handleBatchDeleteRequest = useCallback(() => {
    const targets = getSelectedItemsForBatch();
    if (targets.length === 0) return;
    if (targets.length === 1) {
      const found = allItems.find((i) => i.path === targets[0]!.path);
      if (found) {
        setDialogState({ kind: 'confirm-delete', item: found });
        return;
      }
    }
    setDialogState({ kind: 'confirm-delete-multi', items: targets });
  }, [getSelectedItemsForBatch, allItems]);

  const doPaste = async (targetFolder: string) => {
    if (!clipboard || clipboard.length === 0) return;
    const entries = [...clipboard];
    const hasCut = entries.some((entry) => entry.isCut);
    const failed: string[] = [];

    for (const entry of entries) {
      const newPath = `${targetFolder}/${entry.name}`;
      try {
        if (entry.isCut) {
          await fs.rename(entry.path, newPath);
        } else {
          await (fs as any).copy(entry.path, newPath);
        }
      } catch {
        failed.push(entry.name);
      }
    }

    if (hasCut && failed.length === 0) {
      setClipboard(null);
    } else if (hasCut && failed.length > 0) {
      setClipboard(entries.filter((entry) => failed.includes(entry.name)));
    }
    refreshFiles(true);

    if (failed.length > 0) {
      setDialogState({
        kind: 'notice',
        title: t('Paste'),
        message:
          failed.length === entries.length
            ? t('Paste failed!')
            : t('Failed to paste: {0}', failed.join(', ')),
      });
    }
  };

  const handleRenameStorageConfirm = (item: FileStat, rawValue: string) => {
    const trimmed = rawValue.trim();
    setDialogState(null);
    if (!trimmed) return;
    try {
      const raw = localStorage.getItem('mscode.extraStorages');
      const list: Array<{ name: string; path: string }> = raw ? JSON.parse(raw) : [];
      const i = list.findIndex((x) => x.path === item.path);
      if (i >= 0) {
        list[i].name = trimmed;
        localStorage.setItem('mscode.extraStorages', JSON.stringify(list));
      }
    } catch {}
    setRootStorages((prev) =>
      prev.map((r) => (r.path === item.path ? { ...r, name: trimmed } : r)),
    );
  };

  const handleDeleteConfirm = async (item: FileStat) => {
    setDialogState(null);
    try {
      await fs.delete(item.path);
      setSelectedPaths((prev) => {
        if (!prev.has(item.path)) return prev;
        const next = new Set(prev);
        next.delete(item.path);
        if (next.size === 0 && options?.mode !== 'multiFile' && options?.mode !== 'multiFolder') {
          setMarkMode(false);
        }
        return next;
      });
    } catch (e) {
      console.error('[FilePicker] delete failed', item.path, e);
      setDialogState({
        kind: 'notice',
        title: t('Delete'),
        message: t('Failed to delete "{0}".', item.name),
      });
    }
    refreshFiles(true);
  };

  const handleDeleteMultiConfirm = async (items: Array<{ path: string; name: string }>) => {
    setDialogState(null);
    const failed: string[] = [];
    const deletedPaths = new Set<string>();
    for (const item of items) {
      try {
        await fs.delete(item.path);
        deletedPaths.add(item.path);
      } catch (e) {
        console.error('[FilePicker] batch delete failed', item.path, e);
        failed.push(item.name);
      }
    }

    setSelectedPaths((prev) => {
      const next = new Set(prev);
      deletedPaths.forEach((p) => next.delete(p));
      if (next.size === 0 && options?.mode !== 'multiFile' && options?.mode !== 'multiFolder') {
        setMarkMode(false);
      }
      return next;
    });
    refreshFiles(true);

    if (failed.length > 0) {
      setDialogState({
        kind: 'notice',
        title: t('Delete'),
        message: t('Failed to delete: {0}', failed.join(', ')),
      });
    }
  };

  // ── 8. Smart Save As Extension <-> Format Sync ──
  const handleFileNameInputChange = (nextName: string) => {
    setFileNameInput(nextName);
    if (options?.mode === 'saveAs' && options.filters?.length) {
      const matchedIdx = findMatchingFilterIndexForFileName(nextName, options.filters);
      if (matchedIdx >= 0 && matchedIdx !== activeFilterIndex) {
        setActiveFilterIndex(matchedIdx);
      }
    }
  };

  const handleFilterSelectChange = (nextIdx: number) => {
    setActiveFilterIndex(nextIdx);
    if (options?.mode === 'saveAs' && fileNameInput) {
      const filter = options.filters?.[nextIdx];
      if (filter && filter.extensions.length > 0) {
        const newExt = filter.extensions[0];
        const parts = fileNameInput.split('.');
        if (parts.length > 1) {
          parts.pop();
          setFileNameInput(`${parts.join('.')}.${newExt}`);
        } else {
          setFileNameInput(`${fileNameInput}.${newExt}`);
        }
      }
    }
  };

  // ── 9. Footer Confirmation Logic ──
  const handleConfirm = () => {
    if (!isOpen || !options) return;
    if (options.mode === 'saveAs') {
      let finalName = fileNameInput.trim();
      const activeFilter = options.filters?.[activeFilterIndex];
      if (activeFilter && activeFilter.extensions.length > 0) {
        const hasExt = activeFilter.extensions.some(ext => finalName.endsWith(`.${ext}`));
        if (!hasExt) finalName += `.${activeFilter.extensions[0]}`;
      }
      closePicker(`${currentPath}/${finalName}`);
    } 
    else if (options.mode === 'multiFile') {
      closePicker(Array.from(selectedPaths));
    } 
    else if (options.mode === 'multiFolder') {
      const picked = Array.from(selectedPaths);
      if (picked.length > 0) {
        closePicker(picked);
      } else if (currentPath && currentPath !== 'ROOT') {
        closePicker([currentPath]);
      } else {
        closePicker(null);
      }
    }
    else if (options.mode === 'folder') {
      const sel = Array.from(selectedPaths)[0];
      closePicker(sel ? sel : currentPath);
    } 
    else {
      closePicker(Array.from(selectedPaths)[0]);
    }
  };

  // ── 10. Hardware Back Button Handling ──
  // Keep latest handler in a ref so Back always reads fresh visibleItems, loadedPath, and navStack
  // (preventing stale closures from snapshotting the previous folder as the sliding-out ghost page).
  backHandlerRef.current = () => {
    if (dialogState) {
      setDialogState(null);
      return true;
    }
    if (inlineEdit) {
      setInlineEdit(null);
      return true;
    }
    if (markMode) {
      setMarkMode(false);
      setSelectedPaths(new Set());
      return true;
    }
    if (currentPath === 'ROOT') {
      closePicker(null);
      return true;
    }
    handleGoUp();
    return true;
  };

  useEffect(() => {
    if (isOpen) {
      useBackButtonStore.getState().push('ms-file-picker', () => backHandlerRef.current());
    }
    return () => {
      useBackButtonStore.getState().remove('ms-file-picker');
    };
  }, [isOpen]);


  // Never return null while closing — let <Modal> finish its Material 3 exit animation
  if (!activeOptions) return null;

  let isConfirmDisabled = false;
  if (activeOptions.mode === 'saveAs') isConfirmDisabled = !fileNameInput.trim();
  else if (activeOptions.mode === 'multiFile') isConfirmDisabled = selectedPaths.size === 0;
  else if (activeOptions.mode === 'multiFolder') isConfirmDisabled = selectedPaths.size === 0 && (!currentPath || currentPath === 'ROOT');
  else if (activeOptions.mode === 'file') isConfirmDisabled = selectedPaths.size === 0;
  else if ((activeOptions.mode === 'folder' || activeOptions.mode === 'multiFolder') && activeOptions.requiredFiles?.length) {
    const hasRequired = allItems.some(i => !i.isDirectory && activeOptions.requiredFiles!.includes(i.name));
    isConfirmDisabled = !hasRequired;
  }

  // Pager indices: 0 = Home (Storage / Recent), 1..N = open tabs
  const tabsSnapshot = { tabs: fpTabs, activeTabId };
  const showTabBar = shouldShowFilePickerTabBar(tabsSnapshot);
  const showPeekBtn = shouldShowTabPeekButton(tabsSnapshot);
  const pagerIndex = getTabPagerIndex(tabsSnapshot);
  const totalPages = fpTabs.length + 1;

  const leftNeighborId = pagerIndex > 0 ? getTabIdForPagerIndex(fpTabs, pagerIndex - 1) : undefined;
  const rightNeighborId =
    pagerIndex < totalPages - 1 ? getTabIdForPagerIndex(fpTabs, pagerIndex + 1) : undefined;

  const leftNeighborTab =
    leftNeighborId && leftNeighborId !== null ? fpTabs.find((tb) => tb.id === leftNeighborId) ?? null : null;
  const rightNeighborTab =
    rightNeighborId && rightNeighborId !== null ? fpTabs.find((tb) => tb.id === rightNeighborId) ?? null : null;

  const renderNeighborPane = (
    side: 'left' | 'right',
    isHomeNeighbor: boolean,
    tab: FilePickerTab | null,
  ) => {
    const snapshotKey = isHomeNeighbor ? HOME_SNAPSHOT_KEY : tab?.id ?? null;
    const expectedPath = isHomeNeighbor ? 'ROOT' : tab?.path ?? '';
    const captured = snapshotKey ? pageSnapshotsRef.current.get(snapshotKey) : undefined;

    if (captured && captured.path === expectedPath && captured.signature === snapshotSignature) {
      return (
        <div
          className={`ms-filepicker-pager-neighbor ms-filepicker-pager-neighbor--${side}`}
          aria-hidden="true"
        >
          <NeighborSnapshotView snapshot={captured} />
        </div>
      );
    }

    // Cold-restored tab (never visited yet in this session) or stale snapshot after sort/settings change:
    // render a real read-only FilePickerList with the exact same sort, filter, metadata, row height, and scroll.
    const activeExtensions = activeOptions?.filters?.[activeFilterIndex]?.extensions;
    const displayOptions = {
      showFileSize: Boolean(showFileSize),
      showTimestamps: Boolean(showTimestamps),
      showFolderCounts: Boolean(showFolderCounts),
      showFolderSize: Boolean(showFolderSize),
    };

    if (isHomeNeighbor) {
      const homeItems =
        rootView === 'storage'
          ? rootStorages
          : recentWorkspaces.map((w) => ({
              name: w.name,
              path: w.path,
              isDirectory: true,
            } as FileStat));
      return (
        <div
          className={`ms-filepicker-pager-neighbor ms-filepicker-pager-neighbor--${side}`}
          aria-hidden="true"
        >
          <div className="ms-filepicker-root-tabs">
            <div className={`ms-filepicker-root-tab${rootView === 'storage' ? ' is-active' : ''}`}>
              {t('Storage Locations')}
            </div>
            {showRecentTab && (
              <div className={`ms-filepicker-root-tab${rootView === 'recent' ? ' is-active' : ''}`}>
                {t('Recent Workspaces')}
              </div>
            )}
          </div>
          <FilePickerList
            items={homeItems}
            currentPath="ROOT"
            itemsLoadedPath="ROOT"
            isStorageRootView={rootView === 'storage'}
            displayOptions={displayOptions}
            mode={activeOptions.mode}
            selectedPaths={EMPTY_SELECTED_PATHS}
            disabledPaths={activeOptions.disabledPaths}
            disabledBadge={activeOptions.disabledBadge}
            lockedPaths={lockedSystemPaths}
            refreshVersion={refreshVersion}
            inlineEdit={null}
            onItemClick={NOOP}
            onItemDoubleClick={NOOP}
            onContextMenu={NOOP_CONTEXT}
            onInlineEditSubmit={NOOP}
            onInlineEditCancel={NOOP}
          />
        </div>
      );
    }

    if (!tab) return null;
    const cachedRaw = dirCacheRef.current.get(tab.path) ?? [];
    const sortedFallback = filterAndSortFilePickerItems(
      cachedRaw,
      showHidden,
      searchQuery,
      activeExtensions,
      sortMode,
    );
    return (
      <div
        className={`ms-filepicker-pager-neighbor ms-filepicker-pager-neighbor--${side}`}
        aria-hidden="true"
      >
        <FilePickerList
          items={sortedFallback}
          currentPath={tab.path}
          itemsLoadedPath={cachedRaw.length > 0 ? tab.path : undefined}
          isStorageRootView={false}
          displayOptions={displayOptions}
          mode={activeOptions.mode}
          selectedPaths={EMPTY_SELECTED_PATHS}
          disabledPaths={activeOptions.disabledPaths}
          disabledBadge={activeOptions.disabledBadge}
          refreshVersion={refreshVersion}
          inlineEdit={null}
          onItemClick={NOOP}
          onItemDoubleClick={NOOP}
          onContextMenu={NOOP_CONTEXT}
          onInlineEditSubmit={NOOP}
          onInlineEditCancel={NOOP}
        />
      </div>
    );
  };

  // GPU-accelerated Android ViewPager swipe handlers
  const handlePagerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (totalPages <= 1 || inlineEdit || dialogState) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        'button, input, textarea, .ms-filepicker-inline-edit, .ms-filepicker-peek-hint-btn, .ms-filepicker-root-tabs',
      )
    ) {
      return;
    }
    if (swipeSnapTimerRef.current) {
      clearTimeout(swipeSnapTimerRef.current);
      swipeSnapTimerRef.current = null;
    }
    swipeRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastT: e.timeStamp,
      v: 0,
      dx: 0,
      locked: false,
      cancelled: false,
    };
  };

  const handlePagerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = swipeRef.current;
    if (!s || s.id !== e.pointerId || s.cancelled) return;
    const rawDx = e.clientX - s.startX;
    const rawDy = e.clientY - s.startY;

    if (!s.locked) {
      if (Math.abs(rawDx) < SWIPE_AXIS_LOCK_PX && Math.abs(rawDy) < SWIPE_AXIS_LOCK_PX) {
        return;
      }
      if (Math.abs(rawDy) > Math.abs(rawDx) * 1.15) {
        s.cancelled = true;
        return;
      }
      if (Math.abs(rawDx) >= SWIPE_AXIS_LOCK_PX) {
        s.locked = true;
        captureCurrentPageSnapshot();
        setIsPeeking(false);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
      }
    }

    const dt = Math.max(1, e.timeStamp - s.lastT);
    s.v = (e.clientX - s.lastX) / dt;
    s.lastX = e.clientX;
    s.lastT = e.timeStamp;
    s.dx = rawDx;

    const resisted = applyPagerEdgeResistance(rawDx, pagerIndex, totalPages);
    const trackEl = pagerTrackRef.current;
    if (trackEl) {
      trackEl.style.transition = 'none';
      trackEl.style.transform = `translate3d(${resisted}px, 0, 0)`;
    }
  };

  const finishPagerSwipe = (e: React.PointerEvent<HTMLDivElement>, forceCancel = false) => {
    const s = swipeRef.current;
    swipeRef.current = null;
    if (!s || s.id !== e.pointerId || !s.locked) return;

    const trackEl = pagerTrackRef.current;
    const viewportW = pagerViewportRef.current?.clientWidth || window.innerWidth || 360;
    const targetIdx = forceCancel
      ? pagerIndex
      : resolveSwipeTargetIndex(pagerIndex, totalPages, s.dx, s.v, viewportW);

    justSwipedUntilRef.current = Date.now() + 180;

    if (!trackEl) {
      if (targetIdx !== pagerIndex) {
        switchToTabId(getTabIdForPagerIndex(fpTabs, targetIdx));
      }
      return;
    }

    trackEl.style.transition = 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)';
    if (targetIdx === pagerIndex) {
      trackEl.style.transform = 'translate3d(0, 0, 0)';
      swipeSnapTimerRef.current = setTimeout(() => {
        swipeSnapTimerRef.current = null;
        if (pagerTrackRef.current) {
          pagerTrackRef.current.style.transition = '';
          pagerTrackRef.current.style.transform = '';
        }
      }, 270);
      return;
    }

    const slideX = targetIdx > pagerIndex ? -viewportW : viewportW;
    trackEl.style.transform = `translate3d(${slideX}px, 0, 0)`;
    const targetTabId = getTabIdForPagerIndex(fpTabs, targetIdx);
    swipeSnapTimerRef.current = setTimeout(() => {
      swipeSnapTimerRef.current = null;
      if (pagerTrackRef.current) {
        pagerTrackRef.current.style.transition = 'none';
        pagerTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
      }
      switchToTabId(targetTabId);
      requestAnimationFrame(() => {
        if (pagerTrackRef.current) {
          pagerTrackRef.current.style.transition = '';
          pagerTrackRef.current.style.transform = '';
        }
      });
    }, 250);
  };

  return (
    <>
      <Modal 
      isOpen={isOpen && Boolean(options)}
      type="page" 
      title={activeOptions.title ? t(activeOptions.title) : (activeOptions.mode === 'saveAs' ? t('Save As...') : t('Select File'))} 
      iconName={activeOptions.icon || 'folder'}
      onClose={() => closePicker(null)}
    >
      <div className="ms-filepicker-layout" style={{ position: 'relative' }}>
        
        {/* TOP TOOLBAR (Pinned trailing order: Bookmark star menu [when bookmarks exist] → Open Document → Refresh) */}
        <FilePickerToolbar
          currentPath={currentPath}
          allowCreate={activeOptions.mode !== 'file'}
          onGoUp={handleGoUp}
          onCreateFile={() => setInlineEdit({ isNew: true, isFolder: false, initialName: 'NewFile.txt', targetPath: currentPath })}
          onCreateFolder={() => setInlineEdit({ isNew: true, isFolder: true, initialName: 'NewFolder', targetPath: currentPath })}
          onRefresh={() => (currentPath === 'ROOT' ? void loadRoots() : refreshFiles(true))}
          onAddStorage={handleAddStorage}
          pathSegments={3}
          showHidden={showHidden}
          onToggleHidden={() => setShowHidden((v) => !v)}
          sortMode={sortMode}
          onSortMode={setSortMode}
          searchQuery={searchQuery}
          onSearchQuery={setSearchQuery}
          selectedCount={selectedPaths.size}
          totalCount={visibleItems.length}
          onSelectAll={() => { setMarkMode(true); setSelectedPaths(new Set(visibleItems.map((i) => i.path))); }}
          onClearSelection={() => { setSelectedPaths(new Set()); setMarkMode(false); }}
          maxOverflow={3}
          markMode={markMode}
          onCancelMark={() => {
            setMarkMode(false);
            setSelectedPaths(new Set());
          }}
          bookmarks={bookmarks}
          showBookmarksButton={Boolean(showBookmarksBar)}
          onNavigateBookmark={(bmPath) => navigateTo(bmPath, 'reset')}
          onRemoveBookmark={(bmPath) => void useRecentStore.getState().removeBookmark(bmPath)}
        />

        {/* MULTI-SELECT BATCH ACTION BAR (Delete, Copy, Cut, Compress, Select All, Cancel) */}
        {markMode && selectedPaths.size > 0 && currentPath !== 'ROOT' && (
          <div className="ms-filepicker-selection-bar">
            <span className="ms-filepicker-selection-count">
              {t('{0} selected', selectedPaths.size)}
            </span>
            <div className="ms-filepicker-selection-actions">
              <button
                type="button"
                className="ms-filepicker-sel-btn"
                title={t('Copy')}
                onClick={() => handleBatchCopy(false)}
              >
                <Icon name="copy" size={15} />
              </button>
              <button
                type="button"
                className="ms-filepicker-sel-btn"
                title={t('Cut')}
                onClick={() => handleBatchCopy(true)}
              >
                <Icon name="arrow-right" size={15} />
              </button>
              <button
                type="button"
                className="ms-filepicker-sel-btn"
                title={t('Compress…')}
                onClick={() => {
                  const srcs: CompressSource[] = visibleItems
                    .filter((i) => selectedPaths.has(i.path))
                    .map((i) => ({ path: i.path, name: i.name, isDirectory: i.isDirectory }));
                  if (!srcs.length) return;
                  setCompressSources(srcs);
                  setCompressOpen(true);
                }}
              >
                <Icon name="file-zip" size={15} />
              </button>
              <button
                type="button"
                className="ms-filepicker-sel-btn ms-filepicker-sel-btn--danger"
                title={t('Delete')}
                onClick={handleBatchDeleteRequest}
              >
                <Icon name="trash" size={15} />
              </button>
              <button
                type="button"
                className="ms-filepicker-sel-btn"
                title={selectedPaths.size === visibleItems.length ? t('Clear selection') : t('Select all')}
                onClick={() => {
                  if (selectedPaths.size === visibleItems.length) {
                    setSelectedPaths(new Set());
                    if (options?.mode !== 'multiFile' && options?.mode !== 'multiFolder') {
                      setMarkMode(false);
                    }
                  } else {
                    setSelectedPaths(new Set(visibleItems.map((i) => i.path)));
                  }
                }}
              >
                <Icon name="checklist" size={15} />
              </button>
              <button
                type="button"
                className="ms-filepicker-sel-btn"
                title={t('Cancel')}
                onClick={() => {
                  setSelectedPaths(new Set());
                  setMarkMode(false);
                }}
              >
                <Icon name="close" size={15} />
              </button>
            </div>
          </div>
        )}

        {/* GLOBAL FILEPICKER TABS BAR (folder tabs show basename; Storage page shows Tab N and never duplicates) */}
        {showTabBar && (
          <div className="ms-filepicker-tabs-bar" role="tablist" aria-label={t('File Picker Tabs')}>
            {fpTabs.length === 0 ? (
              <div
                role="tab"
                aria-selected={true}
                className="ms-filepicker-tab is-active"
              >
                <span className="ms-filepicker-tab-label">{getStorageTabLabel(fpTabs)}</span>
              </div>
            ) : (
              <>
                {fpTabs.map((tab) => {
                  const isTabActive = tab.id === activeTabId;
                  const tabLabel = getTabDisplayLabel(tab);
                  return (
                    <div
                      key={tab.id}
                      role="tab"
                      aria-selected={isTabActive}
                      title={tab.path}
                      className={`ms-filepicker-tab${isTabActive ? ' is-active' : ''}`}
                      onClick={() => {
                        if (!isTabActive) switchToTabId(tab.id);
                      }}
                    >
                      <span className="ms-filepicker-tab-label">{tabLabel}</span>
                      <button
                        type="button"
                        className="ms-filepicker-tab-close"
                        aria-label={t('Close {0}', tabLabel)}
                        title={t('Close')}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCloseTab(tab.id);
                        }}
                      >
                        <Icon name="close" size={12} />
                      </button>
                    </div>
                  );
                })}
                {activeTabId === null && (
                  <div
                    role="tab"
                    aria-selected={true}
                    title={t('Storage Locations')}
                    className="ms-filepicker-tab is-active"
                  >
                    <span className="ms-filepicker-tab-label">{getStorageTabLabel(fpTabs)}</span>
                  </div>
                )}
              </>
            )}
            <button
              type="button"
              className="ms-filepicker-tab-add"
              title={t('New Tab')}
              aria-label={t('New Tab')}
              onClick={() => {
                const action = resolveNewTabAction({ tabs: fpTabs, activeTabId });
                if (action.kind === 'switch') {
                  switchToTabId(action.tabId);
                }
              }}
            >
              <Icon name="add" size={15} />
            </button>
          </div>
        )}

        {/* ANDROID-LIKE GPU HORIZONTAL TAB PAGER VIEWPORT */}
        <div
          ref={pagerViewportRef}
          className="ms-filepicker-pager-viewport"
          onPointerDown={handlePagerPointerDown}
          onPointerMove={handlePagerPointerMove}
          onPointerUp={(e) => finishPagerSwipe(e, false)}
          onPointerCancel={(e) => finishPagerSwipe(e, true)}
        >
          <div
            ref={pagerTrackRef}
            className={`ms-filepicker-pager-track${isPeeking ? ' is-peeking' : ''}`}
          >
            {/* Left neighbor preview (Home when on Tab 1, or previous tab) */}
            {pagerIndex > 0 && renderNeighborPane('left', leftNeighborId === null, leftNeighborTab)}

            {/* Active page (Home root tabs slide seamlessly with Home page) */}
            <div ref={activePageRef} className="ms-filepicker-pager-page">
              {currentPath === 'ROOT' && (
                <div className="ms-filepicker-root-tabs">
                  <div
                    onClick={() => setRootView('storage')}
                    className={`ms-filepicker-root-tab${rootView === 'storage' ? ' is-active' : ''}`}
                  >
                    {t('Storage Locations')}
                  </div>
                  {showRecentTab && (
                    <div
                      onClick={() => setRootView('recent')}
                      className={`ms-filepicker-root-tab${rootView === 'recent' ? ' is-active' : ''}`}
                    >
                      {t('Recent Workspaces')}
                    </div>
                  )}
                </div>
              )}
              <FilePickerList 
                ref={listRef}
                items={visibleItems}
                currentPath={currentPath}
                itemsLoadedPath={loadedPath}
                isStorageRootView={currentPath === 'ROOT' && rootView === 'storage'}
                displayOptions={{
                  showFileSize: Boolean(showFileSize),
                  showTimestamps: Boolean(showTimestamps),
                  showFolderCounts: Boolean(showFolderCounts),
                  showFolderSize: Boolean(showFolderSize),
                }}
                mode={activeOptions.mode}
                selectedPaths={selectedPaths}
                disabledPaths={activeOptions.disabledPaths}
                disabledBadge={activeOptions.disabledBadge}
                lockedPaths={currentPath === 'ROOT' ? lockedSystemPaths : undefined}
                onLockedItemClick={handleLockedItemClick}
                lastReturnedPath={lastReturnedPath}
                refreshVersion={refreshVersion}
                pendingScrollTop={pendingScrollTop}
                onScrollRestored={handleScrollRestored}
                navTransition={navTransition}
                outgoingPage={outgoingPage}
                onNavTransitionEnd={handleNavTransitionEnd}
                inlineEdit={inlineEdit}
                onItemClick={handleItemClick}
                onItemDoubleClick={handleItemDoubleClick}
                onContextMenu={handleContextMenu}
                markMode={markMode}
                onToggleSelect={(item) => {
                  setSelectedPaths((prev) => {
                    const next = new Set(prev);
                    if (next.has(item.path)) {
                      next.delete(item.path);
                      if (next.size === 0 && options?.mode !== 'multiFile' && options?.mode !== 'multiFolder') {
                        setMarkMode(false);
                      }
                    } else {
                      setMarkMode(true);
                      next.add(item.path);
                    }
                    return next;
                  });
                }}
                onInlineEditSubmit={handleInlineSubmit}
                onInlineEditCancel={() => setInlineEdit(null)}
              />
            </div>

            {/* Right neighbor preview (Tab 1 when on Home, or next tab) */}
            {pagerIndex < totalPages - 1 && renderNeighborPane('right', false, rightNeighborTab)}
          </div>

          {/* Right-edge `>` Circle Swipe Hint Button (only on Storage/Recent when ≥1 tab exists) */}
          {showPeekBtn && (
            <button
              type="button"
              className={`ms-filepicker-peek-hint-btn${isPeeking ? ' is-peeking' : ''}`}
              aria-label={t('Swipe left to return to open tabs')}
              title={t('Swipe left to open tabs')}
              onClick={(e) => {
                e.stopPropagation();
                triggerPeekHint();
              }}
            >
              <Icon name="chevron-right" size={20} />
            </button>
          )}
        </div>

        {/* FOOTER */}
        <FilePickerFooter 
          options={activeOptions}
          fileName={fileNameInput}
          setFileName={handleFileNameInputChange}
          activeFilterIndex={activeFilterIndex}
          setActiveFilterIndex={handleFilterSelectChange}
          onCancel={() => closePicker(null)}
          onConfirm={handleConfirm}
          isConfirmDisabled={isConfirmDisabled}
          selectedCount={selectedPaths.size}
        />

        {dialogState && (
          <div
            className="ms-filepicker-dialog-backdrop"
            onClick={() => setDialogState(null)}
          >
            <div
              className="ms-filepicker-dialog"
              onClick={(e) => e.stopPropagation()}
            >
              {dialogState.kind === 'notice' && (
                <>
                  <div className="ms-filepicker-dialog-title">{dialogState.title}</div>
                  <div className="ms-filepicker-dialog-message">{dialogState.message}</div>
                  <div className="ms-filepicker-dialog-actions">
                    <Button variant="type1" onClick={() => setDialogState(null)}>
                      {t('OK')}
                    </Button>
                  </div>
                </>
              )}

              {dialogState.kind === 'confirm-delete' && (
                <>
                  <div className="ms-filepicker-dialog-title">{t('Delete')}</div>
                  <div className="ms-filepicker-dialog-message">
                    {t('Delete "{0}"?', dialogState.item.name)}
                  </div>
                  <div className="ms-filepicker-dialog-actions">
                    <Button variant="type2" onClick={() => setDialogState(null)}>
                      {t('Cancel')}
                    </Button>
                    <Button variant="type1" onClick={() => void handleDeleteConfirm(dialogState.item)}>
                      {t('Delete')}
                    </Button>
                  </div>
                </>
              )}

              {dialogState.kind === 'confirm-delete-multi' && (
                <>
                  <div className="ms-filepicker-dialog-title">{t('Delete Selected')}</div>
                  <div className="ms-filepicker-dialog-message">
                    {t('Delete {0} selected items?', dialogState.items.length)}
                    <div style={{ marginTop: '6px', fontSize: '12px', color: 'var(--ms-text-faded)' }}>
                      {dialogState.items
                        .slice(0, 4)
                        .map((i) => i.name)
                        .join(', ')}
                      {dialogState.items.length > 4 ? ` +${dialogState.items.length - 4}` : ''}
                    </div>
                  </div>
                  <div className="ms-filepicker-dialog-actions">
                    <Button variant="type2" onClick={() => setDialogState(null)}>
                      {t('Cancel')}
                    </Button>
                    <Button
                      variant="type1"
                      onClick={() => void handleDeleteMultiConfirm(dialogState.items)}
                    >
                      {t('Delete ({0})', dialogState.items.length)}
                    </Button>
                  </div>
                </>
              )}

              {dialogState.kind === 'rename-storage' && (
                <>
                  <div className="ms-filepicker-dialog-title">{t('Rename storage')}</div>
                  <input
                    className="ms-filepicker-dialog-input"
                    value={dialogState.value}
                    autoFocus
                    onChange={(e) =>
                      setDialogState((prev) =>
                        prev && prev.kind === 'rename-storage'
                          ? { ...prev, value: e.target.value }
                          : prev,
                      )
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        handleRenameStorageConfirm(dialogState.item, dialogState.value);
                      } else if (e.key === 'Escape') {
                        setDialogState(null);
                      }
                    }}
                  />
                  <div className="ms-filepicker-dialog-actions">
                    <Button variant="type2" onClick={() => setDialogState(null)}>
                      {t('Cancel')}
                    </Button>
                    <Button
                      variant="type1"
                      onClick={() => handleRenameStorageConfirm(dialogState.item, dialogState.value)}
                    >
                      {t('Save')}
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>

      <CompressModal
        isOpen={compressOpen}
        sources={compressSources}
        outputDir={currentPath === 'ROOT' ? '/storage/emulated/0' : currentPath}
        onClose={() => setCompressOpen(false)}
        onComplete={async (_plan, exitCode) => {
          if (exitCode === 0) {
            try { refreshFiles(true); } catch {}
          }
        }}
      />
    </>
  );
};
