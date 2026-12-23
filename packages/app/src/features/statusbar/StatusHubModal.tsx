// src/features/statusbar/StatusHubModal.tsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { haptic } from '@monostudio/editor';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { commands } from '@/core/extensionAPI/registry/commandRegistry';
import { contextKeyService } from '@/core/keybindings/contextKeyService';
import { useTabStore } from '@/store/tabStore';
import { useBackButtonStore } from '@/store/backButtonStore';
import { useSettingsStore } from '@/features/settings/store/settingsStore';
import { useStatusBarStore, type StatusBarItem } from '@/features/statusbar/store/statusBarStore';
import { useStatusHubStore } from '@/features/statusbar/store/statusHubStore';
import { resolveCustomStatusBarItems } from './utils/statusBarLayout';
import { t, useLocale } from '@/core/l10n';
import { spawnClickShield } from '@/ui/utils/clickShield';
import { getZoomedViewportSize, readConfiguredDpiFactor } from '@/core/display/dpiScale';
import './StatusHubModal.css';

const GIT_IDS = new Set(['git.branch', 'git.sync', 'git.blame']);
const PROBLEM_IDS = new Set(['problems', 'problems-error', 'problems-warn']);
const MIN_SHEET_HEIGHT = 150;
const CLOSE_THRESHOLD_PX = 20;
const CLOSE_ANIM_MS = 200;

function getMinSheetHeight(viewportHeight: number): number {
  return Math.max(120, Math.min(MIN_SHEET_HEIGHT, viewportHeight || 720));
}

function resolveHubTargetKey(itemId: string | null): string | null {
  if (!itemId) return null;
  if (PROBLEM_IDS.has(itemId)) return 'problems';
  if (itemId === 'terminal' || itemId === 'termis') return 'terminal';
  return itemId;
}

function getDefaultSheetHeight(viewportHeight: number): number {
  return Math.max(240, Math.min(Math.round(viewportHeight * 0.58), 540, viewportHeight));
}

function getTileMeta(item: StatusBarItem): {
  title: string;
  value: string;
  icon: string;
  accent?: string;
  wide?: boolean;
} {
  switch (item.id) {
    case 'cursor-pos':
      return {
        title: t('Cursor'),
        value: item.label || 'Ln 1, Col 1',
        icon: 'go-to-file',
        wide: true,
      };
    case 'indent':
      return {
        title: t('Indentation'),
        value: item.label || 'Spc: 2',
        icon: 'whitespace',
      };
    case 'encoding':
      return {
        title: t('Encoding'),
        value: item.label || 'UTF-8',
        icon: 'file-binary',
      };
    case 'eol':
      return {
        title: t('Line Ending'),
        value: item.label || 'LF',
        icon: 'newline',
      };
    case 'lang-mode':
      return {
        title: t('Syntax'),
        value: item.label || 'plaintext',
        icon: 'symbol-color',
      };
    case 'quick-keyboard':
      return {
        title: t('Quick Keys'),
        value: t('Toggle Bar'),
        icon: item.icon || 'keyboard',
      };
    case 'notif-bell':
      return {
        title: t('Notifications'),
        value: item.label ? String(item.label) : t('Center'),
        icon: item.icon || 'bell',
      };
    default: {
      const label = item.label ? String(item.label).trim() : '';
      const tooltip = item.tooltip ? String(item.tooltip).trim() : '';
      return {
        title: tooltip && tooltip !== label ? tooltip : t('Action'),
        value: label || tooltip || item.id,
        icon: item.icon || 'extensions',
        accent: item.color,
      };
    }
  }
}

export interface StatusHubModalProps {
  forceOpen?: boolean;
  itemsOverride?: Record<string, StatusBarItem>;
}

