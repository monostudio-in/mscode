// src/features/processManager/ProcessManagerPanel.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, formatNumber } from '@/core/l10n';
import { useBackButtonStore } from '@/store/backButtonStore';
import { useProcessRegistryStore } from '@/core/processes/processRegistryStore';
import { isProcessActiveStatus, type ProcessCategory, type ProcessInfo } from '@/core/processes/types';
import { ProcessSummaryCard } from './ProcessSummaryCard';
import { OrphanBanner } from './OrphanBanner';
import { ProcessListItem, formatUptime } from './ProcessListItem';
import { ProcessDetailPane } from './ProcessDetailPane';
import { ClearCacheDialog } from './ClearCacheDialog';
import './ProcessManagerPanel.css';

type FilterTab =
  | 'all'
  | 'dev-servers'
  | 'lsp'
  | 'dap'
  | 'tasks'
  | 'terminals'
  | 'workers'
  | 'history';

type SortField = 'ram' | 'cpu' | 'uptime' | 'name';

const VIRTUAL_THRESHOLD = 50;
const VIRTUAL_WINDOW_ITEMS = 40;

const CATEGORY_MAP: Partial<Record<FilterTab, ProcessCategory[]>> = {
  'dev-servers': ['DEV_SERVER'],
  lsp: ['LSP'],
  dap: ['DAP'],
  tasks: ['BUILD_TASK', 'TOOL', 'OTHER'],
  terminals: ['TERMINAL'],
};

