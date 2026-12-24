/**
 * Unified VS Code-grade Command Palette providers (always-on, works with or without an active editor):
 *   ""       -> Quick Open (recently opened + fuzzy workspace file search + file:line:col)
 *   "/"      -> Recently Opened Files (with real file icons, relative paths, and timestamps)
 *   ">"      -> Show and Run Commands (active Mono editor + App commands)
 *   ":"      -> Go to Line / Column (live reveal preview)
 *   "@"      -> Go to Symbol in Editor (supports "@:" grouped by symbol category + live preview)
 *   "#"      -> Go to Symbol in Workspace
 *   "%"      -> Search Text Lines in Active Editor
 *   "edt "   -> Show Open Editors (switch + close action)
 *   "view "  -> Open View (Explorer, Search, Git, Extensions, Terminal, Problems, Output, Settings...)
 *   "task "  -> Run Task (package.json scripts & .mscode/tasks.json)
 *   "ext "   -> Manage Extensions
 *   "term "  -> Switch / Create Terminal
 *   "?"      -> Interactive Prefix Help
 */
import { useEffect } from 'react';
import { usePaletteStore, type QuickPickItem } from '@/store/paletteStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { keybindingManager } from '@/core/keybindings/keybindingManager';
import { useTabStore } from '@/store/tabStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { useEditorViewStateStore } from '@/features/editor/store/editorViewStateStore';
import { useExtensionStore } from '@/features/extensions/store/extensionStore';
import { useTermisStore } from '@/features/termis/store/termisStore';
import { useTerminalStore } from '@/features/termis/components/terminal/store/terminalStore';
import { fs } from '@/core/fileSystem';
import {
  getAllFileMetadata,
  formatLastEditedLabel,
  initFileMetadataService,
  normalizeMetadataPath,
} from '@/core/services/fileMetadataService';
import { confirmAndOpenFileWithBinaryGuard } from '@/core/services/binaryFileGuard';
import { detectMediaMode } from '@/core/media/mediaKinds';
import {
  formatFriendlyPath,
  getDisplayBaseName,
  resolveRelativePath,
} from '@/features/workspace/workspacePathResolver';
import { t, useLocale } from '@/core/l10n';

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.cache',
  'coverage',
  '.turbo',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.gradle',
]);

interface CachedWorkspaceFiles {
  root: string;
  ts: number;
  files: Array<{ name: string; path: string; relPath: string }>;
}

let workspaceFileCache: CachedWorkspaceFiles | null = null;
const WORKSPACE_CACHE_TTL_MS = 12_000;
const MAX_WALK_FILES = 1200;

const ENCODED_LABEL_RE = /%2[fF]|%252[fF]|%3[aA]|^content:\/+/i;

function resolveCleanLabel(filePath: string, candidate?: string): string {
  if (candidate && !ENCODED_LABEL_RE.test(candidate)) {
    return candidate;
  }
  return getDisplayBaseName(filePath, candidate || filePath);
}

function toRelativePath(fullPath: string, root: string | null): string {
  const rel = resolveRelativePath(fullPath, root);
  return formatFriendlyPath(rel) || rel;
}

function getFileName(filePath: string): string {
  return getDisplayBaseName(filePath, filePath);
}

function getParentDir(relPath: string): string {
  const idx = relPath.lastIndexOf('/');
  return idx > 0 ? relPath.slice(0, idx) : '';
}

function fuzzyScore(query: string, target: string): number {
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (!q) return 1;
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - t.length * 0.1;
  const idx = t.indexOf(q);
  if (idx >= 0) return 500 - idx * 2 - t.length * 0.1;

  // Ordered subsequence fuzzy match
  let qi = 0;
  let score = 0;
  let consecutive = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      consecutive++;
      const boundary = ti === 0 || t[ti - 1] === '/' || t[ti - 1] === '_' || t[ti - 1] === '-' || t[ti - 1] === '.';
      score += 10 + consecutive * 6 + (boundary ? 12 : 0);
      qi++;
    } else {
      consecutive = 0;
    }
  }
  return qi === q.length ? score : -1;
}

function getActiveMonoEditor(): any {
  return (window as any).__monoEditor || null;
}

function jumpEditorTo(line: number, col = 1, focus = true): void {
  const ed = getActiveMonoEditor();
  if (!ed) return;
  ed.setPosition?.({ lineNumber: line, column: col });
  if (typeof ed.revealLineInCenter === 'function') {
    ed.revealLineInCenter(line);
  } else {
    ed.revealLine?.(line, col);
  }
  if (focus) ed.focus?.();
}

function openFileAndJump(filePath: string, line?: number, col?: number): void {
  const name = getFileName(filePath);
  const { addTab } = useTabStore.getState();
  void confirmAndOpenFileWithBinaryGuard(
    { name, path: filePath, isDirectory: false } as any,
    () => {
      const isMedia = detectMediaMode(filePath) !== 'unknown';
      addTab({
        id: filePath,
        type: 'code',
        title: name,
        filePath,
        ...(isMedia ? { showStatusBar: false, showBreadcrumb: false } : {}),
      });
      if (line && line > 0) {
        setTimeout(() => jumpEditorTo(line, col || 1, true), 160);
      }
    },
    () => {
      addTab({
        id: `text-${filePath}`,
        type: 'fallback_text',
        title: `(Text) ${name}`,
        filePath,
      } as any);
    },
  );
}

