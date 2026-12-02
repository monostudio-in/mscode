// src/features/settings/SettingsView.tsx
// High-performance virtualized Settings panel with pre-indexed search and deferred filtering.
import React, {
  useState,
  useMemo,
  memo,
  useEffect,
  useRef,
  useCallback,
  useDeferredValue,
  useLayoutEffect,
} from 'react';
import { ClearDataModal } from '@/features/termis/components/terminal/components/ClearDataModal';
import {
  configRegistry,
  type SettingDefinition,
} from '@/core/extensionAPI/registry/configurationRegistry';
import { SettingItem } from './components/SettingItem';
import { InputBox, InputAction } from '@/ui/components/InputBox/InputBox';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { useMenuStore } from '@/store/menuStore';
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

const OVERSCAN_PX = 480;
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
  const extraLines = Math.min(8, Math.ceil(desc.length / charsPerLine));
  const hasNote = s.supportNote ? 18 : 0;
  if (s.id === 'analytics.storageManagement') {
    return 330 + extraLines * 19;
  }
  if (s.id === 'workbench.theme') {
    return 310 + extraLines * 19;
  }
  if (s.id === 'workbench.topBar.actions') {
    return 290 + extraLines * 19;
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
    return 72 + liveBonus + Math.max(0, extraLines - 1) * 19 + hasNote;
  }
  if (s.type === 'image_select_option' || s.type === 'image_select') {
    return 264 + liveBonus + extraLines * 19 + hasNote;
  }
  if (s.type === 'select') {
    return 112 + liveBonus + extraLines * 19 + hasNote;
  }
  return 98 + liveBonus + extraLines * 19 + hasNote;
}

function flattenGroupTree(
  root: Record<string, SettingGroup>,
  viewportWidth: number,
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

    if (name !== '') {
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
    const h = el.offsetHeight;
    if (h > 0) onMeasure(rowKey, h);

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const nextH = el.offsetHeight;
      if (nextH > 0) onMeasure(rowKey, nextH);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [rowKey, onMeasure]);

  return <div ref={ref}>{children}</div>;
});

