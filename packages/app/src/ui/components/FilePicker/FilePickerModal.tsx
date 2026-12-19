// src/ui/components/FilePicker/FilePickerModal.tsx
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Modal } from '../Modal/Modal';
import { useFilePickerStore } from '@/store/filePickerStore';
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
import './FilePicker.css';
import { CompressModal } from './compress';
import type { CompressSource } from './compress';
import { Button } from '../Button/Button';
import { t, useLocale } from '@/core/l10n';

type PickerDialogState =
  | { kind: 'notice'; title: string; message: string }
  | { kind: 'confirm-delete'; item: FileStat }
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

  const { openMenu } = useMenuStore(); 
  
  //  BOOKMARKS & RECENT STATE
  const { bookmarks, recentWorkspaces } = useRecentStore(); 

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
  const [clipboard, setClipboard] = useState<{ path: string, name: string, isCut: boolean } | null>(null);

  /** Navigation stack — reliable back for content:// SAF paths */
  const [navStack, setNavStack] = useState<string[]>(['ROOT']);
  const [showHidden, setShowHidden] = useState<boolean>(Boolean(defaultShowHidden));
  const [sortMode, setSortMode] = useState<SortMode>('time');
  const [searchQuery, setSearchQuery] = useState('');
  const [markMode, setMarkMode] = useState(false);
  const [compressOpen, setCompressOpen] = useState(false);
  const [compressSources, setCompressSources] = useState<CompressSource[]>([]);
  const [dialogState, setDialogState] = useState<PickerDialogState>(null);

  // Scroll & back-navigation memory + metadata refresh state
  const listRef = useRef<FilePickerListHandle>(null);
  const scrollPositionsRef = useRef<Map<string, number>>(new Map());
  const safUriByPathRef = useRef<Map<string, string>>(new Map());
  const scrollNonceRef = useRef(0);
  const navSeqRef = useRef(0);
  const readGenRef = useRef(0);
  const backHandlerRef = useRef<() => boolean>(() => false);
  const [lastReturnedPath, setLastReturnedPath] = useState<string | null>(null);
  const [pendingScrollTop, setPendingScrollTop] = useState<{ path: string; top: number; nonce: number } | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [navTransition, setNavTransition] = useState<FilePickerNavTransition>({ dir: 'none', seq: 0 });
  const [outgoingPage, setOutgoingPage] = useState<FilePickerOutgoingPage | null>(null);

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

  // ── 1. Init & Reset ──
  useEffect(() => {
    if (isOpen && options) {
      const saved = rememberLastDirectory ? readSavedLastDir() : null;
      const start = saved?.path || options.defaultPath || 'ROOT';
      const initialStack = saved?.path
        ? saved.stack
        : start === 'ROOT'
          ? ['ROOT']
          : ['ROOT', start];
      scrollPositionsRef.current.clear();
      setLastReturnedPath(null);
      setNavTransition({ dir: 'none', seq: 0 });
      setOutgoingPage(null);
      setCurrentPath(start);
      setNavStack(initialStack);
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
      scheduleScroll(start, 0);
      // multiFile/multiFolder: start in mark mode so user can multi-select items across folders.
      setMarkMode(options.mode === 'multiFile' || options.mode === 'multiFolder');
    } else if (!isOpen) {
      setDialogState(null);
      setOutgoingPage(null);
      setNavTransition({ dir: 'none', seq: 0 });
      // Release cached folder stats & scroll history after exit animation completes
      const t = setTimeout(() => {
        scrollPositionsRef.current.clear();
        folderMetaCache.clear();
      }, 260);
      return () => clearTimeout(t);
    }
  }, [isOpen, options, rememberLastDirectory, defaultShowHidden, scheduleScroll]);

  // Persist last visited directory so the File Picker reopens in the same location by default
  useEffect(() => {
    if (!isOpen || !rememberLastDirectory) return;
    saveLastDir(currentPath, navStack);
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
          !rawPath.includes('/com.editor.mscode/');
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
        path: '/data/data/com.editor.mscode/files/projects',
        isDirectory: true,
      });
    }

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
        if (!path.startsWith('content://') && path.includes('/data/data/') && !path.includes('com.editor.mscode')) {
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
      if (!res?.success) return;
      // Foreign app data (Termux etc.) must keep content:// — plain path is sandboxed
      const useSaf = !!(res as any).useSaf || !res.path;
      const path = useSaf
        ? (res.uri as string)
        : (res.path || (res.uri ? resolveContentUri(res.uri) : ''));
      if (!path) {
        console.warn('[FilePicker] SAF returned nothing usable', res);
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
            setAllItems(res || []);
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
    const trimmedQuery = searchQuery.trim().toLowerCase();
    const activeFilter = activeOptions.filters?.[activeFilterIndex];

    const list = allItems.filter((item) => {
      if (!showHidden && item.name.startsWith('.')) return false;
      if (trimmedQuery && !item.name.toLowerCase().includes(trimmedQuery)) return false;
      if (item.isDirectory) return true;
      if (activeFilter && activeFilter.extensions.length > 0) {
        const ext = item.name.split('.').pop() || '';
        return activeFilter.extensions.includes(ext);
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
    // Remember current folder's scroll position before leaving it
    if (path !== currentPath) {
      scrollPositionsRef.current.set(currentPath, listRef.current?.getScrollTop() ?? 0);
      beginPageTransition(path === 'ROOT' ? 'back' : 'forward');
    }
    setLastReturnedPath(null);

    if (path === 'ROOT') {
      setNavStack(['ROOT']);
      setCurrentPath('ROOT');
      setSearchQuery('');
      setMarkMode(false);
      setSelectedPaths(new Set());
      scheduleScroll('ROOT', 0);
      return;
    }
    setSearchQuery('');
    if (mode === 'reset') {
      setNavStack(['ROOT', path]);
    } else if (mode === 'replace') {
      setNavStack((s) => {
        const next = s.length ? [...s.slice(0, -1), path] : ['ROOT', path];
        return next;
      });
    } else {
      setNavStack((s) => {
        if (s[s.length - 1] === path) return s;
        return [...s, path];
      });
    }
    // Always start at top (scrollTop = 0) when entering a subfolder
    listRef.current?.setScrollTop(0);
    setCurrentPath(path);
    scheduleScroll(path, 0);
  };

  const navigateBackToParent = (parentPath: string, nextStack: string[]) => {
    const exitedPath = currentPath;
    if (parentPath !== currentPath) {
      beginPageTransition('back');
    }
    const savedScroll = scrollPositionsRef.current.get(parentPath) ?? 0;
    setLastReturnedPath(exitedPath);
    setNavStack(nextStack);
    setCurrentPath(parentPath);
    setSearchQuery('');
    setSelectedPaths(new Set());
    scheduleScroll(parentPath, savedScroll);
  };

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
      openMenu('filepicker/bg', e.clientX, e.clientY, [
        { id: 'nf', label: 'New File', icon: 'new-file', onClick: () => setInlineEdit({ isNew: true, isFolder: false, initialName: 'NewFile.txt', targetPath: currentPath }) },
        { id: 'nd', label: 'New Folder', icon: 'new-folder', onClick: () => setInlineEdit({ isNew: true, isFolder: true, initialName: 'NewFolder', targetPath: currentPath }) },
        { type: 'separator', id: 's1' },
        { id: 'p', label: 'Paste', icon: 'folder', disabled: !clipboard, onClick: () => doPaste(currentPath) }
      ]);
    } else {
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
      const isItemMarked = selectedPaths.has(item.path);

      itemsMenu.push(
        { id: 'mark-this', label: isItemMarked ? 'Unmark this' : 'Mark this', icon: 'check', onClick: () => {
          setSelectedPaths((prev) => {
            const next = new Set(prev);
            if (next.has(item.path)) {
              next.delete(item.path);
              if (next.size === 0 && options?.mode !== 'multiFile') {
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
          label: 'Compress…',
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
        { id: 'c', label: 'Copy', icon: 'files', onClick: () => setClipboard({ path: item.path, name: item.name, isCut: false }) },
        { id: 'x', label: 'Cut', icon: 'close', onClick: () => setClipboard({ path: item.path, name: item.name, isCut: true }) },
        { type: 'separator', id: 's2' },
      );
      // Open With — files only (not folders)
      if (!item.isDirectory) {
        itemsMenu.push({
          id: 'open-with',
          label: 'Open With…',
          icon: 'link-external',
          onClick: () => void openWithExternal(item),
        });
      }
      itemsMenu.push(
        { id: 'r', label: 'Rename', icon: 'edit', onClick: () => setInlineEdit({ isNew: false, isFolder: item.isDirectory, initialName: item.name, targetPath: item.path }) },
        { id: 'd', label: 'Delete', icon: 'trash', onClick: () => setDialogState({ kind: 'confirm-delete', item }) }
      );
      openMenu('filepicker/item', e.clientX, e.clientY, itemsMenu);
    }
  };

  const doPaste = async (targetFolder: string) => {
    if (!clipboard) return;
    const newPath = `${targetFolder}/${clipboard.name}`;
    try {
      if (clipboard.isCut) { 
        await fs.rename(clipboard.path, newPath); 
        setClipboard(null); 
      } else { 
        await (fs as any).copy(clipboard.path, newPath); 
      }
      refreshFiles();
    } catch {
      setDialogState({
        kind: 'notice',
        title: t('Paste'),
        message: t('Paste failed!'),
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
    await fs.delete(item.path);
    refreshFiles();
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
        
        {/* TOP TOOLBAR */}
        <FilePickerToolbar
          currentPath={currentPath}
          allowCreate={activeOptions.mode !== 'file'}
          onGoUp={handleGoUp}
          onCreateFile={() => setInlineEdit({ isNew: true, isFolder: false, initialName: 'NewFile.txt', targetPath: currentPath })}
          onCreateFolder={() => setInlineEdit({ isNew: true, isFolder: true, initialName: 'NewFolder', targetPath: currentPath })}
          onRefresh={() => refreshFiles(true)}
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
          maxOverflow={4}
          markMode={markMode}
          onCancelMark={() => {
            setMarkMode(false);
            setSelectedPaths(new Set());
          }}
          onCompress={() => {
            const srcs: CompressSource[] = visibleItems
              .filter((i) => selectedPaths.has(i.path))
              .map((i) => ({ path: i.path, name: i.name, isDirectory: i.isDirectory }));
            if (!srcs.length) return;
            setCompressSources(srcs);
            setCompressOpen(true);
          }}
        />

        {/* BOOKMARKS BAR */}
        {showBookmarksBar && bookmarks.length > 0 && (
          <div className="ms-filepicker-bookmarks-bar">
            <div className="ms-filepicker-bookmarks">
              {bookmarks.map((bm, idx) => {
                const openBookmarkMenu = (x: number, y: number) => {
                  openMenu(
                    'filepicker/bookmark-chip',
                    x,
                    y,
                    [
                      {
                        options: [
                          {
                            id: 'remove-bm-chip',
                            label: t('Remove Bookmark'),
                            icon: 'close',
                            onClick: () => useRecentStore.getState().removeBookmark(bm.path),
                          },
                        ],
                      },
                    ],
                  );
                };
                let lpTimer: ReturnType<typeof setTimeout> | null = null;
                let lpTriggered = false;
                let startX = 0;
                let startY = 0;
                return (
                  <div
                    key={idx}
                    onClick={() => {
                      if (lpTriggered) {
                        lpTriggered = false;
                        return;
                      }
                      navigateTo(bm.path, 'reset');
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      openBookmarkMenu(e.clientX, e.clientY);
                    }}
                    onTouchStart={(e) => {
                      if (e.touches.length !== 1) return;
                      const touch = e.touches[0]!;
                      startX = touch.clientX;
                      startY = touch.clientY;
                      lpTriggered = false;
                      if (lpTimer) clearTimeout(lpTimer);
                      lpTimer = setTimeout(() => {
                        lpTriggered = true;
                        openBookmarkMenu(startX, startY);
                      }, 460);
                    }}
                    onTouchMove={(e) => {
                      if (!lpTimer || e.touches.length !== 1) return;
                      const touch = e.touches[0]!;
                      if (Math.hypot(touch.clientX - startX, touch.clientY - startY) > 10) {
                        clearTimeout(lpTimer);
                        lpTimer = null;
                      }
                    }}
                    onTouchEnd={() => {
                      if (lpTimer) {
                        clearTimeout(lpTimer);
                        lpTimer = null;
                      }
                    }}
                    onTouchCancel={() => {
                      if (lpTimer) {
                        clearTimeout(lpTimer);
                        lpTimer = null;
                      }
                    }}
                    className={`ms-filepicker-bookmark-chip${currentPath === bm.path ? ' is-active' : ''}`}
                    title={bm.path}
                  >
                    <Icon name="star" size={12} color="#dcb67a" />
                    <span>{bm.name}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* HOME ROOT TABS (Storage | Recent) */}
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

        {/* MAIN LIST */}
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