async function listWorkspaceFiles(root: string): Promise<Array<{ name: string; path: string; relPath: string }>> {
  const now = Date.now();
  if (
    workspaceFileCache &&
    workspaceFileCache.root === root &&
    now - workspaceFileCache.ts < WORKSPACE_CACHE_TTL_MS
  ) {
    return workspaceFileCache.files;
  }

  const out: Array<{ name: string; path: string; relPath: string }> = [];
  const queue: string[] = [root];

  while (queue.length > 0 && out.length < MAX_WALK_FILES) {
    const dir = queue.shift()!;
    let entries: any[] = [];
    try {
      entries = (await fs.readDir(dir)) || [];
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (out.length >= MAX_WALK_FILES) break;
      if (!entry?.name) continue;
      if (entry.isDirectory) {
        if (!IGNORED_DIRS.has(entry.name) && !entry.name.startsWith('.git')) {
          queue.push(entry.path);
        }
      } else {
        out.push({
          name: entry.name,
          path: entry.path,
          relPath: toRelativePath(entry.path, root),
        });
      }
    }
  }

  workspaceFileCache = { root, ts: now, files: out };
  return out;
}

function symbolKindToIcon(kind: number): string {
  switch (kind) {
    case 4:
    case 1:
    case 2:
    case 3:
      return 'symbol-namespace';
    case 5:
      return 'symbol-class';
    case 6:
      return 'symbol-method';
    case 7:
    case 8:
      return 'symbol-property';
    case 9:
      return 'symbol-constructor';
    case 10:
      return 'symbol-enum';
    case 11:
      return 'symbol-interface';
    case 12:
      return 'symbol-function';
    case 13:
      return 'symbol-variable';
    case 14:
      return 'symbol-constant';
    case 18:
      return 'symbol-array';
    case 19:
      return 'symbol-object';
    case 23:
      return 'symbol-struct';
    case 24:
      return 'symbol-event';
    case 26:
      return 'symbol-type-parameter';
    default:
      return 'symbol-misc';
  }
}

function symbolKindCategory(kind: number): string {
  switch (kind) {
    case 5:
      return t('Classes');
    case 11:
      return t('Interfaces');
    case 23:
      return t('Structs');
    case 10:
      return t('Enums');
    case 12:
      return t('Functions');
    case 6:
    case 9:
      return t('Methods & Constructors');
    case 7:
    case 8:
      return t('Properties & Fields');
    case 13:
    case 14:
      return t('Variables & Constants');
    case 1:
    case 2:
    case 3:
    case 4:
      return t('Modules & Namespaces');
    default:
      return t('Other Symbols');
  }
}

async function runPaletteCommand(id: string): Promise<void> {
  const mono = getActiveMonoEditor();

  if (id === 'actions.find' || id === 'editor.action.startFindAction') {
    mono?.revealFind?.();
    return;
  }
  if (id === 'editor.action.startFindReplaceAction') {
    mono?.revealReplace?.();
    return;
  }
  if (
    id === 'editor.action.selectAll' ||
    id === 'editor.action.undo' ||
    id === 'undo' ||
    id === 'editor.action.redo' ||
    id === 'redo'
  ) {
    void mono?.executeCommand?.(id);
    return;
  }
  if (id === 'workbench.action.closeAllEditors') {
    const { requestCloseAllTabs } = await import('@/core/services/tabCloseGuard');
    await requestCloseAllTabs();
    return;
  }
  if (commands.hasCommand?.(id)) {
    await commands.executeCommand(id);
    return;
  }
  await mono?.executeCommand?.(id);
}

function getMergedCommandItems(filter: string): QuickPickItem[] {
  const q = (filter || '').trim();
  const mono = getActiveMonoEditor();
  const seen = new Set<string>();
  const out: Array<{ item: QuickPickItem; score: number }> = [];

  if (mono?.getCommandsForPalette) {
    try {
      for (const c of mono.getCommandsForPalette(q) || []) {
        if (!c?.id || seen.has(c.id)) continue;
        seen.add(c.id);
        const locLabel = t(c.label);
        const locCat = c.category ? t(c.category) : undefined;
        const locDesc = c.description ? t(c.description) : undefined;
        const hay = `${locCat ? locCat + ': ' : ''}${locLabel} ${c.category ? c.category + ': ' : ''}${c.label} ${c.id}`;
        const score = q ? fuzzyScore(q, hay) : 1;
        if (score < 0) continue;
        out.push({
          score,
          item: {
            id: c.id,
            label: locLabel,
            description: locCat || locDesc,
            leftIcon: c.icon || 'terminal',
            shortcut: c.shortcut,
            readonly: c.enabled === false,
            onSelect: () => {
              if (c.enabled === false) return;
              void runPaletteCommand(c.id);
            },
          },
        });
      }
    } catch {
      /* ignore */
    }
  }

  const raw = commands.getCommandsForPalette?.() || [];
  for (const c of raw as any[]) {
    if (!c?.title || seen.has(c.id)) continue;
    seen.add(c.id);
    const locTitle = t(c.title || c.id);
    const locCat = c.category ? t(c.category) : undefined;
    const hay = `${locCat ? locCat + ': ' : ''}${locTitle} ${c.category ? c.category + ': ' : ''}${c.title} ${c.id}`;
    const score = q ? fuzzyScore(q, hay) : 1;
    if (score < 0) continue;
    let shortcut = c.shortcut;
    try {
      shortcut = (keybindingManager as any)?.getShortcutLabel?.(c.id) || c.shortcut;
    } catch {
      /* ignore */
    }
    out.push({
      score,
      item: {
        id: c.id,
        label: locTitle,
        description: locCat,
        leftIcon: c.icon || 'terminal',
        shortcut,
        onSelect: () => {
          void runPaletteCommand(c.id);
        },
      },
    });
  }

  out.sort((a, b) =>
    q ? b.score - a.score || a.item.label.localeCompare(b.item.label) : a.item.label.localeCompare(b.item.label),
  );
  return out.map((x) => x.item);
}

