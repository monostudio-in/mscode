// packages/app/src/features/templates/components/TemplatePageModal.tsx
// Full-screen Starter Templates + Labs overlay with GPU swipe tabs, search, category chips,
// responsive 3:2 card grid, skeleton shimmer loading, and hardware back-button support.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTemplateStore } from '../templateStore';
import {
  TEMPLATE_CATEGORIES,
  filterTemplates,
  getLocalizedTemplateText,
} from '../templateHelpers';
import { getSuggestedExtensionDisplayNames } from '../templateSetupService';
import type { TemplateCategoryId, TemplateDefinition, TemplateThumbnailConfig } from '../types';
import { TemplateDetailView } from './TemplateDetailView';
import { MorphCircleLoader } from './MorphCircleLoader';
import { useBackButtonStore } from '@/store/backButtonStore';
import { Icon } from '@/ui/components/Icon/IconRegistry';
import { t, useLocale } from '@/core/l10n';
import './TemplatePage.css';

const REFRESH_SLOT_HEIGHT = 58;
const PULL_TRIGGER_PX = 50;
const MIN_REFRESH_ANIM_MS = 780;

const Html5OfficialIcon: React.FC = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="48" height="48" aria-label="HTML5">
    <path fill="#E44D26" d="M19.037 113.876L9.032 1.661h109.936l-10.016 112.198-45.019 12.48z" />
    <path fill="#F16529" d="M64 116.8l36.378-10.086 8.559-95.878H64z" />
    <path fill="#EBEBEB" d="M64 52.455H45.788L44.53 38.361H64V24.599H29.489l.33 3.692 3.382 37.927H64zm0 35.743l-.061.017-15.327-4.14-.979-10.975H33.816l1.928 21.609 28.193 7.826.063-.017z" />
    <path fill="#FFFFFF" d="M63.952 52.455v13.763h16.947l-1.597 17.849-15.35 4.143v14.319l28.215-7.82.207-2.325 3.234-36.233.335-3.696h-3.708zm0-27.856v13.762h33.244l.276-3.092.628-6.978.329-3.692z" />
  </svg>
);

const JsOfficialIcon: React.FC = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="48" height="48" aria-label="JavaScript">
    <rect width="128" height="128" rx="10" fill="#F7DF1E" />
    <path fill="#1E1E1E" d="M33.9 104.2l9.8-5.9c1.9 3.4 3.6 6.2 7.7 6.2 3.9 0 6.4-1.5 6.4-7.5V56.4h12v40.9c0 12.4-7.3 18-17.9 18-9.6 0-15.1-5-18-11.1zm42.8-1.3l9.8-5.7c2.6 4.2 5.9 7.3 11.9 7.3 5 0 8.2-2.5 8.2-5.9 0-4.1-3.3-5.6-8.7-8l-3-1.3c-8.7-3.7-14.4-8.3-14.4-18.1 0-9 6.9-15.9 17.6-15.9 7.6 0 13.1 2.7 17.1 9.6l-9.4 6c-2.1-3.7-4.3-5.2-7.7-5.2-3.5 0-5.7 2.2-5.7 5.2 0 3.6 2.2 5.1 7.4 7.3l3 1.3c10.2 4.4 16 8.9 16 18.9 0 10.9-8.5 16.8-20 16.8-11.2 0-18.4-5.3-22-12.3z" />
  </svg>
);

function renderThumbnail(tpl: TemplateDefinition, title: string): React.ReactNode {
  const thumb = tpl.thumbnail;
  if (typeof thumb === 'string' && thumb.trim()) {
    return <img src={thumb} alt={title} loading="lazy" decoding="async" />;
  }
  const cfg = thumb as TemplateThumbnailConfig | undefined;
  const imgUrl = cfg?.urls?.[0];
  if (imgUrl) {
    return <img src={imgUrl} alt={title} loading="lazy" decoding="async" />;
  }

  // Show ONLY each built-in template's own icon (matching packages/templates/<id>/icon.svg)
  if (tpl.id === 'html') {
    return (
      <div
        className="ms-tpl-thumb"
        style={{ background: 'linear-gradient(135deg, #1b1f2a, #262b38)' }}
      >
        <div className="ms-tpl-thumb-icons">
          <Html5OfficialIcon />
        </div>
      </div>
    );
  }
  if (tpl.id === 'vanilla-js') {
    return (
      <div
        className="ms-tpl-thumb"
        style={{ background: 'linear-gradient(135deg, #1b1f24, #2a2819)' }}
      >
        <div className="ms-tpl-thumb-icons">
          <JsOfficialIcon />
        </div>
      </div>
    );
  }

  const grad = cfg?.gradient || ['#334155', '#0f172a'];
  const glyph = cfg?.glyph || title.slice(0, 2).toUpperCase();
  const accent = cfg?.accent || '#ffffff';

  return (
    <div
      className="ms-tpl-thumb"
      style={{
        background: `linear-gradient(135deg, ${grad[0]}, ${grad[1]})`,
        color: accent,
      }}
    >
      <span className="ms-tpl-thumb-glyph">{glyph}</span>
    </div>
  );
}