export const SettingsView: React.FC = memo(() => {
  const [searchQuery, setSearchQuery] = useState('');
  const deferredQuery = useDeferredValue(searchQuery);
  const [clearDataTarget, setClearDataTarget] = useState<'native' | 'proot' | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const { openMenu } = useMenuStore();
  const localeKey = useLocale();
  const extRecords = useExtensionStore((state) => state.records);
  const activeScope = useSettingsStore((state) => state.activeScope);
  const setActiveScope = useSettingsStore((state) => state.setActiveScope);
  const workspaceOverridesCount = useSettingsStore(
    (state) => Object.keys(state.workspaceOverrides).length,
  );
  const workspacePath = useExplorerStore((state) => state.workspacePath);
  const workspaceName = useExplorerStore((state) => state.workspaceName);

  const scrollRef = useRef<HTMLDivElement>(null);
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

  // Listen to external commands (like from Git panel) to update search query
  useEffect(() => {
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
    };
    document.addEventListener('ms-settings-button', handleSettingsButton);
    return () => {
      document.removeEventListener('ms-settings-search', handleExternalSearch);
      document.removeEventListener('ms-settings-button', handleSettingsButton);
      if (measureRafRef.current !== null) cancelAnimationFrame(measureRafRef.current);
      if (highlightTimerRef.current !== null) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  // Track scroll container dimensions
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
      if (el.clientWidth > 0) setViewportWidth(el.clientWidth);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Pre-index all settings ONCE per extension-set or locale change (< 1ms)
  const indexedSettings = useMemo<IndexedSetting[]>(() => {
    void extRecords;
    void localeKey;
    const all = configRegistry.getAllSettings();
    return all.map((def) => {
      const idLower = (def.id || '').toLowerCase();
      const tagsLower = (def.tags ?? []).map((tag) => tag.toLowerCase());
      const title = def.title || '';
      const category = def.category || '';
      const subCategory = def.subCategory || '';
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
      };
    });
  }, [extRecords, localeKey]);

  // Fast O(N) filtering + flattening using deferredQuery so input stays 60fps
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

    return flattenGroupTree(root, viewportWidth);
  }, [deferredQuery, indexedSettings, viewportWidth]);

  // Reset scroll to top when filter changes (unless jumping to a linked setting)
  useEffect(() => {
    if (pendingJumpIdRef.current) return;
    pendingScrollDeltaRef.current = 0;
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
    setScrollTop(0);
  }, [deferredQuery]);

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

  // Anchor scrollTop when offscreen rows above viewport change height significantly
  useLayoutEffect(() => {
    const delta = pendingScrollDeltaRef.current;
    pendingScrollDeltaRef.current = 0;
    if (Math.abs(delta) > 3 && scrollRef.current) {
      const nextTop = Math.max(0, scrollRef.current.scrollTop + delta);
      scrollRef.current.scrollTop = nextTop;
      setScrollTop(nextTop);
    }
  }, [offsets]);

  const handleRowMeasure = useCallback((key: string, height: number) => {
    const prev = heightsRef.current.get(key);
    if (prev !== undefined && Math.abs(prev - height) <= 1) return;

    const idx = rowIndexByKeyRef.current.get(key);
    const row = idx !== undefined ? rowsRef.current[idx] : undefined;
    const oldHeight = prev ?? row?.estimatedHeight ?? height;
    const rowTop = idx !== undefined ? offsetsRef.current[idx] : undefined;
    const curScrollTop = scrollRef.current?.scrollTop ?? 0;
    if (rowTop !== undefined && curScrollTop > 4 && rowTop + oldHeight <= curScrollTop + 2) {
      pendingScrollDeltaRef.current += height - oldHeight;
    }

    heightsRef.current.set(key, height);
    if (measureRafRef.current === null) {
      measureRafRef.current = requestAnimationFrame(() => {
        measureRafRef.current = null;
        setMeasureVersion((v) => v + 1);
      });
    }
  }, []);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    setScrollTop(e.currentTarget.scrollTop);
  }, []);

  // Scroll to a setting by ID (used by `#setting.id#` inline links)
  const scrollToSettingId = useCallback(
    (targetId: string) => {
      const idx = idToIndex.get(targetId);
      if (idx === undefined) {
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
    [idToIndex, offsets, searchQuery, viewportHeight],
  );

  // Fulfill deferred jump after clearing search query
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
      const applyFilter = (filterText: string) => {
        const cleaned = searchQuery
          .replace(/@(ext|lang|id|exp|tag|not-available):?/gi, '')
          .trim();
        setSearchQuery(`${filterText} ${cleaned}`.trim());
      };

      openMenu('settings/filter', e.clientX, e.clientY + 15, [
        { id: 'ext', label: t('Extension ID...'), onClick: () => applyFilter('@ext:') },
        { id: 'sid', label: t('Setting ID...'), onClick: () => applyFilter('@id:') },
        { id: 'exp', label: t('Experimental'), onClick: () => applyFilter('@exp') },
        { id: 'na', label: t('Not Available (Mono)'), onClick: () => applyFilter('@not-available') },
      ]);
    },
    [openMenu, searchQuery],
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
      <div className="ms-settings-root">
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
              onClick={() => setActiveScope('user')}
            >
              {t('User')}
            </button>
            {workspacePath && (
              <button
                type="button"
                role="tab"
                aria-selected={activeScope === 'workspace'}
                className={`ms-settings-scope-tab${activeScope === 'workspace' ? ' active' : ''}`}
                onClick={() => setActiveScope('workspace')}
                title={t('Workspace overrides stored in {0}/.mscode/settings.json', workspaceName || 'project')}
              >
                {workspaceOverridesCount > 0 ? t('Workspace ({0})', workspaceOverridesCount) : t('Workspace')}
              </button>
            )}
          </div>
          {workspacePath && (
            <button
              type="button"
              className="ms-settings-scope-json-btn"
              onClick={() => {
                void commands.executeCommand('workbench.action.openWorkspaceSettingsFile');
              }}
              title={t('Open .mscode/settings.json')}
            >
              <Icon name="json" size={13} />
              <span>.mscode/settings.json</span>
            </button>
          )}
        </div>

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

        <div ref={scrollRef} className="ms-settings-scroll" onScroll={handleScroll}>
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
                        <SettingItem
                          setting={row.setting}
                          highlighted={highlightedId === row.setting.id}
                          onLinkClick={scrollToSettingId}
                        />
                      </div>
                    )}
                  </MeasuredRow>
                ))}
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