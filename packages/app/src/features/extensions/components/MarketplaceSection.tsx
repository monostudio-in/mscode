// src/features/extensions/components/MarketplaceSection.tsx
import React, { useEffect, useRef } from 'react';
import { useExtensionStore } from '../store/extensionStore';
import { getSections } from '../store/selectors';
import { ExtensionCard } from './ExtensionCard';
import { ExtensionSkeletonList } from './ExtensionSkeleton';
import { useTabStore } from '@/store/tabStore';
import { t, useLocale } from '@/core/l10n';

export const MarketplaceSection: React.FC = () => {
  useLocale();
  const allExtensions = useExtensionStore((s) => s.allExtensions);
  const records = useExtensionStore((s) => s.records);
  const filter = useExtensionStore((s) => s.filter);
  const installingMap = useExtensionStore((s) => s.installingMap);
  const uninstallingMap = useExtensionStore((s) => s.uninstallingMap);
  const updatesAvailable = useExtensionStore((s) => s.updatesAvailable);
  const isCheckingUpdates = useExtensionStore((s) => s.isCheckingUpdates);
  const isLoadingMore = useExtensionStore((s) => s.isLoadingMore);
  const isSearchingMarketplace = useExtensionStore((s) => s.isSearchingMarketplace);
  const hasFetchedMarketplace = useExtensionStore((s) => s.hasFetchedMarketplace);
  const hasMore = useExtensionStore((s) => s.hasMore);
  const storePage = useExtensionStore((s) => s.storePage);
  const fetchMarketplace = useExtensionStore((s) => s.fetchMarketplace);
  const install = useExtensionStore((s) => s.install);
  const cancelInstall = useExtensionStore((s) => s.cancelInstall);
  const uninstall = useExtensionStore((s) => s.uninstall);
  const enable = useExtensionStore((s) => s.enable);
  const disable = useExtensionStore((s) => s.disable);
  const updateExtension = useExtensionStore((s) => s.updateExtension);

  const { addTab } = useTabStore();
  const { marketplace } = getSections(allExtensions, records, filter);

  const loaderRef = useRef<HTMLDivElement>(null);
  const initialFetchTriggeredRef = useRef(false);

  // Always load remote marketplace catalog on first open (do not skip just because a few extensions are installed)
  useEffect(() => {
    if (initialFetchTriggeredRef.current) return;
    if (hasFetchedMarketplace) {
      initialFetchTriggeredRef.current = true;
      return;
    }
    if (!isCheckingUpdates && !isLoadingMore) {
      initialFetchTriggeredRef.current = true;
      void fetchMarketplace(0, true);
    }
  }, [hasFetchedMarketplace, isCheckingUpdates, isLoadingMore, fetchMarketplace]);

  // ── 1. Intersection Observer for Infinite Scroll ──
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          if (hasFetchedMarketplace && hasMore && !isLoadingMore && !isCheckingUpdates && !filter.query.trim()) {
            void fetchMarketplace(storePage + 1);
          }
        }
      },
      { threshold: 0.1, rootMargin: '160px' },
    );

    if (loaderRef.current) observer.observe(loaderRef.current);
    return () => observer.disconnect();
  }, [hasFetchedMarketplace, hasMore, isLoadingMore, isCheckingUpdates, filter.query, storePage, fetchMarketplace]);

  // ── 2. Fallback Manual Scroll (Fractional pixel fix) ──
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    if (scrollHeight - Math.ceil(scrollTop) <= clientHeight + 160) {
      if (hasFetchedMarketplace && hasMore && !isLoadingMore && !isCheckingUpdates && !filter.query.trim()) {
        void fetchMarketplace(storePage + 1);
      }
    }
  };

  const handleOpenDetail = (id: string) => {
    const ext = allExtensions.find((e) => e.id === id);
    if (ext) addTab({ id: 'ms-ext-detail', type: 'extension' as any, title: ext.name, filePath: id, icon: 'extensions' });
  };

  const cardActions = {
    onInstall: install,
    onCancelInstall: cancelInstall,
    onUninstall: uninstall,
    onEnable: enable,
    onDisable: disable,
    onUpdate: updateExtension,
    onOpenDetail: handleOpenDetail,
  };

  const showInitialSkeleton =
    marketplace.length === 0 &&
    (!hasFetchedMarketplace || isCheckingUpdates || isLoadingMore || isSearchingMarketplace);

  const showBottomSkeleton =
    marketplace.length > 0 && (isLoadingMore || isSearchingMarketplace);

  return (
    <div style={{ height: '100%', overflowY: 'auto', paddingBottom: '20px' }} onScroll={handleScroll}>
      {showInitialSkeleton ? (
        <ExtensionSkeletonList count={6} />
      ) : marketplace.length === 0 ? (
        <div className="ms-ext-empty">{t('No extensions found.')}</div>
      ) : (
        marketplace.map((ext) => (
          <ExtensionCard
            key={ext.id}
            ext={ext}
            record={records[ext.id]}
            installProgress={installingMap[ext.id]}
            uninstallProgress={uninstallingMap[ext.id]}
            hasUpdate={!!updatesAvailable[ext.id]}
            {...cardActions}
          />
        ))
      )}

      {/* Scroll sentinel */}
      <div ref={loaderRef} style={{ height: '16px', width: '100%' }} />

      {/* ── Scroll / Search Skeleton Cards ── */}
      {showBottomSkeleton && <ExtensionSkeletonList count={3} />}

      {/* ── Safety Fallback Button ── */}
      {hasFetchedMarketplace && !isLoadingMore && !isCheckingUpdates && hasMore && !filter.query.trim() && (
        <div style={{ textAlign: 'center', padding: '10px 0 20px 0' }}>
          <button
            type="button"
            onClick={() => void fetchMarketplace(storePage + 1)}
            style={{
              background: 'transparent',
              border: '1px solid var(--ms-border-color)',
              color: 'var(--ms-text-faded)',
              padding: '6px 12px',
              borderRadius: '4px',
              cursor: 'pointer',
            }}
          >
            {t('Load More Extensions')}
          </button>
        </div>
      )}
    </div>
  );
};