export const StatusHubModal: React.FC<StatusHubModalProps> = ({
  forceOpen,
  itemsOverride,
}) => {
  const storeIsOpen = useStatusHubStore((s) => s.isOpen);
  const highlightedItemId = useStatusHubStore((s) => s.highlightedItemId);
  const highlightSeq = useStatusHubStore((s) => s.highlightSeq);
  const clearHighlight = useStatusHubStore((s) => s.clearHighlight);
  const isOpen = forceOpen ?? storeIsOpen;
  const close = useStatusHubStore((s) => s.close);
  const storeItemsRecord = useStatusBarStore((s) => s.items);
  const itemsRecord = itemsOverride ?? storeItemsRecord;
  const settings = useSettingsStore((s) => s.settings);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const tabs = useTabStore((s) => s.tabs);
  const localeKey = useLocale();

  const [isClosing, setIsClosing] = useState(false);
  const [sheetHeight, setSheetHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? getDefaultSheetHeight(getZoomedViewportSize().height) : 440,
  );
  const [dragTranslateY, setDragTranslateY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [hasEntered, setHasEntered] = useState(false);
  const [flashTarget, setFlashTarget] = useState<{ key: string; seq: number } | null>(null);
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);

  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (isOpen) {
      setIsClosing(false);
      setIsDragging(false);
      setHasEntered(false);
      setDragTranslateY(0);
      setSheetHeight(
        typeof window !== 'undefined' ? getDefaultSheetHeight(getZoomedViewportSize().height) : 440,
      );
    } else {
      setFlashTarget(null);
    }
  }

  const sheetRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickRef = useRef(false);
  const backdropArmedRef = useRef(false);
  const backdropPressedRef = useRef(false);

  const gestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseHeight: number;
    restingHeight: number;
    active: boolean;
    lastY: number;
    lastTime: number;
    velocityY: number;
    currentHeight: number;
    currentTranslateY: number;
  } | null>(null);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const requestClose = useCallback(() => {
    if (forceOpen) return;
    if (isClosing) return;
    setIsClosing(true);
    setIsDragging(false);
    setDragTranslateY(0);
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setIsClosing(false);
      close();
    }, CLOSE_ANIM_MS);
  }, [clearCloseTimer, close, forceOpen, isClosing]);

  // Cancel pending close timer if re-opened immediately, and arm outside backdrop after trailing tap click clears
  useEffect(() => {
    if (!isOpen) {
      backdropArmedRef.current = false;
      backdropPressedRef.current = false;
      return;
    }
    clearCloseTimer();
    backdropArmedRef.current = false;
    backdropPressedRef.current = false;
    let cancelled = false;
    let raf2 = 0;
    let timer = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        timer = window.setTimeout(() => {
          if (!cancelled) backdropArmedRef.current = true;
        }, 60);
      });
    });
    return () => {
      cancelled = true;
      backdropArmedRef.current = false;
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      if (timer) window.clearTimeout(timer);
    };
  }, [isOpen, clearCloseTimer]);

  useEffect(() => clearCloseTimer, [clearCloseTimer]);

  // Keep height bounded cleanly on viewport resize
  useEffect(() => {
    if (!isOpen) return;
    const onResize = () => {
      setSheetHeight((prev) => Math.min(prev, getZoomedViewportSize().height));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [isOpen]);

  // Android hardware back button & Escape dismissal
  useEffect(() => {
    if (!isOpen) return;
    const handlerId = 'status-hub-modal-handler';
    useBackButtonStore.getState().push(handlerId, () => {
      requestClose();
      return true;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      useBackButtonStore.getState().remove(handlerId);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, requestClose]);

  // Auto-scroll (only if needed) and flash 2x when opened from a specific StatusBar button
  useEffect(() => {
    if (!isOpen || !highlightedItemId) {
      return;
    }
    const targetKey = resolveHubTargetKey(highlightedItemId);
    if (!targetKey) return;

    let clearTimer: ReturnType<typeof setTimeout> | null = null;
    const startTimer = setTimeout(() => {
      const bodyEl = bodyRef.current;
      if (bodyEl) {
        const candidates = bodyEl.querySelectorAll<HTMLElement>('[data-status-hub-target]');
        let targetEl: HTMLElement | null = null;
        candidates.forEach((el) => {
          if (!targetEl && el.getAttribute('data-status-hub-target') === targetKey) {
            targetEl = el;
          }
        });
        if (targetEl) {
          const elRect = (targetEl as HTMLElement).getBoundingClientRect();
          const bodyRect = bodyEl.getBoundingClientRect();
          if (elRect.top < bodyRect.top + 8 || elRect.bottom > bodyRect.bottom - 8) {
            (targetEl as HTMLElement).scrollIntoView?.({
              behavior: 'smooth',
              block: 'center',
              inline: 'nearest',
            });
          }
        }
      }

      setFlashTarget({ key: targetKey, seq: highlightSeq });
      clearTimer = setTimeout(() => {
        setFlashTarget(null);
        clearHighlight();
      }, 1050);
    }, 140);

    return () => {
      clearTimeout(startTimer);
      if (clearTimer) clearTimeout(clearTimer);
    };
  }, [isOpen, highlightedItemId, highlightSeq, clearHighlight]);

  const { gitItems, problemsItem, errorItem, warnItem, metroItems } = useMemo(() => {
    void localeKey;
    void activeTabId;
    void tabs;

    const customItems = resolveCustomStatusBarItems(
      settings['workbench.statusBar.customItems'],
      (cmd) => {
        void commands.executeCommand(cmd);
      },
    );

    const allItems = [...Object.values(itemsRecord), ...customItems].filter((item) => {
      if (item.hidden) return false;
      if (item.when && !contextKeyService.evaluate(item.when)) return false;
      return true;
    });

    const git = allItems
      .filter((i) => GIT_IDS.has(i.id))
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));

    const problems = allItems.find((i) => i.id === 'problems') ?? null;
    const err = allItems.find((i) => i.id === 'problems-error') ?? null;
    const warn = allItems.find((i) => i.id === 'problems-warn') ?? null;

    const rest = allItems
      .filter((i) => !GIT_IDS.has(i.id) && !PROBLEM_IDS.has(i.id))
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));

    return { gitItems: git, problemsItem: problems, errorItem: err, warnItem: warn, metroItems: rest };
  }, [itemsRecord, settings, activeTabId, tabs, localeKey]);

  const handleSheetPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (isClosing) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if ((e.target as Element | null)?.closest('button, a, input, select, textarea')) {
        return;
      }

      const vh = getZoomedViewportSize().height || 720;
      const resting = getDefaultSheetHeight(vh);

      gestureRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        baseHeight: sheetHeight,
        restingHeight: resting,
        active: false,
        lastY: e.clientY,
        lastTime: performance.now(),
        velocityY: 0,
        currentHeight: sheetHeight,
        currentTranslateY: 0,
      };
    },
    [isClosing, sheetHeight],
  );

  const handleSheetPointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;

    const scale = readConfiguredDpiFactor();
    const dx = (e.clientX - g.startX) / scale;
    const dy = (e.clientY - g.startY) / scale;
    const vh = getZoomedViewportSize().height || 720;

    if (!g.active) {
      if (Math.abs(dy) < 6 || Math.abs(dy) < Math.abs(dx)) return;
      g.active = true;
      setHasEntered(true);
      setIsDragging(true);
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // Ignore on synthetic events
      }
    }

    const now = performance.now();
    const dt = Math.max(1, now - g.lastTime);
    g.velocityY = ((e.clientY - g.lastY) / scale) / dt;
    g.lastY = e.clientY;
    g.lastTime = now;

    const rawHeight = g.baseHeight - dy;
    const minResizeHeight = getMinSheetHeight(vh);

    if (rawHeight >= minResizeHeight) {
      const clampedH = Math.min(vh, rawHeight);
      g.currentHeight = clampedH;
      g.currentTranslateY = 0;
      setSheetHeight(clampedH);
      setDragTranslateY(0);
    } else {
      const translateDown = Math.max(0, minResizeHeight - rawHeight);
      g.currentHeight = minResizeHeight;
      g.currentTranslateY = translateDown;
      setSheetHeight(minResizeHeight);
      setDragTranslateY(translateDown);
    }
  }, []);

  const finishSheetGesture = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const g = gestureRef.current;
      if (!g || g.pointerId !== e.pointerId) return;
      gestureRef.current = null;

      try {
        if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }

      if (!g.active) return;

      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 280);

      setIsDragging(false);
      const vh = getZoomedViewportSize().height || 720;
      const minResizeHeight = getMinSheetHeight(vh);
      const totalDy = (e.clientY - g.startY) / readConfiguredDpiFactor();
      const shrankSignificantlyBelowMin =
        g.currentTranslateY >= CLOSE_THRESHOLD_PX ||
        (g.baseHeight <= minResizeHeight + 16 && totalDy >= CLOSE_THRESHOLD_PX) ||
        (g.velocityY > 0.72 && (g.currentTranslateY > 8 || totalDy > 44));

      if (shrankSignificantlyBelowMin) {
        requestClose();
        return;
      }

      setDragTranslateY(0);
      if (g.currentHeight >= vh * 0.88) {
        setSheetHeight(vh);
      } else {
        setSheetHeight(Math.max(minResizeHeight, Math.min(vh, g.currentHeight)));
      }
    },
    [requestClose],
  );

  if (!isOpen && !isClosing) return null;

  const invokeItem = (item: StatusBarItem) => {
    if (suppressClickRef.current) return;
    haptic('light');
    requestClose();
    if (item.onClick) {
      item.onClick();
    } else if (item.command) {
      void commands.executeCommand(item.command);
    }
  };

  const openProblems = () => {
    if (suppressClickRef.current) return;
    haptic('light');
    requestClose();
    if (problemsItem?.onClick) {
      problemsItem.onClick();
    } else if (errorItem?.onClick) {
      errorItem.onClick();
    } else if (warnItem?.onClick) {
      warnItem.onClick();
    } else {
      void commands.executeCommand('termis.open.problems');
    }
  };

  const openTerminal = () => {
    if (suppressClickRef.current) return;
    haptic('light');
    requestClose();
    void commands.executeCommand('termis.open.terminal');
  };

  const openStatusBarSettings = () => {
    if (suppressClickRef.current) return;
    haptic('light');
    requestClose();
    void commands.executeCommand('workbench.action.openSettings', 'workbench.statusBar');
  };

  const errorCount = problemsItem?.segments?.[0]?.label ?? errorItem?.label ?? '0';
  const warnCount = problemsItem?.segments?.[1]?.label ?? warnItem?.label ?? '0';
  const statusBarHidden = settings['workbench.statusBar.visible'] === false;
  const isNearFullscreen =
    typeof window !== 'undefined' && sheetHeight >= getZoomedViewportSize().height - 16 && dragTranslateY === 0;

  return (
    <div
      className={`ms-status-hub-backdrop${isClosing ? ' ms-status-hub-backdrop--closing' : ''}`}
      role="presentation"
      onPointerDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (!backdropArmedRef.current) return;
        backdropPressedRef.current = true;
        e.preventDefault();
        e.stopPropagation();
        requestClose();
        spawnClickShield();
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        if (!backdropArmedRef.current) return;
        if (!backdropPressedRef.current && e.detail !== 0) return;
        backdropPressedRef.current = false;
        requestClose();
      }}
    >
      <section
        ref={sheetRef}
        className={[
          'ms-status-hub-sheet',
          !hasEntered && !isDragging && !isClosing ? 'ms-status-hub-sheet--entering' : '',
          isDragging ? 'ms-status-hub-sheet--dragging' : '',
          isNearFullscreen ? 'ms-status-hub-sheet--fullscreen' : '',
          isClosing ? 'ms-status-hub-sheet--closing' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={{
          height: `${sheetHeight}px`,
          transform: dragTranslateY > 0 ? `translate3d(0, ${dragTranslateY}px, 0)` : undefined,
        }}
        role="dialog"
        aria-modal="true"
        aria-label={t('Workspace Status')}
        onAnimationEnd={(e) => {
          if (e.target === e.currentTarget && !isClosing) {
            setHasEntered(true);
          }
        }}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className="ms-status-hub-drag-zone"
          onPointerDown={handleSheetPointerDown}
          onPointerMove={handleSheetPointerMove}
          onPointerUp={finishSheetGesture}
          onPointerCancel={finishSheetGesture}
        >
          <div className="ms-status-hub-handle-row" aria-hidden="true">
            <span className="ms-status-hub-handle" />
          </div>

          <header className="ms-status-hub-header">
            <div className="ms-status-hub-title-wrap">
              <span className="ms-status-hub-title-icon">
                <Icon name="pulse" size={18} />
              </span>
              <div className="ms-status-hub-title-text">
                <h2 className="ms-status-hub-title">{t('Status')}</h2>
                <p className="ms-status-hub-subtitle">
                  {statusBarHidden
                    ? t('Status bar hidden · Tap any tile to act')
                    : t('Quick controls & live workspace status')}
                </p>
              </div>
            </div>

            <div className="ms-status-hub-header-actions">
              <button
                type="button"
                className="ms-status-hub-icon-btn"
                title={t('Status Bar Settings')}
                aria-label={t('Status Bar Settings')}
                onClick={openStatusBarSettings}
              >
                <Icon name="settings" size={16} />
              </button>
              <button
                type="button"
                className="ms-status-hub-icon-btn"
                title={t('Close')}
                aria-label={t('Close')}
                onClick={requestClose}
              >
                <Icon name="close" size={17} />
              </button>
            </div>
          </header>
        </div>

        <div ref={bodyRef} className="ms-status-hub-body">
          {/* 1. Git Hero Section (always first when Git info is active) */}
          {gitItems.length > 0 && (
            <div className="ms-status-hub-section">
              <div className="ms-status-hub-section-label">{t('Source Control')}</div>
              <div className="ms-status-hub-git-row">
                {gitItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-status-hub-target={item.id}
                    className={`ms-status-hub-git-card${item.id === 'git.branch' ? ' ms-status-hub-git-card--primary' : ''}${flashTarget?.key === item.id ? ' ms-status-hub-card--flash' : ''}`}
                    title={item.tooltip}
                    onClick={() => invokeItem(item)}
                  >
                    <span
                      className="ms-status-hub-git-icon"
                      style={item.color ? { color: item.color } : undefined}
                    >
                      <Icon
                        name={(item.icon || 'git-branch') as any}
                        size={18}
                        className={item.spin ? 'ms-spin' : ''}
                      />
                    </span>
                    <span className="ms-status-hub-git-meta">
                      <span className="ms-status-hub-git-value">
                        {item.label || (item.id === 'git.sync' ? t('Sync') : t('Git'))}
                      </span>
                      <span className="ms-status-hub-git-caption">
                        {item.id === 'git.branch'
                          ? t('Active Branch')
                          : item.id === 'git.sync'
                            ? t('Sync Remote')
                            : item.tooltip || t('Git')}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 2. Diagnostics (Errors & Warnings) + Medium Terminal Tile */}
          <div className="ms-status-hub-section">
            <div className="ms-status-hub-section-label">{t('Diagnostics & Terminal')}</div>
            <div className="ms-status-hub-priority-grid">
              <button
                type="button"
                data-status-hub-target="problems"
                className={`ms-status-hub-diag-card${flashTarget?.key === 'problems' ? ' ms-status-hub-card--flash' : ''}`}
                onClick={openProblems}
              >
                <div className="ms-status-hub-diag-counts">
                  <span className="ms-status-hub-diag-metric ms-status-hub-diag-metric--error">
                    <Icon name="error" size={16} />
                    <span className="ms-status-hub-tabular">{errorCount}</span>
                  </span>
                  <span className="ms-status-hub-diag-metric ms-status-hub-diag-metric--warn">
                    <Icon name="warning" size={16} />
                    <span className="ms-status-hub-tabular">{warnCount}</span>
                  </span>
                </div>
                <span className="ms-status-hub-tile-caption">{t('Problems')}</span>
              </button>

              <button
                type="button"
                data-status-hub-target="terminal"
                className={`ms-status-hub-terminal-card${flashTarget?.key === 'terminal' ? ' ms-status-hub-card--flash' : ''}`}
                onClick={openTerminal}
              >
                <span className="ms-status-hub-terminal-icon">
                  <Icon name="terminal" size={24} />
                </span>
                <span className="ms-status-hub-terminal-meta">
                  <span className="ms-status-hub-terminal-title">{t('Terminal')}</span>
                  <span className="ms-status-hub-tile-caption">{t('Open Shell')}</span>
                </span>
              </button>
            </div>
          </div>

          {/* 3. Windows 8 Metro Tile Grid for all remaining status bar controls */}
          {metroItems.length > 0 && (
            <div className="ms-status-hub-section">
              <div className="ms-status-hub-section-label">{t('Controls & Extensions')}</div>
              <div className="ms-status-hub-metro-grid">
                {metroItems.map((item) => {
                  const meta = getTileMeta(item);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-status-hub-target={item.id}
                      className={`ms-status-hub-metro-tile${meta.wide ? ' ms-status-hub-metro-tile--wide' : ''}${flashTarget?.key === item.id ? ' ms-status-hub-card--flash' : ''}`}
                      title={item.tooltip || meta.value}
                      onClick={() => invokeItem(item)}
                    >
                      <span
                        className="ms-status-hub-metro-icon"
                        style={meta.accent ? { color: meta.accent } : undefined}
                      >
                        <Icon
                          name={meta.icon as any}
                          size={18}
                          className={item.spin ? 'ms-spin' : ''}
                        />
                      </span>
                      <span className="ms-status-hub-metro-value ms-status-hub-tabular">
                        {meta.value}
                      </span>
                      <span className="ms-status-hub-metro-caption">{meta.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