async function buildRecentFilesItems(filter: string, maxItems = 50): Promise<QuickPickItem[]> {
  await initFileMetadataService();
  const root = useExplorerStore.getState().workspacePath;
  const openTabs = useTabStore.getState().tabs;
  const viewStates = useEditorViewStateStore.getState().viewStates;

  const byPath = new Map<
    string,
    { path: string; name: string; ts: number; isOpen: boolean; isDirty: boolean }
  >();

  for (const rec of getAllFileMetadata()) {
    if (!rec.path || rec.path.startsWith('mscode://') || rec.path.startsWith('untitled')) continue;
    const normPath = normalizeMetadataPath(rec.path);
    const ts = Math.max(rec.lastOpened ?? 0, rec.lastEdited ?? 0, rec.createdAt ?? 0);
    const prev = byPath.get(normPath);
    byPath.set(normPath, {
      path: normPath,
      name: resolveCleanLabel(normPath, rec.name || prev?.name),
      ts: Math.max(prev?.ts ?? 0, ts),
      isOpen: Boolean(prev?.isOpen),
      isDirty: Boolean(prev?.isDirty),
    });
  }

  for (const tab of openTabs) {
    if (!tab.filePath || tab.filePath.startsWith('mscode://')) continue;
    const normPath = normalizeMetadataPath(tab.filePath);
    const prev = byPath.get(normPath);
    const isDirty = Boolean(viewStates[tab.id]?.isDirty);
    byPath.set(normPath, {
      path: normPath,
      name: resolveCleanLabel(normPath, tab.title || prev?.name),
      ts: Math.max(prev?.ts ?? 0, Date.now() - 1),
      isOpen: true,
      isDirty,
    });
  }

  const q = (filter || '').trim();
  const ranked: Array<{ item: QuickPickItem; rank: number }> = [];

  for (const entry of byPath.values()) {
    const rel = toRelativePath(entry.path, root);
    const score = q ? Math.max(fuzzyScore(q, entry.name) * 1.4, fuzzyScore(q, rel)) : 1;
    if (score < 0) continue;
    const ago = entry.ts > 0 ? formatLastEditedLabel(entry.ts, 'ago') : '';
    const parent = getParentDir(rel);
    ranked.push({
      rank: q ? score : entry.ts,
      item: {
        id: `recent-${entry.path}`,
        label: entry.name,
        inlineDetail: entry.isDirty ? t('● unsaved') : entry.isOpen ? t('open') : undefined,
        description: parent || rel,
        suffix: ago || undefined,
        fileIconName: entry.name,
        fileIconPath: entry.path,
        onSelect: () => openFileAndJump(entry.path),
      },
    });
  }

  ranked.sort((a, b) => b.rank - a.rank);
  return ranked.slice(0, maxItems).map((r) => r.item);
}

function buildHelpItems(): QuickPickItem[] {
  const setQuery = usePaletteStore.getState().setQuery;
  return [
    { id: 'help-sep', type: 'separator', label: t('Quick Open & Command Palette Prefixes') },
    {
      id: 'help-files',
      label: t('Go to File...'),
      inlineDetail: t('(type filename)'),
      description: t('Fuzzy search workspace files (supports file:line:col)'),
      shortcut: 'Ctrl+P',
      leftIcon: 'file',
      keepOpen: true,
      onSelect: () => setQuery(''),
    },
    {
      id: 'help-recent',
      label: t('Recently Opened Files'),
      inlineDetail: '/',
      description: t('Browse and reopen recently visited files'),
      leftIcon: 'history',
      keepOpen: true,
      onSelect: () => setQuery('/'),
    },
    {
      id: 'help-cmd',
      label: t('Show and Run Commands'),
      inlineDetail: '>',
      description: t('Execute IDE and Mono Editor actions'),
      shortcut: 'Ctrl+Shift+P',
      leftIcon: 'terminal',
      keepOpen: true,
      onSelect: () => setQuery('>'),
    },
    {
      id: 'help-line',
      label: t('Go to Line / Column...'),
      inlineDetail: ':',
      description: t('Jump to line:column in the active editor'),
      shortcut: 'Ctrl+G',
      leftIcon: 'arrow-right',
      keepOpen: true,
      onSelect: () => setQuery(':'),
    },
    {
      id: 'help-sym',
      label: t('Go to Symbol in Editor'),
      inlineDetail: '@  or  @:',
      description: t('Navigate symbols in active file (@: groups by category)'),
      shortcut: 'Ctrl+Shift+O',
      leftIcon: 'symbol-method',
      keepOpen: true,
      onSelect: () => setQuery('@'),
    },
    {
      id: 'help-ws-sym',
      label: t('Go to Symbol in Workspace'),
      inlineDetail: '#',
      description: t('Search classes, functions, and symbols across workspace'),
      shortcut: 'Ctrl+T',
      leftIcon: 'symbol-class',
      keepOpen: true,
      onSelect: () => setQuery('#'),
    },
    {
      id: 'help-text',
      label: t('Search Lines in Active File'),
      inlineDetail: '%',
      description: t('Live line-by-line text search in the current editor'),
      leftIcon: 'search',
      keepOpen: true,
      onSelect: () => setQuery('%'),
    },
    {
      id: 'help-edt',
      label: t('Show Open Editors'),
      inlineDetail: 'edt ',
      description: t('Switch between or close open editor tabs'),
      leftIcon: 'files',
      keepOpen: true,
      onSelect: () => setQuery('edt '),
    },
    {
      id: 'help-view',
      label: t('Open View'),
      inlineDetail: 'view ',
      description: t('Focus Explorer, Search, Git, Extensions, Terminal, Settings'),
      leftIcon: 'layout-sidebar-left',
      keepOpen: true,
      onSelect: () => setQuery('view '),
    },
    {
      id: 'help-task',
      label: t('Run Task'),
      inlineDetail: 'task ',
      description: t('Run scripts from package.json or .mscode/tasks.json'),
      leftIcon: 'play',
      keepOpen: true,
      onSelect: () => setQuery('task '),
    },
    {
      id: 'help-ext',
      label: t('Manage Extensions'),
      inlineDetail: 'ext ',
      description: t('Search installed extensions or browse marketplace'),
      leftIcon: 'extensions',
      keepOpen: true,
      onSelect: () => setQuery('ext '),
    },
    {
      id: 'help-term',
      label: t('Terminals'),
      inlineDetail: 'term ',
      description: t('Switch active terminal session or create a new one'),
      leftIcon: 'terminal',
      keepOpen: true,
      onSelect: () => setQuery('term '),
    },
  ];
}

