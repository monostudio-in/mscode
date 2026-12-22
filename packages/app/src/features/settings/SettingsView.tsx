// src/features/settings/SettingsView.tsx
// High-performance virtualized Settings panel with pre-indexed search, deferred filtering,
// and optional Secondary Menu (page-by-page) navigation.
import React, {
  useState,
  useMemo,
  memo,
  useEffect,
  useRef,
  useCallback,
  useDeferredValue,
  useLayoutEffect,
  useSyncExternalStore,
} from 'react';
import { haptic } from '@mono/editor';
import { ClearDataModal } from '@/features/termis/components/terminal/components/ClearDataModal';
import { NativeTerminal } from '@/features/termis/components/terminal/core/TerminalProcess';
import { clearSessionOverrides, listSessionOverrides } from '@/core/extensionAPI/modules/terminalSwitch';
import { useNotificationStore } from '@/store/notificationStore';
import { useOutputStore } from '@/features/termis/components/output/store/outputStore';
import {
  configRegistry,
  type SettingDefinition,
} from '@/core/extensionAPI/registry/configurationRegistry';
import { SettingItem, notifySettingsScrolled } from './components/SettingItem';
import { InputBox, InputAction } from '@/ui/components/InputBox/InputBox';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { Button } from '@/ui/components/Button/Button';
import { lspProcessManager } from '@/features/lsp/LspProcessManager';
import { lspMockProcessManager } from '@/features/lsp/LspMockProcessManager';
import { isLspMasterEnabled } from '@/core/services/lsp/lspPolicy';
import { PanelErrorBoundary } from '@/ui/components/ErrorBoundary/ErrorBoundary';
import { rectToMenuAnchor, useMenuStore } from '@/store/menuStore';
import { useBackButtonStore } from '@/store/backButtonStore';
import { useTabStore } from '@/store/tabStore';
import { useExtensionStore } from '@/features/extensions/store/extensionStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useExplorerStore } from '@/features/explorer/store/exploreStore';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { t, tn, useLocale } from '@/core/l10n';
import './SettingView.css';

function translateBreadcrumb(breadcrumb: string): string {
  if (!breadcrumb) return '';
  return breadcrumb
    .split(' › ')
    .map((part) => t(part))
    .join(' › ');
}

function getCategoryIconName(category: string): string {
  const lower = category.toLowerCase();
  if (lower.includes('editor') || lower.includes('common')) return 'edit';
  if (lower.includes('workbench')) return 'layout';
  if (lower.includes('terminal')) return 'terminal';
  if (lower.includes('lsp') || lower.includes('language')) return 'code';
  if (lower.includes('git')) return 'git-branch';
  if (lower.includes('analytic') || lower.includes('storage')) return 'graph';
  if (lower.includes('browser')) return 'globe';
  if (lower.includes('ext')) return 'extensions';
  return 'settings';
}

interface SettingGroup {
  settings: SettingDefinition[];
  subGroups: Record<string, SettingGroup>;
}

interface IndexedSetting {
  def: SettingDefinition;
  idLower: string;
  tagsLower: string[];
  hasExtensionTag: boolean;
  haystack: string;
  category: string;
  topSubCategory: string;
}

interface CategoryMenuNode {
  name: string;
  icon: string;
  count: number;
  subCategories: { name: string; count: number }[];
}

type FlatRow =
  | {
      kind: 'header';
      key: string;
      name: string;
      depth: number;
      breadcrumb: string;
      estimatedHeight: number;
    }
  | {
      kind: 'setting';
      key: string;
      setting: SettingDefinition;
      depth: number;
      breadcrumb: string;
      estimatedHeight: number;
    };

const OVERSCAN_PX = 960;
const BOTTOM_PAD_PX = 100;

const SUGGEST_LIVE_DEMO_IDS = new Set([
  'editor.quickSuggestions',
  'editor.suggest.mode',
  'editor.suggest.docs',
  'editor.suggestFontSize',
  'editor.suggestLineHeight',
  'editor.suggest.preview',
  'editor.suggest.showIcons',
  'editor.suggest.showStatusBar',
  'editor.snippetSuggestions',
  'editor.inlineSuggest.enabled',
  'editor.inlineSuggest.italic',
]);

const TALL_LIVE_PREVIEW_IDS = new Set([
  'editor.fontSize',
  'editor.fontFamily',
  'editor.lineHeight',
  'editor.stickyScroll.maxLineCount',
  'editor.scrollbar.verticalMinLines',
  'terminal.integrated.fontSize',
]);

const MEDIUM_LIVE_PREVIEW_IDS = new Set([
  'editor.tabSize',
  'editor.wordWrapColumn',
  'editor.rulers',
  'editor.lineNumbersMinChars',
  'editor.minimap.width',
  'editor.errorLens.maxLength',
  'editor.cursorSurroundingLines',
  'editor.scrollbar.verticalThumbHeight',
  'editor.scrollbar.verticalScrollbarSize',
  'editor.scrollbar.horizontalScrollbarSize',
  'editor.cursorWidth',
  'terminal.integrated.cursorWidth',
  'editor.inlayHints.enabled',
  'editor.inlayHints.fontSize',
  'editor.inlayHints.fontFamily',
  'editor.inlayHints.padding',
  'editor.codeLens',
  'editor.codeLensFontSize',
]);