export const TemplatePageModal: React.FC = () => {
  const locale = useLocale();
  const isOpen = useTemplateStore((s) => s.isOpen);
  const activeTab = useTemplateStore((s) => s.activeTab);
  const selectedTemplateId = useTemplateStore((s) => s.selectedTemplateId);
  const templates = useTemplateStore((s) => s.templates);
  const isLoadingRemote = useTemplateStore((s) => s.isLoadingRemote);

  const closeTemplates = useTemplateStore((s) => s.closeTemplates);
  const setActiveTab = useTemplateStore((s) => s.setActiveTab);
  const selectTemplate = useTemplateStore((s) => s.selectTemplate);
  const loadRemoteCatalog = useTemplateStore((s) => s.loadRemoteCatalog);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<TemplateCategoryId>('all');
  const [closing, setClosing] = useState(false);

  // Pull-down refresh state (auto-runs on open + manual pull at scrollTop <= 0)
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pullOffsetPx, setPullOffsetPx] = useState(0);
  const [isPulling, setIsPulling] = useState(false);
  const refreshRunRef = useRef(0);
  const templatesPaneRef = useRef<HTMLDivElement>(null);
  const labsPaneRef = useRef<HTMLDivElement>(null);

  // Smooth GPU swipe state for Starter Templates | Labs tabs
  const dragStartRef = useRef<{
    x: number;
    y: number;
    locked: 'x' | 'y' | 'pull' | null;
    canPull: boolean;
  } | null>(null);
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const runPullRefresh = useCallback(async () => {
    const runId = ++refreshRunRef.current;
    setIsRefreshing(true);
    setPullOffsetPx(REFRESH_SLOT_HEIGHT);
    const startMs = performance.now();
    try {
      await loadRemoteCatalog(true);
    } catch {
      /* remoteError is already stored */
    }
    const elapsed = performance.now() - startMs;
    if (elapsed < MIN_REFRESH_ANIM_MS) {
      await new Promise((resolve) => setTimeout(resolve, MIN_REFRESH_ANIM_MS - elapsed));
    }
    if (refreshRunRef.current !== runId) return;
    setIsRefreshing(false);
    setPullOffsetPx(0);
  }, [loadRemoteCatalog]);

  // Auto-refresh with morphing loader whenever Template Page opens
  useEffect(() => {
    if (!isOpen) {
      refreshRunRef.current += 1;
      setIsRefreshing(false);
      setPullOffsetPx(0);
      setIsPulling(false);
      return;
    }
    void runPullRefresh();
  }, [isOpen, runPullRefresh]);

  const handleClose = useCallback(() => {
    setClosing(true);
    setTimeout(() => {
      setClosing(false);
      closeTemplates();
    }, 180);
  }, [closeTemplates]);

  // Register hardware back button stack handler (detail -> close overlay)
  useEffect(() => {
    if (!isOpen) return;
    const id = 'template-page-modal';
    useBackButtonStore.getState().push(id, () => {
      const st = useTemplateStore.getState();
      if (st.selectedTemplateId) {
        st.selectTemplate(null);
        return true;
      }
      handleClose();
      return true;
    });
    return () => {
      useBackButtonStore.getState().remove(id);
    };
  }, [isOpen, handleClose]);

  // ESC closes detail or overlay on desktop/keyboard
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (selectedTemplateId) {
        selectTemplate(null);
      } else {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, selectedTemplateId, selectTemplate, handleClose]);

  const filteredTemplates = useMemo(
    () => filterTemplates(templates, category, query, locale),
    [templates, category, query, locale],
  );

  const selectedTemplate = useMemo(
    () => (selectedTemplateId ? templates.find((item) => item.id === selectedTemplateId) ?? null : null),
    [templates, selectedTemplateId],
  );

  const handlePagerTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (!touch) return;
    const activePane = activeTab === 'templates' ? templatesPaneRef.current : labsPaneRef.current;
    const canPull = (activePane?.scrollTop ?? 0) <= 0;
    dragStartRef.current = { x: touch.clientX, y: touch.clientY, locked: null, canPull };
    setIsDragging(false);
    setDragOffsetPx(0);
    setIsPulling(false);
  };

  const handlePagerTouchMove = (e: React.TouchEvent) => {
    const start = dragStartRef.current;
    if (!start || e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;

    if (!start.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        start.locked = 'x';
      } else if (dy > 0 && start.canPull && !isRefreshing) {
        start.locked = 'pull';
      } else {
        start.locked = 'y';
      }
    }

    if (start.locked === 'pull') {
      const damped = Math.min(82, Math.max(0, dy * 0.56));
      setIsPulling(true);
      setPullOffsetPx(damped);
      return;
    }

    if (start.locked !== 'x') return;

    // Slight resistance past edges
    const atEdge =
      (activeTab === 'templates' && dx > 0) || (activeTab === 'labs' && dx < 0);
    setIsDragging(true);
    setDragOffsetPx(atEdge ? dx * 0.28 : dx);
  };

  const handlePagerTouchEnd = () => {
    const start = dragStartRef.current;
    dragStartRef.current = null;
    if (start?.locked === 'pull') {
      const shouldTrigger = pullOffsetPx >= PULL_TRIGGER_PX && !isRefreshing;
      setIsPulling(false);
      if (shouldTrigger) {
        void runPullRefresh();
      } else if (!isRefreshing) {
        setPullOffsetPx(0);
      }
    } else if (start?.locked === 'x') {
      const threshold = 64;
      if (activeTab === 'templates' && dragOffsetPx < -threshold) {
        setActiveTab('labs');
      } else if (activeTab === 'labs' && dragOffsetPx > threshold) {
        setActiveTab('templates');
      }
    }
    setIsDragging(false);
    setDragOffsetPx(0);
  };

  if (!isOpen) return null;

  const baseTranslatePct = activeTab === 'labs' ? -50 : 0;
  const effectivePullY = isRefreshing ? REFRESH_SLOT_HEIGHT : pullOffsetPx;
  const loaderProgress = isRefreshing ? 1 : Math.min(1, pullOffsetPx / PULL_TRIGGER_PX);
  const trackTransform = isDragging
    ? `translate3d(calc(${baseTranslatePct}% + ${dragOffsetPx}px), ${effectivePullY}px, 0)`
    : `translate3d(${baseTranslatePct}%, ${effectivePullY}px, 0)`;

  return (
    <div
      className={`ms-tpl-overlay${closing ? ' ms-tpl-overlay--closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={t('Starter Templates')}
    >
      <div className="ms-tpl-stack">
        {/* Screen 1: Home (Tabs + Search + Chips + Grid / Labs) */}
        <div
          className={`ms-tpl-screen${selectedTemplate ? ' ms-tpl-screen--home-shifted' : ''}`}
        >
          <div className="ms-tpl-header">
            <div className="ms-tpl-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'templates'}
                className={`ms-tpl-tab${activeTab === 'templates' ? ' ms-tpl-tab--active' : ''}`}
                onClick={() => setActiveTab('templates')}
              >
                {t('Starter Templates')}
                {activeTab === 'templates' && <span className="ms-tpl-tab-indicator" />}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'labs'}
                className={`ms-tpl-tab${activeTab === 'labs' ? ' ms-tpl-tab--active' : ''}`}
                onClick={() => setActiveTab('labs')}
              >
                {t('Labs')}
                {activeTab === 'labs' && <span className="ms-tpl-tab-indicator" />}
              </button>
            </div>
            <div className="ms-tpl-header-actions">
              <button
                type="button"
                className="ms-tpl-icon-btn"
                onClick={() => void runPullRefresh()}
                disabled={isRefreshing}
                aria-label={t('Refresh templates')}
                title={t('Refresh')}
              >
                <Icon name="refresh" size={18} />
              </button>
              <button
                type="button"
                className="ms-tpl-icon-btn"
                onClick={handleClose}
                aria-label={t('Close')}
              >
                <Icon name="close" size={18} />
              </button>
            </div>
          </div>

          <div
            className="ms-tpl-pager-viewport"
            onTouchStart={handlePagerTouchStart}
            onTouchMove={handlePagerTouchMove}
            onTouchEnd={handlePagerTouchEnd}
            onTouchCancel={handlePagerTouchEnd}
          >
            {/* Chrome-style morphing circular loader revealed when container slides down */}
            <div className="ms-tpl-refresh-slot" aria-hidden={!isRefreshing && pullOffsetPx <= 2}>
              {(isRefreshing || pullOffsetPx > 2) && (
                <MorphCircleLoader
                  size={34}
                  active={isRefreshing}
                  pullProgress={loaderProgress}
                />
              )}
            </div>

            <div
              className="ms-tpl-pager-track"
              style={{
                transform: trackTransform,
                transition:
                  isDragging || isPulling
                    ? 'none'
                    : 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            >
              {/* Pane 1: Starter Templates */}
              <div ref={templatesPaneRef} className="ms-tpl-pager-pane">
                <div className="ms-tpl-toolbar">
                  <div className="ms-tpl-search">
                    <Icon name="search" size={15} />
                    <input
                      type="search"
                      value={query}
                      placeholder={t('Search templates')}
                      aria-label={t('Search templates')}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    {query && (
                      <button
                        type="button"
                        className="ms-tpl-icon-btn"
                        style={{ width: 28, height: 28, minWidth: 28 }}
                        onClick={() => setQuery('')}
                        aria-label={t('Clear search')}
                      >
                        <Icon name="close" size={14} />
                      </button>
                    )}
                  </div>

                  <div className="ms-tpl-chips" role="tablist" aria-label={t('Categories')}>
                    {TEMPLATE_CATEGORIES.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        role="tab"
                        aria-selected={category === cat.id}
                        className={`ms-tpl-chip${category === cat.id ? ' ms-tpl-chip--active' : ''}`}
                        onClick={() => setCategory(cat.id)}
                      >
                        {t(cat.label)}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredTemplates.length === 0 && !isLoadingRemote ? (
                  <div className="ms-tpl-empty-search">
                    <Icon name="search" size={28} />
                    <div>{t('No templates match your search.')}</div>
                  </div>
                ) : (
                  <div className="ms-tpl-grid">
                    {filteredTemplates.map((tpl) => {
                      const title = getLocalizedTemplateText(tpl.title, locale);
                      const extSummary = getSuggestedExtensionDisplayNames(tpl.extensions);
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          className="ms-tpl-card"
                          onClick={() => selectTemplate(tpl.id)}
                        >
                          <div className="ms-tpl-thumb">{renderThumbnail(tpl, title)}</div>
                          <div className="ms-tpl-card-body">
                            <div className="ms-tpl-card-title">{title}</div>
                            {extSummary && (
                              <div className="ms-tpl-card-sub">
                                {t('Installs: {0}', extSummary)}
                              </div>
                            )}
                            <div className="ms-tpl-card-meta">
                              <span className="ms-tpl-meta-tag">
                                {tpl.estimate?.needsNetwork ? t('Needs network') : t('Offline')}
                              </span>
                              {tpl.estimate?.sizeMB ? (
                                <span className="ms-tpl-meta-tag">~{tpl.estimate.sizeMB} MB</span>
                              ) : null}
                            </div>
                          </div>
                        </button>
                      );
                    })}

                    {/* Skeleton placeholder cards while fetching remote catalog */}
                    {isLoadingRemote &&
                      Array.from({ length: 6 }).map((_, idx) => (
                        <div key={`skel-${idx}`} className="ms-tpl-card" aria-hidden="true">
                          <div className="ms-tpl-thumb ms-tpl-skeleton-block" />
                          <div className="ms-tpl-card-body">
                            <div
                              className="ms-tpl-skeleton-block ms-tpl-skeleton-line"
                              style={{ width: '72%', marginTop: 0 }}
                            />
                            <div
                              className="ms-tpl-skeleton-block ms-tpl-skeleton-line"
                              style={{ width: '92%' }}
                            />
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>

              {/* Pane 2: Labs Placeholder */}
              <div ref={labsPaneRef} className="ms-tpl-pager-pane">
                <div className="ms-tpl-labs-empty">
                  <svg
                    className="ms-tpl-labs-icon"
                    width="84"
                    height="84"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M9 3h6" />
                    <path d="M10 3v6.5L5.2 18.2A2 2 0 0 0 6.9 21h10.2a2 2 0 0 0 1.7-2.8L14 9.5V3" />
                    <path d="M7.5 15h9" />
                    <circle cx="11" cy="18" r="0.8" fill="currentColor" />
                    <circle cx="14" cy="17" r="0.6" fill="currentColor" />
                  </svg>
                  <div className="ms-tpl-labs-title">
                    {t('Sorry, come later — we are preparing this soon')}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Screen 2: Template Detail View (slide-in stack) */}
        <div
          className={`ms-tpl-screen ${selectedTemplate ? 'ms-tpl-screen--detail-enter' : 'ms-tpl-screen--detail-hidden'}`}
        >
          {selectedTemplate && (
            <TemplateDetailView
              template={selectedTemplate}
              onBack={() => selectTemplate(null)}
              onCompleted={handleClose}
            />
          )}
        </div>
      </div>
    </div>
  );
};