export function useAppPaletteProviders() {
  const localeKey = useLocale();
  useEffect(() => {
    const { registerProvider, unregisterProvider } = usePaletteStore.getState();

    // 1. Plain "" — VS Code Quick Open (Recent Files + Fuzzy Workspace Search + file:line:col)
    registerProvider({
      prefix: '',
      name: t('Go to File'),
      placeholder:
        t("Search files by name (type '>' commands, '/' recent, ':' line, '@' symbols, '?' help)"),
      provideItems: async (search) => {
        const raw = (search || '').trim();
        const root = useExplorerStore.getState().workspacePath;

        if (!raw) {
          const recent = await buildRecentFilesItems('', 12);
          const out: QuickPickItem[] = [];
          if (recent.length > 0) {
            out.push({ id: 'sep-recent', type: 'separator', label: t('Recently Opened') });
            out.push(...recent);
          }
          out.push({ id: 'sep-quick', type: 'separator', label: t('Quick Actions') });
          out.push(
            ...buildHelpItems()
              .slice(1, 7)
              .map(({ leftIcon: _leftIcon, ...rest }) => rest),
          );
          return out;
        }

        // Support VS Code `file.ts:42:10` syntax
        const locMatch = raw.match(/^(.*?):(\d+)(?::(\d+))?$/);
        const fileQuery = (locMatch ? locMatch[1] : raw).trim();
        const targetLine = locMatch ? parseInt(locMatch[2]!, 10) : undefined;
        const targetCol = locMatch && locMatch[3] ? parseInt(locMatch[3], 10) : undefined;

        const results: Array<{ item: QuickPickItem; score: number }> = [];
        const seen = new Set<string>();

        // Boost recently opened files
        const recentMeta = getAllFileMetadata();
        const recentSet = new Set(recentMeta.map((r) => r.path));

        if (root) {
          const files = await listWorkspaceFiles(root);
          for (const f of files) {
            const nameScore = fuzzyScore(fileQuery, f.name);
            const pathScore = fuzzyScore(fileQuery, f.relPath);
            const best = Math.max(nameScore * 1.45, pathScore);
            if (best < 0) continue;
            seen.add(f.path);
            const boost = recentSet.has(f.path) ? 40 : 0;
            const parent = getParentDir(f.relPath);
            results.push({
              score: best + boost,
              item: {
                id: `file-${f.path}`,
                label: f.name,
                inlineDetail: targetLine ? `:${targetLine}${targetCol ? ':' + targetCol : ''}` : undefined,
                description: parent || f.relPath,
                fileIconName: f.name,
                fileIconPath: f.path,
                onSelect: () => openFileAndJump(f.path, targetLine, targetCol),
              },
            });
          }
        }

        // Also include recent files outside current workspace if matched
        for (const rec of recentMeta) {
          if (!rec.path) continue;
          const normPath = normalizeMetadataPath(rec.path);
          if (seen.has(normPath)) continue;
          const rel = toRelativePath(normPath, root);
          const cleanName = resolveCleanLabel(normPath, rec.name);
          const best = Math.max(fuzzyScore(fileQuery, cleanName) * 1.3, fuzzyScore(fileQuery, rel));
          if (best < 0) continue;
          seen.add(normPath);
          results.push({
            score: best,
            item: {
              id: `recent-file-${normPath}`,
              label: cleanName,
              inlineDetail: targetLine ? `:${targetLine}` : undefined,
              description: getParentDir(rel) || rel,
              suffix: t('recent'),
              fileIconName: cleanName,
              fileIconPath: normPath,
              onSelect: () => openFileAndJump(normPath, targetLine, targetCol),
            },
          });
        }

        results.sort((a, b) => b.score - a.score);
        if (results.length === 0) {
          return [{ id: 'no-files', label: t('No files matching "{0}"', fileQuery), readonly: true }];
        }
        return results.slice(0, 60).map((r) => r.item);
      },
    });

    // 2. "/" — Recently Opened Files (explicitly requested by user)
    registerProvider({
      prefix: '/',
      name: t('Recently Opened Files'),
      placeholder: t('Search recently opened files...'),
      provideItems: async (search) => {
        const items = await buildRecentFilesItems(search || '', 60);
        if (items.length === 0) {
          return [
            {
              id: 'no-recent-files',
              label: search?.trim()
                ? t('No recently opened files matching "{0}"', search.trim())
                : t('No recently opened files yet'),
              leftIcon: 'history',
              readonly: true,
            },
          ];
        }
        return [
          { id: 'sep-recent-slash', type: 'separator', label: t('Recently Opened Files ({0})', items.length) },
          ...items,
        ];
      },
    });

    // 3. ">" — Show and Run Commands
    registerProvider({
      prefix: '>',
      name: t('Show and Run Commands'),
      placeholder: t('Type the name of a command to run...'),
      provideItems: (search) => {
        const items = getMergedCommandItems(search || '');
        if (items.length === 0) {
          return [{ id: 'empty-cmds', label: t('No matching commands found'), readonly: true }];
        }
        return items;
      },
    });

    // 4. ":" — Go to Line / Column (with live preview)
    registerProvider({
      prefix: ':',
      name: t('Go to Line/Column'),
      placeholder: t('Type a line number (e.g. 42 or 42:10)...'),
      provideItems: (search) => {
        const activeEd = getActiveMonoEditor();
        const model = activeEd?.getModel?.();
        if (!activeEd || !model) {
          return [{ id: 'no-ed', label: t('Open a file to jump to a line'), readonly: true }];
        }
        const total = Math.max(1, Number(model.getLineCount?.() ?? activeEd.getLineCount?.() ?? 1) || 1);
        const trimmed = (search || '').trim();
        if (!trimmed) {
          const cur = activeEd.getPosition?.();
          const curHint = cur ? t('Current: Ln {0}, Col {1} · ', cur.lineNumber, cur.column) : '';
          return [
            {
              id: 'hint-line',
              label: `${curHint}${t('Type a line number between 1 and {0}', total)}`,
              leftIcon: 'arrow-right',
              readonly: true,
            },
          ];
        }
        const parts = trimmed.split(/[:,]/);
        let line = parseInt(parts[0] || '', 10);
        let col = parts.length > 1 && parts[1] !== '' ? parseInt(parts[1]!, 10) : 1;
        if (Number.isNaN(line)) {
          return [{ id: 'err-line', label: t('Invalid line number'), readonly: true }];
        }
        line = Math.max(1, Math.min(total, line));
        const lineContent = String(model.getLineContent?.(line) ?? '');
        const maxCol = lineContent.length + 1;
        col = Number.isNaN(col) ? 1 : Math.max(1, Math.min(maxCol, col));
        const preview = lineContent.trim().slice(0, 72);
        return [
          {
            id: `goto-${line}-${col}`,
            label: parts.length > 1 ? t('Go to line {0}, column {1}', line, col) : t('Go to line {0}', line),
            description: preview || undefined,
            leftIcon: 'arrow-right',
            onFocus: () => jumpEditorTo(line, col, false),
            onSelect: () => jumpEditorTo(line, col, true),
          },
        ];
      },
    });

    // 5. "@" / "@:" — Go to Symbol in Editor (flat or grouped by category)
    registerProvider({
      prefix: '@',
      name: t('Go to Symbol in Editor'),
      placeholder: t('Type symbol name (or "@:" to group by category)...'),
      provideItems: (search) => {
        const activeEd = getActiveMonoEditor();
        const outline = activeEd?.getStructure?.()?.getOutline?.() ?? [];
        const flat: Array<{ sym: any; depth: number; parentName?: string }> = [];
        const walk = (list: any[], depth: number, parentName?: string) => {
          for (const s of list) {
            flat.push({ sym: s, depth, parentName });
            if (Array.isArray(s.children) && s.children.length > 0) {
              walk(s.children, depth + 1, s.name);
            }
          }
        };
        walk(outline, 0);

        const raw = search || '';
        const groupByKind = raw.startsWith(':');
        const q = (groupByKind ? raw.slice(1) : raw).trim();

        const matched = q
          ? flat
              .map((entry) => ({ entry, score: fuzzyScore(q, String(entry.sym.name || '')) }))
              .filter((x) => x.score >= 0)
              .sort((a, b) => b.score - a.score)
              .map((x) => x.entry)
          : flat;

        if (matched.length === 0) {
          return [
            {
              id: 'no-symbols',
              label: activeEd ? t('No matching symbols in active editor') : t('No active editor open'),
              readonly: true,
            },
          ];
        }

        const toItem = (entry: { sym: any; depth: number; parentName?: string }, idx: number): QuickPickItem => {
          const { sym, depth, parentName } = entry;
          const target = sym.selectionRange ?? sym.range;
          const ln = target?.startLineNumber ?? 1;
          const col = target?.startColumn ?? 1;
          return {
            id: `sym-${idx}-${sym.name}-${ln}`,
            label: `${!groupByKind && depth > 0 ? '  '.repeat(depth) : ''}${sym.name}`,
            inlineDetail: parentName ? t('in {0}', parentName) : undefined,
            description: sym.detail ? `${sym.detail} · Ln ${ln}` : `Ln ${ln}`,
            leftIcon: symbolKindToIcon(sym.kind),
            onFocus: () => jumpEditorTo(ln, col, false),
            onSelect: () => jumpEditorTo(ln, col, true),
          };
        };

        if (!groupByKind) {
          return matched.map(toItem);
        }

        const groups = new Map<string, QuickPickItem[]>();
        matched.forEach((entry, idx) => {
          const cat = symbolKindCategory(entry.sym.kind);
          const list = groups.get(cat) ?? [];
          list.push(toItem(entry, idx));
          groups.set(cat, list);
        });
        const grouped: QuickPickItem[] = [];
        for (const [cat, list] of groups.entries()) {
          grouped.push({ id: `sym-cat-${cat}`, type: 'separator', label: `${cat} (${list.length})` });
          grouped.push(...list);
        }
        return grouped;
      },
    });

    // 6. "#" — Go to Symbol in Workspace
    registerProvider({
      prefix: '#',
      name: t('Go to Symbol in Workspace'),
      placeholder: t('Type a symbol name to search across workspace...'),
      provideItems: async (search) => {
        const q = (search || '').trim();
        const root = useExplorerStore.getState().workspacePath;
        const viewStates = useEditorViewStateStore.getState().viewStates;
        const tabs = useTabStore.getState().tabs;

        const sources: Array<{ filePath: string; name: string; content: string }> = [];
        const loadedPaths = new Set<string>();

        // Active & open editors first (instant)
        for (const tab of tabs) {
          if (!tab.filePath || tab.filePath.startsWith('mscode://')) continue;
          const content = viewStates[tab.id]?.content;
          if (typeof content === 'string') {
            sources.push({ filePath: tab.filePath, name: tab.title || getFileName(tab.filePath), content });
            loadedPaths.add(tab.filePath);
          }
        }

        // Scan workspace code files when user types >= 2 chars
        if (root && q.length >= 2) {
          const codeExts = /\.(ts|tsx|js|jsx|py|java|kt|go|rs|cpp|c|h|cs|dart|rb|php|swift|scala|lua|sol|vue|svelte|sql|sh|ex|hs|zig)$/i;
          const wsFiles = (await listWorkspaceFiles(root))
            .filter((f) => codeExts.test(f.name) && !loadedPaths.has(f.path))
            .slice(0, 45);
          await Promise.all(
            wsFiles.map(async (f) => {
              try {
                const text = await fs.readFile(f.path);
                if (typeof text === 'string' && text.length < 180_000) {
                  sources.push({ filePath: f.path, name: f.name, content: text });
                }
              } catch {
                /* ignore */
              }
            }),
          );
        }

        const symRegex =
          /^\s*(?:export\s+)?(?:default\s+)?(?:public\s+|private\s+|protected\s+|abstract\s+|static\s+|async\s+|pub\s+)*(?:(class|interface|struct|enum|trait|type|record|contract|model|function|def|fn|func|fun|sub|proc|module|namespace)\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>)/;

        const hits: Array<{ item: QuickPickItem; score: number }> = [];
        for (const src of sources) {
          const lines = src.content.split(/\r?\n/);
          const rel = toRelativePath(src.filePath, root);
          for (let i = 0; i < lines.length; i++) {
            const m = symRegex.exec(lines[i]!);
            if (!m) continue;
            const kindWord = m[1] || 'function';
            const symName = m[2] || m[3];
            if (!symName) continue;
            const score = q ? fuzzyScore(q, symName) : 1;
            if (score < 0) continue;
            const ln = i + 1;
            const icon =
              kindWord === 'class' || kindWord === 'contract'
                ? 'symbol-class'
                : kindWord === 'interface' || kindWord === 'trait'
                  ? 'symbol-interface'
                  : kindWord === 'struct' || kindWord === 'model' || kindWord === 'record'
                    ? 'symbol-struct'
                    : kindWord === 'enum'
                      ? 'symbol-enum'
                      : kindWord === 'type'
                        ? 'symbol-type-parameter'
                        : 'symbol-function';
            hits.push({
              score,
              item: {
                id: `ws-sym-${src.filePath}-${ln}-${symName}`,
                label: symName,
                inlineDetail: kindWord,
                description: `${rel}:${ln}`,
                leftIcon: icon,
                onSelect: () => openFileAndJump(src.filePath, ln, 1),
              },
            });
            if (hits.length >= 160) break;
          }
        }

        hits.sort((a, b) => b.score - a.score);
        if (hits.length === 0) {
          return [
            {
              id: 'no-ws-sym',
              label: q.length < 2
                ? t('Type at least 2 characters to search symbols across workspace')
                : t('No workspace symbols matching "{0}"', q),
              readonly: true,
            },
          ];
        }
        return hits.slice(0, 60).map((h) => h.item);
      },
    });

    // 7. "%" — Search Text Lines in Active File (VS Code quick line search)
    registerProvider({
      prefix: '%',
      name: t('Search Lines in Active File'),
      placeholder: t('Search text lines in the active editor...'),
      provideItems: (search) => {
        const activeEd = getActiveMonoEditor();
        const model = activeEd?.getModel?.();
        if (!activeEd || !model) {
          return [{ id: 'no-ed-text', label: t('No active editor open'), readonly: true }];
        }
        const q = (search || '').trim().toLowerCase();
        if (!q) {
          return [{ id: 'hint-pct', label: t('Type text to find matching lines in current file'), leftIcon: 'search', readonly: true }];
        }
        const total = Number(model.getLineCount?.() ?? 0);
        const out: QuickPickItem[] = [];
        for (let ln = 1; ln <= total && out.length < 80; ln++) {
          const text = String(model.getLineContent?.(ln) ?? '');
          const colIdx = text.toLowerCase().indexOf(q);
          if (colIdx >= 0) {
            const col = colIdx + 1;
            out.push({
              id: `line-hit-${ln}-${col}`,
              label: text.trim().slice(0, 96) || t('(blank line)'),
              description: t('Ln {0}, Col {1}', ln, col),
              leftIcon: 'search',
              onFocus: () => jumpEditorTo(ln, col, false),
              onSelect: () => jumpEditorTo(ln, col, true),
            });
          }
        }
        if (out.length === 0) {
          return [{ id: 'no-pct', label: t('No lines containing "{0}"', search || ''), readonly: true }];
        }
        return out;
      },
    });

    // 8. "edt " — Show Open Editors (exact VS Code prefix)
    registerProvider({
      prefix: 'edt ',
      name: t('Show Open Editors'),
      placeholder: t('Filter open editors (Enter to switch, × to close)...'),
      provideItems: (search) => {
        const q = (search || '').trim();
        const { tabs, activeTabId, setActiveTab, closeTab } = useTabStore.getState();
        const viewStates = useEditorViewStateStore.getState().viewStates;
        const root = useExplorerStore.getState().workspacePath;

        const filtered = tabs
          .map((tab) => {
            const rel = tab.filePath ? toRelativePath(tab.filePath, root) : '';
            const score = q ? Math.max(fuzzyScore(q, tab.title) * 1.4, fuzzyScore(q, rel)) : 1;
            return { tab, rel, score };
          })
          .filter((x) => x.score >= 0)
          .sort((a, b) => b.score - a.score);

        if (filtered.length === 0) {
          return [{ id: 'no-edt', label: t('No open editors'), readonly: true }];
        }

        return filtered.map(({ tab, rel }) => {
          const isDirty = Boolean(viewStates[tab.id]?.isDirty);
          const isActive = tab.id === activeTabId;
          const cleanTitle = tab.filePath ? resolveCleanLabel(tab.filePath, tab.title) : tab.title;
          return {
            id: `edt-${tab.id}`,
            label: cleanTitle,
            inlineDetail: isDirty ? t('● unsaved') : isActive ? t('active') : undefined,
            description: rel ? getParentDir(rel) || rel : tab.type,
            fileIconName: tab.type === 'code' ? cleanTitle : undefined,
            fileIconPath: tab.filePath,
            leftIcon: tab.type !== 'code' ? tab.icon || 'file' : undefined,
            rightIcon: 'close',
            onSelect: () => setActiveTab(tab.id),
            onRightIconClick: () => {
              closeTab(tab.id);
              // Refresh list cleanly
              const cur = usePaletteStore.getState().query;
              usePaletteStore.getState().setQuery(cur + ' ');
              setTimeout(() => usePaletteStore.getState().setQuery(cur), 0);
            },
          } as QuickPickItem;
        });
      },
    });

    // 9. "view " — Open View (exact VS Code prefix)
    registerProvider({
      prefix: 'view ',
      name: t('Open View'),
      placeholder: t('Select a view or panel to focus...'),
      provideItems: (search) => {
        const q = (search || '').trim();
        const openSidebar = (panel: string) => {
          useSidebarStore.setState({ activePanel: panel, state: 'expanded', lastActiveState: 'expanded' });
        };
        const views: QuickPickItem[] = [
          { id: 'view-files', label: t('Explorer'), description: t('Primary Side Bar'), leftIcon: 'files', onSelect: () => openSidebar('explorer') },
          { id: 'view-search', label: t('Search'), description: t('Primary Side Bar'), leftIcon: 'search', onSelect: () => openSidebar('search') },
          { id: 'view-git', label: t('Source Control'), description: t('Primary Side Bar'), leftIcon: 'source-control', onSelect: () => openSidebar('git') },
          { id: 'view-extensions', label: t('Extensions'), description: t('Primary Side Bar'), leftIcon: 'extensions', onSelect: () => openSidebar('extensions') },
          { id: 'view-outline', label: t('Outline'), description: t('Primary Side Bar'), leftIcon: 'symbol-structure', onSelect: () => openSidebar('outline') },
          { id: 'view-terminal', label: t('Terminal'), description: t('Panel'), leftIcon: 'terminal', onSelect: () => useTermisStore.getState().openTermis('terminal') },
          { id: 'view-problems', label: t('Problems'), description: t('Panel'), leftIcon: 'warning', onSelect: () => useTermisStore.getState().openTermis('problems' as any) },
          { id: 'view-output', label: t('Output'), description: t('Panel'), leftIcon: 'output', onSelect: () => useTermisStore.getState().openTermis('output' as any) },
          {
            id: 'view-settings',
            label: t('Settings'),
            description: t('Editor Tab'),
            leftIcon: 'settings',
            shortcut: 'Ctrl+,',
            onSelect: () => void commands.executeCommand('workbench.action.openSettings'),
          },
          {
            id: 'view-keybindings',
            label: t('Keyboard Shortcuts'),
            description: t('Editor Tab'),
            leftIcon: 'keyboard',
            shortcut: 'Ctrl+K Ctrl+S',
            onSelect: () => void commands.executeCommand('workbench.action.openGlobalKeybindings'),
          },
        ];
        if (!q) return views;
        return views
          .map((item) => ({ item, score: fuzzyScore(q, `${item.label} ${item.description || ''}`) }))
          .filter((x) => x.score >= 0)
          .sort((a, b) => b.score - a.score)
          .map((x) => x.item);
      },
    });

    // 10. "task " — Run Task (package.json scripts & .mscode/tasks.json)
    registerProvider({
      prefix: 'task ',
      name: t('Run Task'),
      placeholder: t('Select a workspace task or npm script to run...'),
      provideItems: async (search) => {
        const q = (search || '').trim();
        const root = useExplorerStore.getState().workspacePath;
        const tasks: Array<{ name: string; command: string; source: string }> = [];

        if (root) {
          try {
            const pkgRaw = await fs.readFile(`${root.replace(/\/+$/, '')}/package.json`);
            const pkg = JSON.parse(pkgRaw);
            if (pkg?.scripts && typeof pkg.scripts === 'object') {
              for (const [k, v] of Object.entries(pkg.scripts)) {
                tasks.push({ name: `npm: ${k}`, command: `npm run ${k}`, source: String(v) });
              }
            }
          } catch {
            /* no package.json */
          }
          try {
            const tasksRaw = await fs.readFile(`${root.replace(/\/+$/, '')}/.mscode/tasks.json`);
            const parsed = JSON.parse(tasksRaw);
            const list = Array.isArray(parsed?.tasks) ? parsed.tasks : [];
            for (const tk of list) {
              if (tk?.label && tk?.command) {
                tasks.push({ name: tk.label, command: tk.command, source: 'tasks.json' });
              }
            }
          } catch {
            /* no tasks.json */
          }
        }

        const matched = tasks
          .map((tk) => ({ tk, score: q ? fuzzyScore(q, `${tk.name} ${tk.command}`) : 1 }))
          .filter((x) => x.score >= 0)
          .sort((a, b) => b.score - a.score);

        if (matched.length === 0) {
          return [
            {
              id: 'task-run-cmd',
              label: t('Configure / Run Tasks'),
              description: t('Open Tasks picker'),
              leftIcon: 'play',
              onSelect: () => {
                if (commands.hasCommand('workbench.action.tasks.runTask')) {
                  void commands.executeCommand('workbench.action.tasks.runTask');
                }
              },
            },
          ];
        }

        return matched.map(({ tk }, idx) => ({
          id: `task-${idx}-${tk.name}`,
          label: tk.name,
          description: tk.source,
          leftIcon: 'play',
          onSelect: () => {
            useTermisStore.getState().openTermis('terminal');
            window.dispatchEvent(new CustomEvent('ms-run-terminal-command', { detail: { command: tk.command } }));
          },
        }));
      },
    });

    // 11. "ext " — Manage Extensions (exact VS Code prefix)
    registerProvider({
      prefix: 'ext ',
      name: t('Extensions'),
      placeholder: t('Filter installed extensions...'),
      provideItems: (search) => {
        const q = (search || '').trim();
        const { allExtensions, records, enable, disable } = useExtensionStore.getState();
        const installed = allExtensions.filter(
          (e) =>
            Boolean(records[e.id]) &&
            !(e.isBuiltIn && Array.isArray(e.contributes?.localizations) && e.contributes.localizations.length > 0),
        );
        const items: QuickPickItem[] = installed
          .map((ext) => ({
            ext,
            score: q ? fuzzyScore(q, `${ext.name} ${ext.id} ${ext.publisher || ''}`) : 1,
          }))
          .filter((x) => x.score >= 0)
          .sort((a, b) => b.score - a.score)
          .map(({ ext }) => {
            const rec = records[ext.id];
            const isEnabled =
              rec?.state === 'installed-enabled' || rec?.state === 'installed-dev';
            return {
              id: `ext-${ext.id}`,
              label: ext.name || ext.id,
              inlineDetail: `v${ext.version || '1.0.0'}`,
              description: isEnabled ? t('Enabled · Click to disable') : t('Disabled · Click to enable'),
              leftIcon: 'extensions',
              onSelect: () => {
                void (isEnabled ? disable(ext.id) : enable(ext.id));
              },
            };
          });

        items.push({
          id: 'ext-browse',
          label: q ? t('Search Extensions Marketplace for "{0}"', q) : t('Open Extensions View'),
          leftIcon: 'search',
          onSelect: () => {
            useSidebarStore.setState({ activePanel: 'extensions', state: 'expanded', lastActiveState: 'expanded' });
            if (q) useExtensionStore.getState().setFilter({ query: q });
          },
        });
        return items;
      },
    });

    // 12. "term " — Switch / Create Terminal (exact VS Code prefix)
    registerProvider({
      prefix: 'term ',
      name: t('Terminals'),
      placeholder: t('Select a terminal session or create a new one...'),
      provideItems: (search) => {
        const q = (search || '').trim();
        const { instances, activeId, setActive, createInstance } = useTerminalStore.getState();
        const items: QuickPickItem[] = instances
          .filter((inst) => !q || fuzzyScore(q, `${inst.title} ${inst.shell}`) >= 0)
          .map((inst) => ({
            id: `term-${inst.id}`,
            label: inst.title || t('Terminal ({0})', inst.shell),
            inlineDetail: inst.id === activeId ? t('active') : inst.status,
            description: inst.workingDir || inst.shell,
            leftIcon: 'terminal',
            onSelect: () => {
              setActive(inst.id);
              useTermisStore.getState().openTermis('terminal');
            },
          }));
        items.push({
          id: 'term-new',
          label: t('Create New Terminal'),
          leftIcon: 'add',
          onSelect: () => {
            const root = useExplorerStore.getState().workspacePath || '/';
            const id = createInstance({ workingDir: root });
            setActive(id);
            useTermisStore.getState().openTermis('terminal');
          },
        });
        return items;
      },
    });

    // 13. "?" — Interactive Help (exact VS Code prefix)
    registerProvider({
      prefix: '?',
      name: t('Help'),
      placeholder: t('Available Command Palette prefixes...'),
      provideItems: () => buildHelpItems(),
    });

    const allPrefixes = ['', '/', '>', ':', '@', '#', '%', 'edt ', 'view ', 'task ', 'ext ', 'term ', '?'];
    return () => {
      for (const p of allPrefixes) unregisterProvider(p);
    };
  }, [localeKey]);
}
