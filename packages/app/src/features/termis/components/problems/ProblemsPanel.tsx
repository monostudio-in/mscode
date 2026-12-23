// src/features/termis/components/problems/ProblemsPanel.tsx

import React, { useMemo, useState, useCallback, useRef, useEffect } from 'react';
import * as monaco from '@/core/mono';

import {
  useProblemsStore,
  normalizeDiagnosticPath,
  diagnosticPathMatchKey,
  isVirtualInMemoryPath,
  type DiagnosticRelatedInfo,
} from './store/problemsStore';
import { rectToMenuAnchor, useMenuStore, type MenuItem } from '@/store/menuStore';
import { useTabStore } from '@/store/tabStore';
import { useNavigationStore } from '@/store/navigationStore';
import { maybeMinimizeFloatingTermisOnErrorClick } from '../../store/termisStore';

import { Collapsible } from '@/ui/components/Collapsible/Collapsible';
import { FileIcon } from '@/ui/components/FileIcon/DefaultIconTheme';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { InputBox, InputAction } from '@/ui/components/InputBox/InputBox';
import { t, useLocale } from '@/core/l10n';

import './ProblemsPanel.css';

const severityIcon = (s: monaco.MarkerSeverity) => {
  if (s === monaco.MarkerSeverity.Error) {
    return { name: 'error' as const, color: 'var(--ms-problems-error, #f48771)', rank: 0 };
  }
  if (s === monaco.MarkerSeverity.Warning) {
    return { name: 'warning' as const, color: 'var(--ms-problems-warning, #cca700)', rank: 1 };
  }
  if (s === monaco.MarkerSeverity.Info) {
    return { name: 'info' as const, color: 'var(--ms-problems-info, #75beff)', rank: 2 };
  }
  return { name: 'info' as const, color: 'var(--ms-text-faded, #8a8a8a)', rank: 3 };
};

function formatDisplayPath(
  filePath: string,
  workspacePath: string | null,
): { filename: string; dir: string } {
  if (filePath.startsWith('untitled:')) {
    return { filename: filePath.replace(/^untitled:/i, '') || 'Untitled', dir: '' };
  }

  const normalizedFile = normalizeDiagnosticPath(filePath, workspacePath);
  const normalizedWs = workspacePath ? normalizeDiagnosticPath(workspacePath, workspacePath) : '';

  let relative = normalizedFile;
  if (normalizedWs && normalizedFile.toLowerCase().startsWith(normalizedWs.toLowerCase() + '/')) {
    relative = normalizedFile.slice(normalizedWs.length + 1);
  } else {
    relative = normalizedFile.replace(/^\/+/, '');
  }

  const parts = relative.split('/').filter(Boolean);
  const filename = parts.pop() || normalizedFile.split('/').pop() || 'File';
  const dir = parts.join('/');
  return { filename, dir };
}

function getMarkerCode(code: monaco.editor.IMarker['code']): string {
  if (code === undefined || code === null) return '';
  if (typeof code === 'object') return String((code as any).value ?? '');
  return String(code);
}