function estimateSettingHeight(s: SettingDefinition, viewportWidth = 720): number {
  const desc = s.markdownDescription || s.description || '';
  const charsPerLine = Math.max(30, Math.floor((Math.max(260, viewportWidth) - 52) / 7.5));
  const explicitLines = desc ? desc.split('\n').reduce((acc, line) => acc + Math.max(1, Math.ceil(line.length / charsPerLine)), 0) : 0;
  const codeBlockMatches = desc.match(/```/g);
  const codeBlockPad = codeBlockMatches ? Math.ceil(codeBlockMatches.length / 2) * 28 : 0;
  const extraLines = Math.min(28, explicitLines);
  const hasNote = s.supportNote ? 18 : 0;
  if (s.id === 'analytics.storageManagement') {
    return 330 + extraLines * 19 + codeBlockPad;
  }
  if (s.id === 'git.authorIdentity') {
    return 185 + extraLines * 19 + codeBlockPad;
  }
  if (s.id === 'workbench.theme') {
    return 310 + extraLines * 19 + codeBlockPad;
  }
  if (s.id === 'workbench.topBar.actions') {
    return 290 + extraLines * 19 + codeBlockPad;
  }
  const suggestDemoBonus = viewportWidth >= 560 ? 185 : 255;
  const liveBonus = SUGGEST_LIVE_DEMO_IDS.has(s.id)
    ? suggestDemoBonus
    : TALL_LIVE_PREVIEW_IDS.has(s.id)
      ? 128
      : MEDIUM_LIVE_PREVIEW_IDS.has(s.id)
        ? 102
        : 0;
  if (s.type === 'boolean') {
    return 72 + liveBonus + Math.max(0, extraLines - 1) * 19 + codeBlockPad + hasNote;
  }
  if (s.type === 'image_select_option' || s.type === 'image_select') {
    return 264 + liveBonus + extraLines * 19 + codeBlockPad + hasNote;
  }
  if (s.type === 'select') {
    return 112 + liveBonus + extraLines * 19 + codeBlockPad + hasNote;
  }
  return 98 + liveBonus + extraLines * 19 + codeBlockPad + hasNote;
}

function flattenGroupTree(
  root: Record<string, SettingGroup>,
  viewportWidth: number,
  skipTopHeader = false,
): {
  rows: FlatRow[];
  idToIndex: Map<string, number>;
  settingCount: number;
} {
  const rows: FlatRow[] = [];
  const idToIndex = new Map<string, number>();
  let settingCount = 0;

  const visit = (name: string, group: SettingGroup, depth: number, parentPath: string) => {
    const breadcrumb = name
      ? parentPath
        ? `${parentPath} › ${name}`
        : name
      : parentPath;

    if (name !== '' && !(skipTopHeader && depth === 0)) {
      rows.push({
        kind: 'header',
        key: `hdr:${depth}:${breadcrumb}`,
        name,
        depth,
        breadcrumb,
        estimatedHeight: depth === 0 ? 44 : 34,
      });
    }

    for (const s of group.settings) {
      idToIndex.set(s.id, rows.length);
      settingCount++;
      rows.push({
        kind: 'setting',
        key: `set:${s.id}`,
        setting: s,
        depth,
        breadcrumb,
        estimatedHeight: estimateSettingHeight(s, viewportWidth),
      });
    }

    for (const [subName, subGroup] of Object.entries(group.subGroups)) {
      visit(subName, subGroup, depth + 1, breadcrumb);
    }
  };

  for (const [catName, group] of Object.entries(root)) {
    visit(catName, group, 0, '');
  }

  return { rows, idToIndex, settingCount };
}

/** Binary search for the last index whose offset <= targetPx. */
function findStartIndex(offsets: number[], targetPx: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (offsets[mid]! <= targetPx) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

interface MeasuredRowProps {
  rowKey: string;
  onMeasure: (key: string, height: number) => void;
  children: React.ReactNode;
}

const MeasuredRow: React.FC<MeasuredRowProps> = memo(({ rowKey, onMeasure, children }) => {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const h = el.offsetHeight;
    if (h > 0 && el.isConnected) onMeasure(rowKey, h);

    if (typeof ResizeObserver === 'undefined') {
      return () => {
        alive = false;
      };
    }
    const ro = new ResizeObserver(() => {
      if (!alive || !el.isConnected) return;
      const nextH = el.offsetHeight;
      if (nextH > 0) onMeasure(rowKey, nextH);
    });
    ro.observe(el);
    return () => {
      alive = false;
      ro.disconnect();
    };
  }, [rowKey, onMeasure]);

  return <div ref={ref}>{children}</div>;
});

interface SettingsViewProps {
  tabId?: string;
}

export const SettingsView: React.FC<SettingsViewProps> = memo(({ tabId }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const deferredQuery = useDeferredValue(searchQuery);
  const [clearDataTarget, setClearDataTarget] = useState<'native' | 'proot' | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [selectedSubCategory, setSelectedSubCategory] = useState<string | null>(null);

  const isTabActive = useTabStore((s) => !tabId || s.activeTabId === tabId);
  const { openMenu } = useMenuStore();
  const localeKey = useLocale();
  const extRecords = useExtensionStore((state) => state.records);
  const configVersion = useSyncExternalStore(
    (cb) => configRegistry.subscribe(cb),
    () => configRegistry.getVersion(),
  );
  const activeScope = useSettingsStore((state) => state.activeScope);
  const setActiveScope = useSettingsStore((state) => state.setActiveScope);
  const updateSetting = useSettingsStore((state) => state.updateSetting);
  const rawLayout = useSettingsStore((state) => state.settings['workbench.settings.layout']);
  const lspMasterEnabled = useSettingsStore((state) => isLspMasterEnabled(state.settings));
  const settingsLayout: 'all' | 'paginated' = rawLayout === 'all' ? 'all' : 'paginated';

  const workspaceOverridesCount = useSettingsStore(
    (state) => Object.keys(state.workspaceOverrides).length,
  );
  const workspacePath = useExplorerStore((state) => state.workspacePath);
  const workspaceName = useExplorerStore((state) => state.workspaceName);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const isMountedRef = useRef(true);
  const [rootWidth, setRootWidth] = useState(720);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);
  const [viewportWidth, setViewportWidth] = useState(720);
  const heightsRef = useRef<Map<string, number>>(new Map());
  const [measureVersion, setMeasureVersion] = useState(0);
  const measureRafRef = useRef<number | null>(null);
  const pendingJumpIdRef = useRef<string | null>(null);
  const pendingScrollDeltaRef = useRef<number>(0);
  const offsetsRef = useRef<number[]>([]);
  const rowsRef = useRef<FlatRow[]>([]);
  const rowIndexByKeyRef = useRef<Map<string, number>>(new Map());
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Track root container width so split vs mobile menu switches reliably
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    let alive = true;
    const updateRoot = () => {
      if (!alive || !el.isConnected) return;
      if (el.clientWidth > 0) setRootWidth(el.clientWidth);
    };
    updateRoot();
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        alive = false;
      };
    }
    const ro = new ResizeObserver(updateRoot);
    ro.observe(el);
    return () => {
      alive = false;
      ro.disconnect();
    };
  }, []);

  // Listen to external commands (like from Git panel) to update search query
  useEffect(() => {
    isMountedRef.current = true;
    const handleExternalSearch = (e: Event) => {
      const customEvent = e as CustomEvent<string>;
      if (customEvent.detail) {
        setSearchQuery(customEvent.detail);
      }
    };
    document.addEventListener('ms-settings-search', handleExternalSearch);
    const handleSettingsButton = (e: Event) => {
      const action = (e as CustomEvent).detail?.action as string | undefined;
      if (action === 'terminal.clearData.proot') setClearDataTarget('proot');
      if (action === 'terminal.clearData.native') setClearDataTarget('native');
      if (action === 'terminal.alpine.checkForUpdates') {
        void import('@/features/termis/components/terminal/proot/alpineUpdateService').then((m) =>
          m.checkForAlpineUpdate({ force: true, silent: false }),
        );
      }
      if (action === 'terminal.security.clearSessionPermissions') {
        void import('@/core/security/terminalCommandPermissionStore').then((m) => {
          const cleared = m.clearSessionPermissions();
          useNotificationStore.getState().addNotification({
            type: 'info',
            title: 'Terminal Session Permissions Cleared',
            source: 'Terminal Security',
            message:
              cleared > 0
                ? `Cleared ${cleared} session command permission approval(s).`
                : 'No session command permissions were active.',
          });
        });
      }
      if (action === 'git.virtualGit.storageCleanup') {
        void import('@/features/git/store/virtualGitPromptStore').then((m) =>
          m.useVirtualGitPromptStore.getState().openCleanupModal(),
        );
      }
      if (action === 'git.virtualGit.migrateWorkspace') {
        commands.executeCommand('git.migrateToVirtualGit');
      }
      if (action === 'terminal.resetFallbacks') {
        void (async () => {
          try {
            const sessionCount = listSessionOverrides().length;
            clearSessionOverrides();
            const res = await NativeTerminal.resetRuntimeOverrides?.();
            const runtimeCount = res?.clearedCount ?? 0;
            const total = runtimeCount + sessionCount;
            useNotificationStore.getState().addNotification({
              type: 'info',
              title: 'Runtime fallbacks reset',
              source: 'Terminal',
              message: total > 0
                ? `Cleared ${runtimeCount} runtime Alpine override(s) and ${sessionCount} per-extension session override(s).`
                : 'No active Alpine or per-extension terminal overrides were saved.',
            });
          } catch (err: any) {
            useNotificationStore.getState().addNotification({
              type: 'error',
              title: 'Reset fallbacks failed',
              source: 'Terminal',
              message: String(err?.message || err),
            });
          }
        })();
      }
      if (action === 'terminal.runDoctor') {
        void (async () => {
          const channel = 'Toolchain Doctor';
          const outStore = useOutputStore.getState();
          outStore.createChannel(channel);
          outStore.setActiveChannel?.(channel);
          outStore.appendLog(channel, 'Running 4-step Native Toolchain Doctor across all tiers…\n');
          try {
            const res = await NativeTerminal.runToolchainDoctor?.({ toolchain: 'all' });
            const reports = Array.isArray(res?.reports) ? res.reports : [];
            let healthyCount = 0;
            for (const r of reports) {
              if (r?.healthy) healthyCount++;
              outStore.appendLog(
                channel,
                `\n=== ${r?.toolchain} [${r?.healthy ? 'PASS' : r?.failureCode}] ===\n${r?.summary || ''}\n`,
              );
              if (r?.forensicCapture?.readelfDynamic) {
                outStore.appendLog(channel, `readelf -d:\n${r.forensicCapture.readelfDynamic}\n`);
              }
              if (r?.forensicCapture?.ldDebugLibs) {
                outStore.appendLog(channel, `LD_DEBUG=libs:\n${r.forensicCapture.ldDebugLibs}\n`);
              }
              if (Array.isArray(r?.steps)) {
                for (const s of r.steps) {
                  outStore.appendLog(channel, `  [${s.passed ? 'OK' : 'FAIL'}] ${s.name} (exit=${s.exitCode})\n`);
                }
              }
            }
            useNotificationStore.getState().addNotification({
              type: healthyCount === reports.length ? 'info' : 'warning',
              title: 'Toolchain Doctor finished',
              source: 'Terminal',
              message: `${healthyCount}/${reports.length} toolchains healthy. See Output → Toolchain Doctor for full 4-step diagnostics.`,
            });
          } catch (err: any) {
            outStore.appendLog(channel, `[ERROR] ${err?.message || err}\n`);
            useNotificationStore.getState().addNotification({
              type: 'error',
              title: 'Toolchain Doctor failed',
              source: 'Terminal',
              message: String(err?.message || err),
            });
          }
        })();
      }
      const builtinButtonActions = new Set([
        'terminal.clearData.proot',
        'terminal.clearData.native',
        'terminal.alpine.checkForUpdates',
        'terminal.security.clearSessionPermissions',
        'git.virtualGit.storageCleanup',
        'git.virtualGit.migrateWorkspace',
        'terminal.resetFallbacks',
        'terminal.runDoctor',
      ]);
      if (action && !builtinButtonActions.has(action) && commands.hasCommand(action)) {
        void commands.executeCommand(action);
      }
    };
    document.addEventListener('ms-settings-button', handleSettingsButton);
    return () => {
      isMountedRef.current = false;
      document.removeEventListener('ms-settings-search', handleExternalSearch);
      document.removeEventListener('ms-settings-button', handleSettingsButton);
      if (measureRafRef.current !== null) {
        cancelAnimationFrame(measureRafRef.current);
        measureRafRef.current = null;
      }
      if (highlightTimerRef.current !== null) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
    };
  }, []);

  // Pre-index all settings ONCE per extension-set, registry mutation, or locale change (< 1ms)
  const indexedSettings = useMemo<IndexedSetting[]>(() => {
    void extRecords;
    void localeKey;
    void configVersion;
    const all = configRegistry.getAllSettings();
    return all.map((def) => {
      const idLower = (def.id || '').toLowerCase();
      const tagsLower = (def.tags ?? []).map((tag) => tag.toLowerCase());
      const title = def.title || '';
      const category = def.category || 'General';
      const subCategory = def.subCategory || '';
      const topSubCategory = subCategory ? subCategory.split('>')[0]!.trim() : 'General';
      const desc = def.description || '';
      const mdDesc = def.markdownDescription || '';
      const haystack = [
        title,
        t(title),
        category,
        t(category),
        subCategory,
        t(subCategory),
        def.id || '',
        desc,
        t(desc),
        mdDesc,
        t(mdDesc),
        def.supportStatus || '',
      ]
        .join('\n')
        .toLowerCase();
      return {
        def,
        idLower,
        tagsLower,
        hasExtensionTag: tagsLower.includes('extension'),
        haystack,
        category,
        topSubCategory,
      };
    });
  }, [extRecords, localeKey, configVersion]);

  // Build hierarchical Category -> Subcategory menu nodes
  const categoryMenu = useMemo<CategoryMenuNode[]>(() => {
    const map = new Map<string, { count: number; subs: Map<string, number> }>();
    for (const item of indexedSettings) {
      let entry = map.get(item.category);
      if (!entry) {
        entry = { count: 0, subs: new Map() };
        map.set(item.category, entry);
      }
      entry.count++;
      entry.subs.set(item.topSubCategory, (entry.subs.get(item.topSubCategory) ?? 0) + 1);
    }
    const result: CategoryMenuNode[] = [];
    for (const [name, entry] of map.entries()) {
      const subCategories = Array.from(entry.subs.entries()).map(([subName, count]) => ({
        name: subName,
        count,
      }));
      result.push({
        name,
        icon: getCategoryIconName(name),
        count: entry.count,
        subCategories,
      });
    }
    return result;
  }, [indexedSettings]);

  const hasSearchQuery = deferredQuery.trim().length > 0;
  const isPaginatedActive = settingsLayout === 'paginated' && !hasSearchQuery;
  const isWideSplit = rootWidth >= 680;
  const effectiveCategory = useMemo(() => {
    if (!isPaginatedActive) return null;
    if (selectedCategory && categoryMenu.some((c) => c.name === selectedCategory)) {
      return selectedCategory;
    }
    return isWideSplit ? (categoryMenu[0]?.name ?? null) : null;
  }, [isPaginatedActive, selectedCategory, categoryMenu, isWideSplit]);

  const activeCategoryNode = useMemo(
    () => (effectiveCategory ? categoryMenu.find((c) => c.name === effectiveCategory) ?? null : null),
    [effectiveCategory, categoryMenu],
  );

  const showMobileCategoryMenu = isPaginatedActive && !isWideSplit && effectiveCategory === null;

  // Android hardware back button: return from mobile paginated settings page to category menu
  useEffect(() => {
    if (!isTabActive || !isPaginatedActive || isWideSplit || effectiveCategory === null) return;
    const handlerId = `settings-page-back-${tabId || 'default'}`;
    useBackButtonStore.getState().push(handlerId, () => {
      haptic('light');
      setSelectedCategory(null);
      setSelectedSubCategory(null);
      return true;
    });
    return () => {
      useBackButtonStore.getState().remove(handlerId);
    };
  }, [isTabActive, isPaginatedActive, isWideSplit, effectiveCategory, tabId]);

  // Cancel any pending measurement RAF when switching back to the mobile category menu
  useEffect(() => {
    if (showMobileCategoryMenu && measureRafRef.current !== null) {
      cancelAnimationFrame(measureRafRef.current);
      measureRafRef.current = null;
    }
  }, [showMobileCategoryMenu]);

  // Track scroll container dimensions (re-runs when page list mounts/unmounts)
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let alive = true;
    const update = () => {
      if (!alive || !el.isConnected) return;
      if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
      if (el.clientWidth > 0) setViewportWidth(el.clientWidth);
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        alive = false;
      };
    }
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      alive = false;
      ro.disconnect();
    };
  }, [showMobileCategoryMenu, isWideSplit, settingsLayout]);

  // Fast O(N) filtering + flattening using deferredQuery and active menu page
  const { rows, idToIndex, settingCount } = useMemo(() => {
    const query = deferredQuery.toLowerCase().trim();
    let filtered = indexedSettings;

    if (query) {
      const tokens = query.split(/\s+/);
      filtered = indexedSettings.filter((item) => {
        const s = item.def;
        for (const token of tokens) {
          if (token.startsWith('@id:')) {
            const val = token.substring(4);
            if (!item.idLower.includes(val)) return false;
          } else if (token.startsWith('@ext:')) {
            const val = token.substring(5);
            const match =
              item.idLower.startsWith(val) ||
              item.tagsLower.includes(val) ||
              (!val && item.hasExtensionTag);
            if (!match) return false;
          } else if (token === '@exp') {
            if (s.experimental !== true) return false;
          } else if (token === '@not-available' || token === '@na') {
            if (s.supportStatus !== 'not-available') return false;
          } else if (token.startsWith('@tag:')) {
            const val = token.substring(5);
            if (!item.tagsLower.some((t) => t.includes(val))) return false;
          } else {
            if (!item.haystack.includes(token)) return false;
          }
        }
        return true;
      });
    } else if (isPaginatedActive && effectiveCategory) {
      filtered = indexedSettings.filter((item) => {
        if (item.category !== effectiveCategory) return false;
        if (selectedSubCategory && item.topSubCategory !== selectedSubCategory) return false;
        return true;
      });
    }

    const root: Record<string, SettingGroup> = {};
    for (const { def: s } of filtered) {
      const cat = s.category || 'General';
      if (!root[cat]) root[cat] = { settings: [], subGroups: {} };

      const path = s.subCategory ? s.subCategory.split('>').map((p) => p.trim()) : [];
      let currentLevel = root[cat];

      for (const part of path) {
        if (!currentLevel.subGroups[part]) {
          currentLevel.subGroups[part] = { settings: [], subGroups: {} };
        }
        currentLevel = currentLevel.subGroups[part];
      }

      currentLevel.settings.push(s);
    }

    return flattenGroupTree(root, viewportWidth, isPaginatedActive && !isWideSplit);
  }, [
    deferredQuery,
    indexedSettings,
    viewportWidth,
    isPaginatedActive,
    effectiveCategory,
    selectedSubCategory,
    isWideSplit,
  ]);

  // Reset scroll to top when filter or selected menu page changes (unless jumping to a linked setting)
  useEffect(() => {
    if (pendingJumpIdRef.current) return;
    pendingScrollDeltaRef.current = 0;
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
    setScrollTop(0);
  }, [deferredQuery, effectiveCategory, selectedSubCategory, settingsLayout]);

  // Keep O(1) lookup refs synced for scroll-anchoring during async row measurement
  const rowIndexByKey = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < rows.length; i++) {
      map.set(rows[i]!.key, i);
    }
    return map;
  }, [rows]);

  // Prefix sum offsets for variable-height virtualization
  const { offsets, totalHeight } = useMemo(() => {
    void measureVersion;
    const heights = heightsRef.current;
    const off = new Array<number>(rows.length);
    let y = 0;
    for (let i = 0; i < rows.length; i++) {
      off[i] = y;
      const row = rows[i]!;
      y += heights.get(row.key) ?? row.estimatedHeight;
    }
    return { offsets: off, totalHeight: y + BOTTOM_PAD_PX };
  }, [rows, measureVersion]);

  useLayoutEffect(() => {
    rowsRef.current = rows;
    rowIndexByKeyRef.current = rowIndexByKey;
    offsetsRef.current = offsets;
  }, [rows, rowIndexByKey, offsets]);

  const lastScrollEventTsRef = useRef<number>(0);

  // Anchor scrollTop when offscreen rows above viewport change height significantly (idle only so active touch scroll never flickers)
  useLayoutEffect(() => {
    const delta = pendingScrollDeltaRef.current;
    pendingScrollDeltaRef.current = 0;
    const isActivelyScrolling = Date.now() - lastScrollEventTsRef.current < 140;
    if (!isActivelyScrolling && Math.abs(delta) > 6 && scrollRef.current) {
      const nextTop = Math.max(0, scrollRef.current.scrollTop + delta);
      scrollRef.current.scrollTop = nextTop;
      setScrollTop(nextTop);
    }
  }, [offsets]);

  const handleRowMeasure = useCallback((key: string, height: number) => {
    if (!isMountedRef.current) return;
    const prev = heightsRef.current.get(key);
    if (prev !== undefined && Math.abs(prev - height) <= 1) return;

    const idx = rowIndexByKeyRef.current.get(key);
    const row = idx !== undefined ? rowsRef.current[idx] : undefined;
    const oldHeight = prev ?? row?.estimatedHeight ?? height;
    const rowTop = idx !== undefined ? offsetsRef.current[idx] : undefined;
    const curScrollTop = scrollRef.current?.scrollTop ?? 0;
    if (rowTop !== undefined && curScrollTop > 4 && rowTop + oldHeight <= curScrollTop - 16) {
      pendingScrollDeltaRef.current += height - oldHeight;
    }

    heightsRef.current.set(key, height);
    if (measureRafRef.current === null) {
      measureRafRef.current = requestAnimationFrame(() => {
        measureRafRef.current = null;
        if (!isMountedRef.current) return;
        setMeasureVersion((v) => v + 1);
      });
    }
  }, []);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    lastScrollEventTsRef.current = Date.now();
    notifySettingsScrolled();
    setScrollTop(e.currentTarget.scrollTop);
  }, []);

  // Scroll to a setting by ID (used by `#setting.id#` inline links)
  const scrollToSettingId = useCallback(
    (targetId: string) => {
      const idx = idToIndex.get(targetId);
      if (idx === undefined) {
        const targetEntry = indexedSettings.find((x) => x.def.id === targetId);
        if (targetEntry && isPaginatedActive) {
          pendingJumpIdRef.current = targetId;
          setSelectedCategory(targetEntry.category);
          setSelectedSubCategory(null);
          return;
        }
        if (searchQuery) {
          pendingJumpIdRef.current = targetId;
          setSearchQuery('');
        }
        return;
      }
      pendingScrollDeltaRef.current = 0;
      const targetOffset = offsets[idx] ?? 0;
      const el = scrollRef.current;
      if (el) {
        const centered = Math.max(0, targetOffset - Math.round(viewportHeight * 0.25));
        el.scrollTop = centered;
        setScrollTop(centered);
      }
      setHighlightedId(targetId);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => setHighlightedId(null), 1500);
    },
    [idToIndex, indexedSettings, isPaginatedActive, offsets, searchQuery, viewportHeight],
  );

  // Fulfill deferred jump after clearing search query or switching menu page
  useEffect(() => {
    const target = pendingJumpIdRef.current;
    if (!target) return;
    const idx = idToIndex.get(target);
    if (idx !== undefined) {
      pendingJumpIdRef.current = null;
      scrollToSettingId(target);
    }
  }, [idToIndex, scrollToSettingId]);

  const handleFilterClick = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      haptic('light');
      const applyFilter = (filterText: string) => {
        const cleaned = searchQuery
          .replace(/@(ext|lang|id|exp|tag|not-available):?/gi, '')
          .trim();
        setSearchQuery(`${filterText} ${cleaned}`.trim());
      };

      const rect = (e.currentTarget as HTMLElement | null)?.getBoundingClientRect?.();
      openMenu(
        'settings/filter',
        rect?.right ?? e.clientX,
        rect?.top ?? e.clientY,
        [
          { id: 'ext', label: t('Extension ID...'), onClick: () => applyFilter('@ext:') },
          { id: 'sid', label: t('Setting ID...'), onClick: () => applyFilter('@id:') },
          { id: 'exp', label: t('Experimental'), onClick: () => applyFilter('@exp') },
          { id: 'na', label: t('Not Available (Mono)'), onClick: () => applyFilter('@not-available') },
        ],
        'top-right',
        { anchorRect: rectToMenuAnchor(rect) },
      );
    },
    [openMenu, searchQuery],
  );

  const handleSelectCategory = useCallback((categoryName: string, subCategoryName: string | null = null) => {
    haptic('light');
    setSelectedCategory(categoryName);
    setSelectedSubCategory(subCategoryName);
  }, []);

  const handleLayoutChange = useCallback(
    (nextLayout: 'all' | 'paginated') => {
      if (nextLayout === settingsLayout) return;
      haptic('light');
      updateSetting('workbench.settings.layout', nextLayout, 'user');
    },
    [settingsLayout, updateSetting],
  );

  // Compute visible slice [startIdx..endIdx]
  let startIdx = 0;
  let endIdx = -1;
  let activeBreadcrumb = '';

  if (rows.length > 0) {
    const firstVisibleIdx = findStartIndex(offsets, Math.max(0, scrollTop + 4));
    activeBreadcrumb = rows[firstVisibleIdx]?.breadcrumb ?? '';

    const minY = Math.max(0, scrollTop - OVERSCAN_PX);
    const maxY = scrollTop + viewportHeight + OVERSCAN_PX;
    startIdx = findStartIndex(offsets, minY);
    endIdx = startIdx;
    const heights = heightsRef.current;
    while (endIdx + 1 < rows.length) {
      const r = rows[endIdx]!;
      const bottom = (offsets[endIdx] ?? 0) + (heights.get(r.key) ?? r.estimatedHeight);
      if (bottom >= maxY) break;
      endIdx++;
    }
  }

  const visibleRows = endIdx >= startIdx ? rows.slice(startIdx, endIdx + 1) : [];
  const topOffset = rows.length > 0 ? (offsets[startIdx] ?? 0) : 0;

  return (
    <>
      <div ref={rootRef} className="ms-settings-root">
        <div className="ms-settings-search-bar">
          <InputBox
            placeholder={t('Search settings...')}
            value={searchQuery}
            onChange={setSearchQuery}
            insideIcons={
              <>
                {searchQuery.length > 0 && (
                  <InputAction
                    icon={<Icon name="close" size={16} />}
                    onClick={() => setSearchQuery('')}
                  />
                )}
                <InputAction
                  icon={<Icon name="filter" size={16} />}
                  onClick={handleFilterClick}
                />
              </>
            }
          />
        </div>

        <div className="ms-settings-scope-bar">
          <div className="ms-settings-scope-tabs" role="tablist" aria-label={t('Settings Scope')}>
            <button
              type="button"
              role="tab"
              aria-selected={activeScope === 'user'}
              className={`ms-settings-scope-tab${activeScope === 'user' ? ' active' : ''}`}
              onClick={() => {
                haptic('light');
                setActiveScope('user');
              }}
            >
              {t('User')}
            </button>
            {workspacePath && (
              <button
                type="button"
                role="tab"
                aria-selected={activeScope === 'workspace'}
                className={`ms-settings-scope-tab${activeScope === 'workspace' ? ' active' : ''}`}
                onClick={() => {
                  haptic('light');
                  setActiveScope('workspace');
                }}
                title={t('Workspace overrides stored in {0}/.mscode/settings.json', workspaceName || 'project')}
              >
                {workspaceOverridesCount > 0 ? t('Workspace ({0})', workspaceOverridesCount) : t('Workspace')}
              </button>
            )}
          </div>

          <div className="ms-settings-scope-actions">
            <div className="ms-settings-layout-switch" role="group" aria-label={t('Settings Page Layout')}>
              <button
                type="button"
                className={`ms-settings-layout-btn${settingsLayout === 'all' ? ' active' : ''}`}
                onClick={() => handleLayoutChange('all')}
                title={t('Single List')}
              >
                <Icon name="list-flat" size={13} />
                <span>{t('All')}</span>
              </button>
              <button
                type="button"
                className={`ms-settings-layout-btn${settingsLayout === 'paginated' ? ' active' : ''}`}
                onClick={() => handleLayoutChange('paginated')}
                title={t('Secondary Menu')}
              >
                <Icon name="list-tree" size={13} />
                <span>{t('Pages')}</span>
              </button>
            </div>

            <button
              type="button"
              className="ms-settings-scope-json-btn"
              onClick={() => {
                haptic('light');
                if (activeScope === 'workspace' && workspacePath) {
                  void commands.executeCommand('workbench.action.openWorkspaceSettingsFile');
                } else {
                  void commands.executeCommand('workbench.action.openSettingsJson');
                }
              }}
              title={
                activeScope === 'workspace' && workspacePath
                  ? t('Open Workspace Settings (JSON)')
                  : t('Open User Settings (JSON)')
              }
            >
              <Icon name="json" size={13} />
              <span>
                {activeScope === 'workspace' && workspacePath
                  ? '.mscode/settings.json'
                  : 'settings.json'}
              </span>
            </button>

            <button
              type="button"
              className="ms-settings-scope-json-btn"
              onClick={() => {
                haptic('light');
                void commands.executeCommand('workbench.action.openRawDefaultSettings');
              }}
              title={t('Open Default Settings (JSON)')}
              aria-label={t('Open Default Settings (JSON)')}
            >
              <Icon name="lock" size={12} />
              <span>{t('Defaults')}</span>
            </button>
          </div>
        </div>

        <div className={`ms-settings-body${isPaginatedActive && isWideSplit ? ' ms-settings-body--split' : ''}`}>
          {/* Wide-screen Left Secondary Navigation Menu */}
          {isPaginatedActive && isWideSplit && (
            <nav className="ms-settings-side-menu" aria-label={t('Settings Categories')}>
              {categoryMenu.map((cat) => {
                const isCatSelected = effectiveCategory === cat.name;
                return (
                  <div key={cat.name} className="ms-settings-side-cat-group">
                    <button
                      type="button"
                      className={`ms-settings-side-cat-btn${isCatSelected && !selectedSubCategory ? ' active' : ''}`}
                      onClick={() => handleSelectCategory(cat.name, null)}
                    >
                      <Icon name={cat.icon} size={15} />
                      <span className="ms-settings-side-cat-label">{t(cat.name)}</span>
                      <span className="ms-settings-side-count">{cat.count}</span>
                    </button>
                    {isCatSelected && cat.subCategories.length > 1 && (
                      <div className="ms-settings-side-subs">
                        <button
                          type="button"
                          className={`ms-settings-side-sub-btn${selectedSubCategory === null ? ' active' : ''}`}
                          onClick={() => handleSelectCategory(cat.name, null)}
                        >
                          <span>{t('All')}</span>
                          <span className="ms-settings-side-count">{cat.count}</span>
                        </button>
                        {cat.subCategories.map((sub) => (
                          <button
                            key={sub.name}
                            type="button"
                            className={`ms-settings-side-sub-btn${selectedSubCategory === sub.name ? ' active' : ''}`}
                            onClick={() => handleSelectCategory(cat.name, sub.name)}
                          >
                            <span className="ms-settings-side-cat-label">{t(sub.name)}</span>
                            <span className="ms-settings-side-count">{sub.count}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>
          )}

          {/* Mobile Categories Landing Menu */}
          {showMobileCategoryMenu ? (
            <div className="ms-settings-menu-screen" role="list" aria-label={t('Settings Categories')}>
              {categoryMenu.map((cat) => {
                const previewSubs = cat.subCategories
                  .slice(0, 3)
                  .map((sub) => t(sub.name))
                  .join(' · ');
                return (
                  <button
                    key={cat.name}
                    type="button"
                    role="listitem"
                    className="ms-settings-menu-card"
                    onClick={() => handleSelectCategory(cat.name, null)}
                  >
                    <span className="ms-settings-menu-icon">
                      <Icon name={cat.icon} size={18} />
                    </span>
                    <span className="ms-settings-menu-info">
                      <span className="ms-settings-menu-title">{t(cat.name)}</span>
                      <span className="ms-settings-menu-subtitle">
                        {previewSubs || t('Settings')}
                      </span>
                    </span>
                    <span className="ms-settings-menu-right">
                      <span>{cat.count}</span>
                      <Icon name="chevron-right" size={16} />
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="ms-settings-pane">
              {/* Mobile Category Page Header + Secondary Sub-menu */}
              {isPaginatedActive && !isWideSplit && activeCategoryNode && (
                <>
                  <div className="ms-settings-page-header">
                    <button
                      type="button"
                      className="ms-settings-back-btn"
                      onClick={() => {
                        haptic('light');
                        setSelectedCategory(null);
                        setSelectedSubCategory(null);
                      }}
                    >
                      <Icon name="arrow-left" size={14} />
                      <span>{t('Menu')}</span>
                    </button>
                    <span className="ms-settings-page-title">{t(activeCategoryNode.name)}</span>
                    <span className="ms-settings-meta-count">
                      {tn('{0} setting', '{0} settings', settingCount)}
                    </span>
                  </div>

                  {activeCategoryNode.subCategories.length > 1 && (
                    <div className="ms-settings-subnav" role="tablist" aria-label={t('Subcategories')}>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={selectedSubCategory === null}
                        className={`ms-settings-subnav-item${selectedSubCategory === null ? ' active' : ''}`}
                        onClick={() => handleSelectCategory(activeCategoryNode.name, null)}
                      >
                        <span>{t('All')}</span>
                        <span className="ms-settings-side-count">{activeCategoryNode.count}</span>
                      </button>
                      {activeCategoryNode.subCategories.map((sub) => (
                        <button
                          key={sub.name}
                          type="button"
                          role="tab"
                          aria-selected={selectedSubCategory === sub.name}
                          className={`ms-settings-subnav-item${selectedSubCategory === sub.name ? ' active' : ''}`}
                          onClick={() => handleSelectCategory(activeCategoryNode.name, sub.name)}
                        >
                          <span>{t(sub.name)}</span>
                          <span className="ms-settings-side-count">{sub.count}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}

              {/* Breadcrumb + Count Row (shown in unified mode, search results, or wide split pane) */}
              {(!isPaginatedActive || isWideSplit) && (
                <div className="ms-settings-meta-row">
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {activeBreadcrumb ? translateBreadcrumb(activeBreadcrumb) : t('Settings')}
                  </span>
                  <span className="ms-settings-meta-count">
                    {deferredQuery.trim()
                      ? tn('{0} setting found', '{0} settings found', settingCount)
                      : tn('{0} setting', '{0} settings', settingCount)}
                  </span>
                </div>
              )}

              <div ref={scrollRef} className="ms-settings-scroll" onScroll={handleScroll}>
                {isPaginatedActive && effectiveCategory === 'Language Features' && (() => {
                  const masterOn = lspMasterEnabled;
                  const realConfigs = (lspProcessManager as any).dynamicConfigs || {};
                  const mockConfigs = (lspMockProcessManager as any).dynamicConfigs || {};
                  const installedLangCount = new Set([
                    ...Object.keys(realConfigs),
                    ...Object.keys(mockConfigs),
                  ]).size;

                  return (
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                        margin: '10px 16px 6px',
                      }}
                    >
                      {!masterOn && (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '10px',
                            padding: '10px 12px',
                            border: '1px solid var(--ms-border-light)',
                            background: 'var(--ms-bg-side)',
                            fontSize: '12px',
                            color: 'var(--ms-text-main)',
                          }}
                        >
                          <span>
                            {t('Language Servers are turned off. Running servers are stopped to save RAM and battery.')}
                          </span>
                          <Button
                            variant="type2"
                            onClick={() => void commands.executeCommand('lsp.enableAll')}
                          >
                            {t('Turn on')}
                          </Button>
                        </div>
                      )}
                      {installedLangCount === 0 && (
                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '8px',
                            padding: '12px',
                            border: '1px solid var(--ms-border-light)',
                            background: 'var(--ms-bg-side)',
                            fontSize: '12.5px',
                            color: 'var(--ms-text-main)',
                          }}
                        >
                          <div style={{ fontWeight: 600 }}>
                            {t('No language servers installed')}
                          </div>
                          <div style={{ color: 'var(--ms-text-faded)' }}>
                            {t('Install a language extension (TypeScript, Python, HTML, CSS, Rust, PHP…) to get IntelliSense and diagnostics.')}
                          </div>
                          <div>
                            <Button
                              variant="type1"
                              onClick={() => void commands.executeCommand('lsp.browseExtensions')}
                            >
                              {t('Browse extensions')}
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
                {rows.length === 0 ? (
                  <div className="ms-settings-empty">
                    {t('No settings match "{0}"', deferredQuery.trim())}
                  </div>
                ) : (
                  <div style={{ height: `${totalHeight}px`, position: 'relative' }}>
                    <div
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        right: 0,
                        transform: `translate3d(0, ${topOffset}px, 0)`,
                      }}
                    >
                      {visibleRows.map((row) => (
                        <MeasuredRow key={row.key} rowKey={row.key} onMeasure={handleRowMeasure}>
                          {row.kind === 'header' ? (
                            <div
                              className={`ms-settings-group-header ${
                                row.depth === 0
                                  ? 'ms-settings-group-header--category'
                                  : 'ms-settings-group-header--sub'
                              }`}
                              style={{
                                paddingInlineStart: `${20 + Math.max(0, row.depth - 1) * 15}px`,
                                fontSize:
                                  row.depth === 0
                                    ? '17px'
                                    : `${Math.max(11, 16 - row.depth * 2)}px`,
                              }}
                            >
                              {t(row.name)}
                            </div>
                          ) : (
                            <div style={{ marginInlineStart: row.depth > 1 ? '15px' : '0' }}>
                              <PanelErrorBoundary inline title={row.setting.title || row.setting.id}>
                                <SettingItem
                                  setting={row.setting}
                                  highlighted={highlightedId === row.setting.id}
                                  onLinkClick={scrollToSettingId}
                                />
                              </PanelErrorBoundary>
                            </div>
                          )}
                        </MeasuredRow>
                      ))}
                    </div>
                  </div>
                )}
                {!deferredQuery.trim() && (
                  <div
                    className="ms-settings-about-footer"
                    style={{
                      marginTop: '18px',
                      padding: '16px 20px 28px',
                      borderTop: '1px solid var(--ms-border-subtle, var(--ms-border-color, rgba(255,255,255,0.08)))',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                      color: 'var(--ms-text-faded, var(--ms-text-muted, #9ca3af))',
                      fontSize: '12px',
                    }}
                  >
                    <strong style={{ color: 'var(--ms-text-main, #e5e7eb)', fontSize: '13px' }}>
                      {t('About')}
                    </strong>
                    <span>MS Code (Mono Studio)</span>
                    <span>{t('Version')}: v1.0.0</span>
                    <span>{t('Developer')}: Mono Studio</span>
                    <button
                      type="button"
                      onClick={() => {
                        void import('@/ui/components/Modal/AboutDialog').then((m) =>
                          m.openThirdPartyNoticesModal(),
                        );
                      }}
                      style={{
                        alignSelf: 'flex-start',
                        marginTop: '6px',
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: '1px solid var(--ms-border-color, rgba(255,255,255,0.16))',
                        background: 'var(--ms-bg-elevated, rgba(255,255,255,0.06))',
                        color: 'var(--ms-text-main, #e5e7eb)',
                        fontSize: '12px',
                        cursor: 'pointer',
                      }}
                    >
                      {t('Open Source Licenses / Third-Party Notices')}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {clearDataTarget && (
        <ClearDataModal
          execType={clearDataTarget}
          isOpen={true}
          onClose={() => setClearDataTarget(null)}
        />
      )}
    </>
  );
});