export const ProcessManagerPanel: React.FC = () => {
  const panelOpen = useProcessRegistryStore((s) => s.panelOpen);
  const closePanel = useProcessRegistryStore((s) => s.closePanel);
  const byId = useProcessRegistryStore((s) => s.byId);
  const history = useProcessRegistryStore((s) => s.history);
  const workers = useProcessRegistryStore((s) => s.workers);
  const systemSummary = useProcessRegistryStore((s) => s.systemSummary);
  const storageSummary = useProcessRegistryStore((s) => s.storageSummary);
  const storageLoading = useProcessRegistryStore((s) => s.storageLoading);
  const currentTier = useProcessRegistryStore((s) => s.currentTier);
  const orphans = useProcessRegistryStore((s) => s.orphans);
  const orphanBannerDismissed = useProcessRegistryStore((s) => s.orphanBannerDismissed);
  const notificationsDisabledWarning = useProcessRegistryStore(
    (s) => s.notificationsDisabledWarning,
  );
  const selectedId = useProcessRegistryStore((s) => s.selectedId);

  const setSelectedId = useProcessRegistryStore((s) => s.setSelectedId);
  const setCacheDialogOpen = useProcessRegistryStore((s) => s.setCacheDialogOpen);
  const refreshStorageSummary = useProcessRegistryStore((s) => s.refreshStorageSummary);
  const dismissOrphanBanner = useProcessRegistryStore((s) => s.dismissOrphanBanner);
  const killAllOrphans = useProcessRegistryStore((s) => s.killAllOrphans);
  const stopProcess = useProcessRegistryStore((s) => s.stopProcess);
  const killProcess = useProcessRegistryStore((s) => s.killProcess);
  const restartProcess = useProcessRegistryStore((s) => s.restartProcess);
  const killAll = useProcessRegistryStore((s) => s.killAll);
  const terminateWorker = useProcessRegistryStore((s) => s.terminateWorker);
  const sampleWorkerMemory = useProcessRegistryStore((s) => s.sampleWorkerMemory);

  const [tab, setTab] = useState<FilterTab>('all');
  const [sortBy, setSortBy] = useState<SortField>('ram');
  const [query, setQuery] = useState('');
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [scrollWindowStart, setScrollWindowStart] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!panelOpen) return;
    void sampleWorkerMemory();
    const backId = 'process-manager-panel';
    useBackButtonStore.getState().push(backId, () => {
      if (mobileDetailOpen) {
        setMobileDetailOpen(false);
        return true;
      }
      closePanel();
      return true;
    });
    return () => {
      useBackButtonStore.getState().remove(backId);
    };
  }, [panelOpen, mobileDetailOpen, closePanel, sampleWorkerMemory]);

  const activeList = useMemo(
    () => Object.values(byId).filter((p) => isProcessActiveStatus(p.status)),
    [byId],
  );
  const workerList = useMemo(() => Object.values(workers), [workers]);

  const terminalCount = useMemo(
    () => activeList.filter((p) => p.category === 'TERMINAL').length,
    [activeList],
  );
  const lspCount = useMemo(
    () => activeList.filter((p) => p.category === 'LSP').length,
    [activeList],
  );

  const filteredProcesses = useMemo(() => {
    if (tab === 'workers') return [];
    const base: ProcessInfo[] =
      tab === 'history'
        ? history
        : activeList.filter((p) => {
            if (tab === 'all') return true;
            const cats = CATEGORY_MAP[tab];
            return cats ? cats.includes(p.category) : true;
          });

    const q = query.trim().toLowerCase();
    const searched = q
      ? base.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.command.toLowerCase().includes(q) ||
            String(p.pid).includes(q) ||
            (p.extensionId ?? '').toLowerCase().includes(q),
        )
      : base;

    return [...searched].sort((a, b) => {
      switch (sortBy) {
        case 'ram':
          return (b.ramMB || 0) - (a.ramMB || 0);
        case 'cpu':
          return (b.cpuPercent || 0) - (a.cpuPercent || 0);
        case 'uptime':
          return (b.uptimeSeconds || 0) - (a.uptimeSeconds || 0);
        case 'name':
          return a.name.localeCompare(b.name);
      }
    });
  }, [tab, activeList, history, query, sortBy]);

  const selectedProcess = useMemo(() => {
    if (!selectedId) return filteredProcesses[0] ?? null;
    return byId[selectedId] ?? history.find((h) => h.id === selectedId) ?? null;
  }, [selectedId, byId, history, filteredProcesses]);

  if (!panelOpen) return null;

  const isVirtualized = filteredProcesses.length > VIRTUAL_THRESHOLD;
  const visibleProcesses = isVirtualized
    ? filteredProcesses.slice(scrollWindowStart, scrollWindowStart + VIRTUAL_WINDOW_ITEMS)
    : filteredProcesses;

  const handleListScroll = () => {
    if (!isVirtualized || !listRef.current) return;
    const el = listRef.current;
    const ratio = el.scrollHeight > el.clientHeight
      ? el.scrollTop / (el.scrollHeight - el.clientHeight)
      : 0;
    const maxStart = Math.max(0, filteredProcesses.length - VIRTUAL_WINDOW_ITEMS);
    setScrollWindowStart(Math.min(maxStart, Math.floor(ratio * maxStart)));
  };

  return (
    <div
      className="ms-pm-backdrop"
      onClick={closePanel}
    >
      <div
        className="ms-pm-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={t('Process Manager')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ms-pm-header">
          <div className="ms-pm-header-title">
            <Icon name="server-process" size={18} />
            <h2>{t('Process Manager')}</h2>
            <span className="ms-pm-count-pill">
              {formatNumber(activeList.length + workerList.length)}
            </span>
          </div>
          <button
            type="button"
            className="ms-pm-icon-btn"
            onClick={closePanel}
            aria-label={t('Close')}
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        {notificationsDisabledWarning && (
          <div className="ms-pm-warn-banner">
            <Icon name="bell-slash" size={14} />
            <span>
              {t('Android notifications are disabled — background tasks may be stopped by the system.')}
            </span>
          </div>
        )}

        {!orphanBannerDismissed && orphans.length > 0 && (
          <OrphanBanner
            orphans={orphans}
            onKillAll={killAllOrphans}
            onDismiss={dismissOrphanBanner}
          />
        )}

        <ProcessSummaryCard
          systemSummary={systemSummary}
          storageSummary={storageSummary}
          storageLoading={storageLoading}
          currentTier={currentTier}
          activeCount={activeList.length}
          terminalCount={terminalCount}
          lspCount={lspCount}
          onRefreshStorage={() => void refreshStorageSummary()}
          onOpenClearCache={() => setCacheDialogOpen(true)}
          onKillAll={killAll}
        />

        <div className="ms-pm-toolbar">
          <div className="ms-pm-tabs" role="tablist">
            {(
              [
                ['all', t('All')],
                ['dev-servers', t('Dev Servers')],
                ['lsp', t('LSP')],
                ['dap', t('DAP')],
                ['tasks', t('Tasks')],
                ['terminals', t('Terminals')],
                ['workers', t('Workers ({0})', formatNumber(workerList.length))],
                ['history', t('History ({0})', formatNumber(history.length))],
              ] as Array<[FilterTab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={`ms-pm-tab ${tab === key ? 'is-active' : ''}`}
                onClick={() => {
                  setTab(key);
                  setScrollWindowStart(0);
                  setMobileDetailOpen(false);
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="ms-pm-controls">
            <div className="ms-pm-search-wrap">
              <Icon name="search" size={13} />
              <input
                type="text"
                className="ms-pm-search"
                placeholder={t('Filter processes…')}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setScrollWindowStart(0);
                }}
              />
            </div>

            <select
              className="ms-pm-sort"
              aria-label={t('Sort processes')}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortField)}
            >
              <option value="ram">{t('Sort: RAM')}</option>
              <option value="cpu">{t('Sort: CPU')}</option>
              <option value="uptime">{t('Sort: Uptime')}</option>
              <option value="name">{t('Sort: Name')}</option>
            </select>
          </div>
        </div>

        <div
          className={`ms-pm-body ${
            mobileDetailOpen ? 'ms-pm-body--mobile-detail' : ''
          }`}
        >
          <div
            ref={listRef}
            className="ms-pm-list-pane"
            onScroll={handleListScroll}
          >
            {tab === 'workers' ? (
              workerList.length === 0 ? (
                <div className="ms-pm-empty">
                  <Icon name="circuit-board" size={28} />
                  <p>{t('No active Web Workers running.')}</p>
                </div>
              ) : (
                workerList.map((w) => (
                  <article key={w.id} className="ms-pm-card">
                    <div className="ms-pm-card-top">
                      <span className="ms-pm-card-name">{w.name}</span>
                      <div className="ms-pm-badges">
                        <span className="ms-pm-badge ms-pm-badge--worker">
                          {t('Worker')}
                        </span>
                        <span className="ms-pm-badge ms-pm-status--running">
                          {t(w.status)}
                        </span>
                      </div>
                    </div>
                    <div className="ms-pm-metrics-row">
                      <span className="ms-pm-metric">
                        <strong>{t('RAM')}:</strong>{' '}
                        {w.ramMB !== null ? `~${formatNumber(w.ramMB)} MB` : '—'}
                      </span>
                      <span className="ms-pm-metric">
                        <strong>{t('Uptime')}:</strong>{' '}
                        {formatUptime((Date.now() - w.startedAt) / 1000)}
                      </span>
                    </div>
                    <div className="ms-pm-card-actions">
                      <button
                        type="button"
                        className="ms-pm-btn ms-pm-btn--danger"
                        onClick={() => terminateWorker(w.id)}
                      >
                        <Icon name="debug-stop" size={13} />
                        <span>{t('Terminate')}</span>
                      </button>
                    </div>
                  </article>
                ))
              )
            ) : visibleProcesses.length === 0 ? (
              <div className="ms-pm-empty">
                <Icon name="server-process" size={28} />
                <p>{t('No processes match the current filter.')}</p>
              </div>
            ) : (
              visibleProcesses.map((proc) => (
                <ProcessListItem
                  key={proc.id}
                  process={proc}
                  selected={selectedProcess?.id === proc.id}
                  onSelect={(id) => {
                    setSelectedId(id);
                  }}
                  onStop={(id) => void stopProcess(id)}
                  onKill={(id) => void killProcess(id)}
                  onRestart={(id) => void restartProcess(id)}
                  onOpenLogs={(id) => {
                    setSelectedId(id);
                    setMobileDetailOpen(true);
                  }}
                />
              ))
            )}
          </div>

          <div className="ms-pm-detail-container">
            <ProcessDetailPane
              process={selectedProcess}
              showBackButton={mobileDetailOpen}
              onBack={() => setMobileDetailOpen(false)}
            />
          </div>
        </div>

        <ClearCacheDialog />
      </div>
    </div>
  );
};