function getSeverityLabel(s: monaco.MarkerSeverity): string {
  if (s === monaco.MarkerSeverity.Error) return 'Error';
  if (s === monaco.MarkerSeverity.Warning) return 'Warning';
  if (s === monaco.MarkerSeverity.Info) return 'Info';
  return 'Hint';
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for WebViews where navigator.clipboard is restricted
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

interface GroupedProblemEntry {
  filePath: string;
  filename: string;
  dir: string;
  errCount: number;
  warnCount: number;
  infoCount: number;
  markers: monaco.editor.IMarker[];
}

function formatMarkerDiagnosticLines(
  filePath: string,
  marker: monaco.editor.IMarker,
  includeFilePath: boolean,
  indent = '',
): string[] {
  const sev = getSeverityLabel(marker.severity);
  const code = getMarkerCode(marker.code);
  const source = marker.source ? `[${marker.source}] ` : '';
  const codePart = code ? ` [${code}]` : '';
  const loc = includeFilePath
    ? `${filePath}:${marker.startLineNumber}:${marker.startColumn}`
    : `${marker.startLineNumber}:${marker.startColumn}`;
  const lines = [`${indent}[${sev}] ${source}${marker.message}${codePart} (${loc})`];

  const related: DiagnosticRelatedInfo[] = Array.isArray(marker.relatedInformation)
    ? (marker.relatedInformation as DiagnosticRelatedInfo[]).filter(
        (r) => r && typeof r.filePath === 'string' && r.message,
      )
    : [];
  for (const rel of related) {
    const relLoc = includeFilePath
      ? `${rel.filePath}:${rel.startLineNumber}:${rel.startColumn}`
      : `${rel.startLineNumber}:${rel.startColumn}`;
    lines.push(`${indent}  ↳ ${rel.message} (${relLoc})`);
  }
  return lines;
}

function formatFileGroupLogs(group: GroupedProblemEntry, withFileName: boolean): string {
  const lines: string[] = [];
  if (withFileName) {
    const label = group.dir ? `${group.dir}/${group.filename}` : group.filename;
    const header = group.filePath && group.filePath !== label ? `${label} (${group.filePath})` : label;
    lines.push(header);
  }
  const indent = withFileName ? '  ' : '';
  for (const m of group.markers) {
    lines.push(...formatMarkerDiagnosticLines(group.filePath, m, withFileName, indent));
  }
  return lines.join('\n');
}

function formatAllGroupedLogs(groups: GroupedProblemEntry[]): string {
  return groups.map((g) => formatFileGroupLogs(g, true)).join('\n\n');
}

/**
 * Diagnostics panel displaying workspace-wide LSP errors, warnings, infos, and hints
 * grouped by real file paths with accurate click-to-jump navigation.
 */
export const ProblemsPanel: React.FC = () => {
  useLocale();
  const allMarkers = useProblemsStore((s) => s.markers);
  const showErrors = useProblemsStore((s) => s.showErrors);
  const showWarnings = useProblemsStore((s) => s.showWarnings);
  const showInfos = useProblemsStore((s) => s.showInfos);
  const showHints = useProblemsStore((s) => s.showHints);
  const activeFileOnly = useProblemsStore((s) => s.activeFileOnly);
  const toggleErrors = useProblemsStore((s) => s.toggleErrors);
  const toggleWarnings = useProblemsStore((s) => s.toggleWarnings);
  const toggleInfos = useProblemsStore((s) => s.toggleInfos);
  const toggleHints = useProblemsStore((s) => s.toggleHints);
  const toggleActiveFileOnly = useProblemsStore((s) => s.toggleActiveFileOnly);
  const filterText = useProblemsStore((s) => s.filterText);
  const setFilterText = useProblemsStore((s) => s.setFilterText);
  const clearMarkers = useProblemsStore((s) => s.clearMarkers);
  const showExcludeInput = useProblemsStore((s) => s.showExcludeInput);
  const showIncludeInput = useProblemsStore((s) => s.showIncludeInput);
  const toggleExcludeInput = useProblemsStore((s) => s.toggleExcludeInput);
  const toggleIncludeInput = useProblemsStore((s) => s.toggleIncludeInput);
  const excludeFilter = useProblemsStore((s) => s.excludeFilter);
  const setExcludeFilter = useProblemsStore((s) => s.setExcludeFilter);
  const includeFilter = useProblemsStore((s) => s.includeFilter);
  const setIncludeFilter = useProblemsStore((s) => s.setIncludeFilter);
  const getFilteredMarkers = useProblemsStore((s) => s.getFilteredMarkers);

  const openMenu = useMenuStore((s) => s.openMenu);
  const tabs = useTabStore((s) => s.tabs);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const recentTabIds = useTabStore((s) => s.recentTabIds);
  const currentWorkspacePath = useTabStore((s) => s.currentWorkspacePath);
  const addTab = useTabStore((s) => s.addTab);
  const setNavigation = useNavigationStore((s) => s.setNavigation);

  const [collapsedPaths, setCollapsedPaths] = useState<Record<string, boolean>>({});
  const [copiedAll, setCopiedAll] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  // Resolve the currently focused (or most recently viewed) code file path for Active File filter & priority sorting
  const activeCodeFilePath = useMemo(() => {
    const activeTab = tabs.find((t) => t.id === activeTabId);
    if (activeTab?.type === 'code' && activeTab.filePath) return activeTab.filePath;
    for (const rid of recentTabIds) {
      const recent = tabs.find((t) => t.id === rid && t.type === 'code' && t.filePath);
      if (recent?.filePath) return recent.filePath;
    }
    const firstCode = tabs.find((t) => t.type === 'code' && t.filePath);
    return firstCode?.filePath ?? null;
  }, [tabs, activeTabId, recentTabIds]);

  const totalCounts = useMemo(() => {
    let errors = 0;
    let warnings = 0;
    let infos = 0;
    for (const m of allMarkers) {
      if (m.severity === monaco.MarkerSeverity.Error) errors++;
      else if (m.severity === monaco.MarkerSeverity.Warning) warnings++;
      else infos++;
    }
    return { errors, warnings, infos };
  }, [allMarkers]);

  const markers = useMemo(
    () => getFilteredMarkers(activeCodeFilePath),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      allMarkers,
      showErrors,
      showWarnings,
      showInfos,
      showHints,
      activeFileOnly,
      filterText,
      excludeFilter,
      includeFilter,
      activeCodeFilePath,
      getFilteredMarkers,
    ],
  );

  const groupedEntries = useMemo(() => {
    const map = new Map<string, GroupedProblemEntry>();

    for (const m of markers) {
      const filePath = normalizeDiagnosticPath(m.resource, currentWorkspacePath);
      if (!filePath || isVirtualInMemoryPath(filePath)) continue;

      let group = map.get(filePath);
      if (!group) {
        const { filename, dir } = formatDisplayPath(filePath, currentWorkspacePath);
        group = {
          filePath,
          filename,
          dir,
          errCount: 0,
          warnCount: 0,
          infoCount: 0,
          markers: [],
        };
        map.set(filePath, group);
      }

      if (m.severity === monaco.MarkerSeverity.Error) group.errCount++;
      else if (m.severity === monaco.MarkerSeverity.Warning) group.warnCount++;
      else group.infoCount++;

      group.markers.push(m);
    }

    const activeKey = activeCodeFilePath ? diagnosticPathMatchKey(activeCodeFilePath) : '';

    // Sort markers inside each file: Severity (Error → Warn → Info → Hint), then line, then column
    for (const group of map.values()) {
      group.markers.sort((a, b) => {
        const rankDiff = severityIcon(a.severity).rank - severityIcon(b.severity).rank;
        if (rankDiff !== 0) return rankDiff;
        if (a.startLineNumber !== b.startLineNumber) return a.startLineNumber - b.startLineNumber;
        return a.startColumn - b.startColumn;
      });
    }

    // Sort file groups: active file first, then files with errors, then alphabetically
    return Array.from(map.values()).sort((a, b) => {
      const aActive = activeKey && diagnosticPathMatchKey(a.filePath) === activeKey ? 1 : 0;
      const bActive = activeKey && diagnosticPathMatchKey(b.filePath) === activeKey ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      if ((a.errCount > 0) !== (b.errCount > 0)) return a.errCount > 0 ? -1 : 1;
      const aLabel = a.dir ? `${a.dir}/${a.filename}` : a.filename;
      const bLabel = b.dir ? `${b.dir}/${b.filename}` : b.filename;
      return aLabel.localeCompare(bLabel);
    });
  }, [markers, currentWorkspacePath, activeCodeFilePath]);

  const allCollapsed = useMemo(
    () =>
      groupedEntries.length > 0 &&
      groupedEntries.every((g) => collapsedPaths[g.filePath] === true),
    [groupedEntries, collapsedPaths],
  );

  const toggleCollapseAll = useCallback(() => {
    if (allCollapsed) {
      setCollapsedPaths({});
    } else {
      const next: Record<string, boolean> = {};
      for (const g of groupedEntries) next[g.filePath] = true;
      setCollapsedPaths(next);
    }
  }, [allCollapsed, groupedEntries]);

  const openLocation = useCallback(
    (rawPath: string, line: number, column: number) => {
      const cleanPath = normalizeDiagnosticPath(rawPath, currentWorkspacePath);
      if (!cleanPath || isVirtualInMemoryPath(cleanPath)) return;

      const targetKey = diagnosticPathMatchKey(cleanPath);
      const existingTab = useTabStore
        .getState()
        .tabs.find(
          (t) =>
            t.type === 'code' &&
            ((t.filePath && diagnosticPathMatchKey(t.filePath) === targetKey) ||
              diagnosticPathMatchKey(t.id) === targetKey),
        );

      const resolvedPath = existingTab?.filePath || cleanPath;
      const filename =
        existingTab?.title || resolvedPath.split('/').pop() || 'File';

      setNavigation(resolvedPath, Math.max(1, line || 1), Math.max(1, column || 1));

      addTab({
        id: resolvedPath,
        type: 'code',
        title: filename,
        filePath: resolvedPath,
      });

      maybeMinimizeFloatingTermisOnErrorClick();
    },
    [addTab, setNavigation, currentWorkspacePath],
  );

  const handleMarkerContextMenu = useCallback(
    (e: React.MouseEvent, filePath: string, marker: monaco.editor.IMarker) => {
      e.preventDefault();
      e.stopPropagation();
      const code = getMarkerCode(marker.code);
      const source = marker.source ? `[${marker.source}] ` : '';
      const codePart = code ? ` [${code}]` : '';
      const summary = `${source}${marker.message}${codePart} (${filePath}:${marker.startLineNumber}:${marker.startColumn})`;

      const menuItems: MenuItem[] = [
        {
          id: 'copy-msg',
          label: t('Copy Message'),
          onClick: () => {
            void copyTextToClipboard(marker.message);
          },
        },
        {
          id: 'copy-full',
          label: t('Copy Full Diagnostic'),
          onClick: () => {
            void copyTextToClipboard(summary);
          },
        },
        { type: 'separator', id: 'sep-open' },
        {
          id: 'open-loc',
          label: t('Go to Problem'),
          onClick: () => openLocation(filePath, marker.startLineNumber, marker.startColumn),
        },
      ];
      openMenu('termis/problems/item', e.clientX, e.clientY, menuItems);
    },
    [openLocation, openMenu],
  );

  const handleCopyAllLogs = useCallback(() => {
    if (groupedEntries.length === 0) return;
    const text = formatAllGroupedLogs(groupedEntries);
    void copyTextToClipboard(text).then((ok) => {
      if (!ok) return;
      setCopiedAll(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedAll(false);
        copiedTimerRef.current = null;
      }, 1500);
    });
  }, [groupedEntries]);

  const handleFileGroupContextMenu = useCallback(
    (e: React.MouseEvent, group: GroupedProblemEntry) => {
      e.preventDefault();
      e.stopPropagation();
      const menuItems: MenuItem[] = [
        {
          id: 'copy-file-logs',
          label: t('Copy Logs'),
          onClick: () => {
            void copyTextToClipboard(formatFileGroupLogs(group, false));
          },
        },
        {
          id: 'copy-file-logs-with-name',
          label: t('Copy Logs with File Names'),
          onClick: () => {
            void copyTextToClipboard(formatFileGroupLogs(group, true));
          },
        },
      ];
      openMenu('termis/problems/group', e.clientX, e.clientY, menuItems);
    },
    [openMenu],
  );

  const handleFilterMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();

    const menuItems: MenuItem[] = [
      { id: 'toggle-errors', label: t('Show Errors'), checked: showErrors, onClick: toggleErrors },
      { id: 'toggle-warnings', label: t('Show Warnings'), checked: showWarnings, onClick: toggleWarnings },
      { id: 'toggle-infos', label: t('Show Infos'), checked: showInfos, onClick: toggleInfos },
      { id: 'toggle-hints', label: t('Show Hints'), checked: showHints, onClick: toggleHints },
      { type: 'separator', id: 'sep0' },
      {
        id: 'toggle-active-only',
        label: t('Show Active File Only'),
        checked: activeFileOnly,
        onClick: toggleActiveFileOnly,
      },
      { type: 'separator', id: 'sep1' },
      { id: 'toggle-include', label: t('Include Files...'), checked: showIncludeInput, onClick: toggleIncludeInput },
      { id: 'toggle-exclude', label: t('Exclude Files...'), checked: showExcludeInput, onClick: toggleExcludeInput },
    ];

    openMenu('termis/problems/filter', rect.left - 130, rect.top, menuItems, 'top-right', {
      anchorRect: rectToMenuAnchor(rect),
    });
  };

  return (
    <div className="ms-problems-root">
      {/* ── Filter bar ── */}
      <div className="ms-problems-filterbar">
        <InputBox
          placeholder={t('Filter. E.g. text, **/*.ts, !**/node_modules')}
          value={filterText}
          onChange={setFilterText}
          insideIcons={
            <InputAction
              icon={<Icon name="filter" size={14} />}
              onClick={handleFilterMenu}
            />
          }
          outsideIcons={
            <>
              <InputAction
                icon={<Icon name={allCollapsed ? 'chevron-down' : 'collapse-all'} size={15} />}
                onClick={toggleCollapseAll}
              />
              <InputAction
                icon={<Icon name="clear-all" size={15} />}
                onClick={() => {
                  clearMarkers();
                  setFilterText('');
                }}
              />
            </>
          }
        />

        {showIncludeInput && (
          <div className="ms-problems-filter-extra">
            <span className="ms-problems-filter-label">{t('files to include')}</span>
            <InputBox
              placeholder={t('e.g. src/**/*.ts')}
              value={includeFilter}
              onChange={setIncludeFilter}
            />
          </div>
        )}

        {showExcludeInput && (
          <div className="ms-problems-filter-extra">
            <span className="ms-problems-filter-label">{t('files to exclude')}</span>
            <InputBox
              placeholder={t('e.g. out/**')}
              value={excludeFilter}
              onChange={setExcludeFilter}
            />
          </div>
        )}
      </div>

      {/* ── Interactive Summary Bar ── */}
      {allMarkers.length > 0 && (
        <div className="ms-problems-summary">
          <button
            type="button"
            className={`ms-problems-summary-btn ${showErrors ? 'is-active' : 'is-muted'}`}
            onClick={toggleErrors}
            title={t('Toggle Errors')}
          >
            <Icon name="error" size={12} color="var(--ms-problems-error, #f48771)" />
            <span>{totalCounts.errors}</span>
          </button>

          <button
            type="button"
            className={`ms-problems-summary-btn ${showWarnings ? 'is-active' : 'is-muted'}`}
            onClick={toggleWarnings}
            title={t('Toggle Warnings')}
          >
            <Icon name="warning" size={12} color="var(--ms-problems-warning, #cca700)" />
            <span>{totalCounts.warnings}</span>
          </button>

          {totalCounts.infos > 0 && (
            <button
              type="button"
              className={`ms-problems-summary-btn ${showInfos ? 'is-active' : 'is-muted'}`}
              onClick={toggleInfos}
              title={t('Toggle Infos & Hints')}
            >
              <Icon name="info" size={12} color="var(--ms-problems-info, #75beff)" />
              <span>{totalCounts.infos}</span>
            </button>
          )}

          <span className="ms-problems-summary-files">
            {groupedEntries.length === 1
              ? t('{0} file', groupedEntries.length)
              : t('{0} files', groupedEntries.length)}
          </span>

          <div className="ms-problems-summary-actions">
            <button
              type="button"
              className={`ms-problems-copy-btn ${copiedAll ? 'is-copied' : ''}`}
              onClick={handleCopyAllLogs}
              disabled={groupedEntries.length === 0}
              title={copiedAll ? t('Copied full diagnostic logs') : t('Copy Full Logs (all diagnostics)')}
              aria-label={t('Copy Full Logs')}
            >
              {copiedAll ? (
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M3.2 8.4L6.5 11.6L13 4.8"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : (
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <rect
                    x="5.5"
                    y="4.5"
                    width="8"
                    height="9.5"
                    rx="1.5"
                    stroke="currentColor"
                    strokeWidth="1.3"
                  />
                  <path
                    d="M10.5 4.5V3.2C10.5 2.54 9.96 2 9.3 2H3.7C3.04 2 2.5 2.54 2.5 3.2V10.3C2.5 10.96 3.04 11.5 3.7 11.5H5.5"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                  />
                </svg>
              )}
            </button>

            {activeCodeFilePath && (
              <button
                type="button"
                className={`ms-problems-scope-btn ${activeFileOnly ? 'is-active' : ''}`}
                onClick={toggleActiveFileOnly}
                title={activeFileOnly ? t('Showing active file only') : t('Show active file only')}
              >
                {t('Active File')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── Tree / List ── */}
      <div className="ms-problems-results">
        {groupedEntries.length === 0 ? (
          <div className="ms-problems-empty">
            {allMarkers.length > 0
              ? t('No problems match the current filter.')
              : t('No problems have been detected in the workspace.')}
          </div>
        ) : (
          groupedEntries.map((group) => {
            const isExpanded = collapsedPaths[group.filePath] !== true;

            return (
              <Collapsible
                key={group.filePath}
                expanded={isExpanded}
                onToggle={(next) =>
                  setCollapsedPaths((prev) => ({
                    ...prev,
                    [group.filePath]: !next,
                  }))
                }
                onHeaderContextMenu={(e) => handleFileGroupContextMenu(e, group)}
                showGuideLine={false}
                headerStyle={{ padding: '4px 10px', height: '26px' }}
                title={
                  <div className="ms-problems-file-header" title={group.filePath}>
                    <FileIcon name={group.filename} isDir={false} />
                    <span className="ms-problems-filename">{group.filename}</span>
                    {group.dir && <span className="ms-problems-dirpath">{group.dir}</span>}
                    <div className="ms-problems-badges">
                      {group.errCount > 0 && (
                        <span className="ms-problems-badge ms-problems-badge--error">
                          <Icon name="error" size={12} /> {group.errCount}
                        </span>
                      )}
                      {group.warnCount > 0 && (
                        <span className="ms-problems-badge ms-problems-badge--warn">
                          <Icon name="warning" size={12} /> {group.warnCount}
                        </span>
                      )}
                      {group.infoCount > 0 && (
                        <span className="ms-problems-badge ms-problems-badge--info">
                          <Icon name="info" size={12} /> {group.infoCount}
                        </span>
                      )}
                    </div>
                  </div>
                }
              >
                {group.markers.map((m, i) => {
                  const { name: iconName, color } = severityIcon(m.severity);
                  const code = getMarkerCode(m.code);
                  const related: DiagnosticRelatedInfo[] = Array.isArray(m.relatedInformation)
                    ? (m.relatedInformation as DiagnosticRelatedInfo[]).filter(
                        (r) => r && typeof r.filePath === 'string' && r.message,
                      )
                    : [];

                  return (
                    <React.Fragment
                      key={`${group.filePath}:${m.startLineNumber}:${m.startColumn}:${code}:${i}`}
                    >
                      <div
                        className="ms-problems-marker-row"
                        onClick={() =>
                          openLocation(group.filePath, m.startLineNumber, m.startColumn)
                        }
                        onContextMenu={(e) => handleMarkerContextMenu(e, group.filePath, m)}
                      >
                        <Icon
                          name={iconName}
                          size={14}
                          color={color}
                          style={{ marginTop: '2px', flexShrink: 0 }}
                        />
                        <div className="ms-problems-marker-msg">
                          {m.source && (
                            <span className="ms-problems-marker-source">[{m.source}]</span>
                          )}{' '}
                          {m.message}
                          <span className="ms-problems-marker-meta">
                            {code && ` [${code}]`} ({m.startLineNumber},{m.startColumn})
                          </span>
                        </div>
                      </div>

                      {related.map((rel, ri) => {
                        const relDisplay = formatDisplayPath(rel.filePath, currentWorkspacePath);
                        return (
                          <div
                            key={`rel-${ri}`}
                            className="ms-problems-related-row"
                            onClick={() =>
                              openLocation(rel.filePath, rel.startLineNumber, rel.startColumn)
                            }
                            title={`${rel.filePath}:${rel.startLineNumber}:${rel.startColumn}`}
                          >
                            <span className="ms-problems-related-file">
                              {relDisplay.filename} ({rel.startLineNumber},{rel.startColumn}):
                            </span>{' '}
                            <span className="ms-problems-related-msg">{rel.message}</span>
                          </div>
                        );
                      })}
                    </React.Fragment>
                  );
                })}
              </Collapsible>
            );
          })
        )}
      </div>
    </div>
  );
};