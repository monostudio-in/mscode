// src/features/extensions/store/extensionStore.ts
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

import type { Extension, ExtensionFilter, ExtensionRecord, ExtensionManifest } from '../types';
import {
  fetchExtensionRegistry,
  hydrateRemoteExtensionNls,
  mapSlimCatalogRow,
  resolveMarketplaceExtensionSync,
  searchExtensionRegistry,
} from '../api/extensionApi';
import { syncExtensionConfigurations } from '../services/extensionConfigSync';
import {
  ExtensionHost,
  detectLanguageIdFromFilePath,
  matchesActivationEvent,
  shouldActivateOnStartup,
} from '../services/extensionHost';
import {
  installExtensionFromLocal,
  installExtensionFromCloudWithManifest,
} from '../services/extensionInstaller';
import {
  BUILTIN_EXTENSIONS,
  isBuiltinStoreDir,
  toBuiltinExtensionModel,
} from '../builtin/builtinExtensions';
import {
  loadManifestSafely,
  normalizeExtensionStoreDir,
  resolveExtensionStoragePath,
} from '../services/extensionLoader';
import {
  clearExtensionNlsState,
  formatExtensionIdFallback,
  getCachedRemoteExtensionNls,
  getRawExtensionManifest,
  hasNlsPlaceholders,
  reResolveExtensionsForLocale,
} from '../services/extensionNls';
import { getLocale, onDidChangeLocale, t } from '@/core/l10n';
import { fs } from '@/core/fileSystem';
import { supabase } from '@/core/server/supabaseClient';
import { useNotificationStore } from '@/store/notificationStore';
import { useModalStore } from '@/store/modalStore';
import { useThemeStore } from '@/core/theme/store/themeStore';
import { useTabStore, type Tab } from '@/store/tabStore';
import { msEvents } from '@/core/extensionAPI/events/EventManager';
import { isSafeModeActive } from '@/core/services/safeModeService';

export interface ExtensionInstallProgress {
  progress: number;
  stage: string;
  mode: 'install' | 'update';
}

export interface ExtensionUninstallProgress {
  progress: number; // 100 → 0 (drains right-to-left)
}

const installAbortControllers = new Map<string, AbortController>();

const MARKETPLACE_PAGE_SIZE = 20;

const isNewerVersion = (oldVer: string, newVer: string): boolean =>
  oldVer.localeCompare(newVer, undefined, { numeric: true, sensitivity: 'base' }) < 0;

const isLinkedDevRecord = (record?: ExtensionRecord): boolean => {
  if (!record) return false;
  if (record.state === 'installed-dev') return true;
  return Boolean(
    record.installedFrom &&
      (record.installedFrom.startsWith('/') || record.installedFrom.startsWith('file://')),
  );
};

const isEnabledRecord = (record?: ExtensionRecord): boolean =>
  Boolean(record && (record.state === 'installed-enabled' || record.state === 'installed-dev'));

function normalizeExtensionModel(ext: Partial<Extension> & { id: string; storeDir: string }): Extension {
  return {
    ...(ext as Extension),
    id: ext.id,
    name: typeof ext.name === 'string' && ext.name.trim() ? ext.name : ext.id,
    publisher: typeof ext.publisher === 'string' ? ext.publisher : '',
    description: typeof ext.description === 'string' ? ext.description : '',
    version: typeof ext.version === 'string' && ext.version.trim() ? ext.version : '1.0.0',
    category: ext.category || 'Other',
    tags: Array.isArray(ext.tags) ? ext.tags : [],
    activates: Array.isArray(ext.activates) ? ext.activates : [],
    storeDir: ext.storeDir,
    isBuiltIn: Boolean(ext.isBuiltIn),
    isVerified: Boolean(ext.isVerified),
    downloads: typeof ext.downloads === 'number' ? ext.downloads : 0,
    rating: typeof ext.rating === 'number' ? ext.rating : 0,
  };
}

function isFallbackOnlyLocalExtension(ext: Extension): boolean {
  const idFallback = formatExtensionIdFallback(ext.id);
  return (
    hasNlsPlaceholders(ext.name) ||
    hasNlsPlaceholders(ext.description) ||
    (ext.name === idFallback && !ext.description?.trim())
  );
}

function mergeInstalledWithRemote(
  existingExt: Extension,
  remoteExt: Extension,
  record?: ExtensionRecord,
): Extension {
  const preserveLocal = Boolean(record || existingExt.isBuiltIn);
  const resolvedStoreDir = normalizeExtensionStoreDir(
    record?.installedFrom || existingExt.storeDir || remoteExt.storeDir || remoteExt.id,
  );
  const idFallback = formatExtensionIdFallback(existingExt.id);

  const localHasRealName =
    preserveLocal &&
    typeof existingExt.name === 'string' &&
    existingExt.name.trim().length > 0 &&
    !hasNlsPlaceholders(existingExt.name) &&
    !(existingExt.name === idFallback && !hasNlsPlaceholders(remoteExt.name));

  const localHasRealDesc =
    preserveLocal &&
    typeof existingExt.description === 'string' &&
    existingExt.description.trim().length > 0 &&
    !hasNlsPlaceholders(existingExt.description);

  const localHasRealCategory =
    preserveLocal &&
    typeof existingExt.category === 'string' &&
    existingExt.category.trim().length > 0 &&
    !hasNlsPlaceholders(existingExt.category);

  const localHasRealContribs =
    preserveLocal &&
    existingExt.contributes &&
    Object.keys(existingExt.contributes).length > 0 &&
    !hasNlsPlaceholders(existingExt.contributes);

  return normalizeExtensionModel({
    ...existingExt,
    ...remoteExt,
    name: localHasRealName ? existingExt.name : remoteExt.name,
    description: localHasRealDesc ? existingExt.description : remoteExt.description,
    category: localHasRealCategory ? existingExt.category : remoteExt.category,
    publisher:
      (preserveLocal && existingExt.publisher) || remoteExt.publisher || '',
    tags:
      preserveLocal && Array.isArray(existingExt.tags) && existingExt.tags.length > 0
        ? existingExt.tags
        : remoteExt.tags || [],
    activates:
      preserveLocal && Array.isArray(existingExt.activates) && existingExt.activates.length > 0
        ? existingExt.activates
        : remoteExt.activates || [],
    main: (preserveLocal && existingExt.main) || remoteExt.main,
    contributes: localHasRealContribs ? existingExt.contributes : remoteExt.contributes,
    storeDir: resolvedStoreDir,
  });
}

interface ExtensionStoreState {
  allExtensions: Extension[];
  records: Record<string, ExtensionRecord>;
  updatesAvailable: Record<string, string>;
  installingMap: Record<string, ExtensionInstallProgress>;
  uninstallingMap: Record<string, ExtensionUninstallProgress>;

  isLoading: boolean;
  error: string | null;
  isCheckingUpdates: boolean;
  isLoadingMore: boolean;
  isSearchingMarketplace: boolean;
  hasFetchedMarketplace: boolean;
  storePage: number;
  hasMore: boolean;
  filter: ExtensionFilter;

  initExtensions: () => Promise<void>;
  loadExtensionManifests: () => Promise<void>;
  activateEnabledExtensions: () => Promise<void>;
  fetchMarketplace: (page?: number, forceRefresh?: boolean) => Promise<void>;
  searchMarketplace: (query: string) => Promise<void>;
  loadExtensions: () => Promise<void>;
  install: (id: string) => Promise<void>;
  ensureExtensionLoaded: (idOrPublisherId: string) => Promise<Extension | null>;
  installFromId: (idOrPublisherId: string) => Promise<{ ok: boolean; id: string; error?: string }>;
  cancelInstall: (id: string) => void;
  uninstall: (id: string, options?: { skipConfirm?: boolean }) => Promise<void>;
  enable: (id: string) => Promise<void>;
  disable: (id: string) => Promise<void>;
  enableAll: () => Promise<number>;
  disableAll: () => Promise<number>;
  reloadLinkedExtensions: () => Promise<number>;
  updateExtension: (id: string) => Promise<void>;
  installLocalExtension: (filePath: string) => Promise<void>;
  linkLocalExtension: (folderPath: string) => Promise<void>;
  setFilter: (partial: Partial<ExtensionFilter>) => void;
  wakeUpByEvent: (activationEvent: string) => Promise<void>;
  wakeUpForLanguage: (langId: string) => Promise<void>;
  wakeUpForOpenTabs: () => Promise<void>;
  refreshLocalizedManifests: () => Promise<void>;
}

export const useExtensionStore = create<ExtensionStoreState>()(
  persist(
    (set, get) => {
      const syncConfigs = (
        exts: Extension[],
        recs: Record<string, ExtensionRecord>,
        opts?: { silentL10n?: boolean },
      ) =>
        syncExtensionConfigurations(exts, recs, {
          ...opts,
          wakeUpCommand: (event) => get().wakeUpByEvent(event),
        });

      const hydrateUnresolvedMarketplace = async (candidates: Extension[]) => {
        const targets = candidates.filter(
          (ext) =>
            !ext.isBuiltIn &&
            ext.fileUrl &&
            (hasNlsPlaceholders(ext.name) ||
              hasNlsPlaceholders(ext.description) ||
              hasNlsPlaceholders(ext.contributes) ||
              isFallbackOnlyLocalExtension(ext) ||
              (hasNlsPlaceholders(getRawExtensionManifest(ext.id)) &&
                !getCachedRemoteExtensionNls(ext.id, ext.version))),
        );
        if (targets.length === 0) return;

        await Promise.all(
          targets.map(async (ext) => {
            try {
              const hydrated = await hydrateRemoteExtensionNls(ext);
              if (!hydrated) return;

              const latest = get();
              let updatedRecordContribs = false;
              const nextExts = latest.allExtensions.map((cur) => {
                if (cur.id !== hydrated.id) return cur;
                const nextName =
                  !hasNlsPlaceholders(hydrated.name) && hydrated.name
                    ? hydrated.name
                    : cur.name;
                const nextDesc =
                  !hasNlsPlaceholders(hydrated.description) && hydrated.description
                    ? hydrated.description
                    : cur.description;
                const nextCat =
                  !hasNlsPlaceholders(hydrated.category) && hydrated.category
                    ? hydrated.category
                    : cur.category;
                const nextContribs =
                  hydrated.contributes && !hasNlsPlaceholders(hydrated.contributes)
                    ? hydrated.contributes
                    : cur.contributes;

                if (latest.records[cur.id] && nextContribs !== cur.contributes) {
                  updatedRecordContribs = true;
                }

                return normalizeExtensionModel({
                  ...cur,
                  name: nextName,
                  description: nextDesc,
                  category: nextCat,
                  publisher: hydrated.publisher || cur.publisher,
                  tags: Array.isArray(hydrated.tags) && hydrated.tags.length > 0 ? hydrated.tags : cur.tags,
                  activates:
                    Array.isArray(hydrated.activates) && hydrated.activates.length > 0
                      ? hydrated.activates
                      : cur.activates,
                  contributes: nextContribs,
                });
              });

              set({ allExtensions: nextExts });
              if (updatedRecordContribs) {
                await syncConfigs(nextExts, latest.records, { silentL10n: true });
              }
            } catch {
              /* ignore per-extension hydration errors */
            }
          }),
        );
      };

      return {
        allExtensions: [],
        records: {},
        updatesAvailable: {},
        installingMap: {},
        uninstallingMap: {},
        filter: { query: '', category: 'All' },
        isLoading: false,
        error: null,
        isCheckingUpdates: false,
        isLoadingMore: false,
        isSearchingMarketplace: false,
        hasFetchedMarketplace: false,
        storePage: 0,
        hasMore: true,

        loadExtensionManifests: async () => {
          if (get().allExtensions.length > 0) return;

          set({ isLoading: true, error: null });

          const persistedRecords: Record<string, ExtensionRecord> = { ...get().records };
          const seenIds = new Set<string>();
          let recordsChanged = false;

          const builtinTasks: Array<() => Promise<Extension>> = [];
          for (const builtin of BUILTIN_EXTENSIONS) {
            const existing = persistedRecords[builtin.id];
            if (!existing) {
              persistedRecords[builtin.id] = {
                state: 'installed-enabled',
                installedAt: Date.now(),
                version: builtin.manifest.version || '1.0.0',
                installedFrom: builtin.storeDir,
              };
              recordsChanged = true;
            } else if (
              isBuiltinStoreDir(existing.installedFrom) &&
              existing.version !== builtin.manifest.version
            ) {
              persistedRecords[builtin.id] = {
                ...existing,
                version: builtin.manifest.version || existing.version,
                installedFrom: builtin.storeDir,
              };
              recordsChanged = true;
            }

            if (!existing || isBuiltinStoreDir(existing.installedFrom)) {
              const baseModel = toBuiltinExtensionModel(builtin);
              seenIds.add(builtin.id);
              builtinTasks.push(async () => {
                try {
                  const loc = (await loadManifestSafely(builtin.storeDir)) as ExtensionManifest;
                  return normalizeExtensionModel({
                    ...baseModel,
                    name: loc.name,
                    description: loc.description,
                    category: loc.category,
                    contributes: (loc as any).contributes ?? baseModel.contributes,
                  });
                } catch {
                  return normalizeExtensionModel(baseModel);
                }
              });
            }
          }

          const installedTasks: Array<() => Promise<Extension | null>> = [];
          for (const [id, record] of Object.entries(persistedRecords)) {
            if (seenIds.has(id)) continue;
            if (isBuiltinStoreDir(record.installedFrom)) {
              delete persistedRecords[id];
              recordsChanged = true;
              continue;
            }
            const normalizedDir = normalizeExtensionStoreDir(record.installedFrom);
            if (normalizedDir && normalizedDir !== record.installedFrom) {
              persistedRecords[id] = { ...record, installedFrom: normalizedDir };
              recordsChanged = true;
            }
            installedTasks.push(async () => {
              try {
                const manifest = (await loadManifestSafely(normalizedDir)) as ExtensionManifest;
                return normalizeExtensionModel({
                  ...manifest,
                  id,
                  storeDir: normalizedDir,
                  downloads: 0,
                  rating: 0,
                  isBuiltIn: false,
                  isVerified: false,
                  zipSize: isLinkedDevRecord(record) ? 'Linked' : 'Local',
                });
              } catch (err) {
                console.error(`[ExtensionStore] Failed to restore ${id}:`, err);
                return null;
              }
            });
          }

          // Bounded concurrency (6) avoids saturating the Capacitor bridge while cutting boot wait
          const runWithConcurrency = async <T,>(
            tasks: Array<() => Promise<T>>,
            limit = 6,
          ): Promise<T[]> => {
            const results: T[] = new Array(tasks.length);
            let nextIndex = 0;
            const worker = async () => {
              while (nextIndex < tasks.length) {
                const idx = nextIndex++;
                results[idx] = await tasks[idx]!();
              }
            };
            const count = Math.min(limit, tasks.length);
            await Promise.all(Array.from({ length: count }, () => worker()));
            return results;
          };

          const allTasks: Array<() => Promise<Extension | null>> = [...builtinTasks, ...installedTasks];
          const loaded = await runWithConcurrency(allTasks, 6);
          const localExtensions = loaded.filter((e): e is Extension => e !== null);

          set({
            allExtensions: localExtensions,
            ...(recordsChanged ? { records: persistedRecords } : {}),
            isLoading: false,
          });
          await syncConfigs(localExtensions, persistedRecords);
        },

        activateEnabledExtensions: async () => {
          if (isSafeModeActive()) {
            console.info('[ExtensionStore] Safe Mode active — skipping ExtensionHost startup activation.');
            return;
          }
          const { records, allExtensions } = get();
          await ExtensionHost.initAllEnabledExtensions(records, allExtensions);
        },

        initExtensions: async () => {
          await get().loadExtensionManifests();
          await get().activateEnabledExtensions();
        },

        fetchMarketplace: async (page = 0, forceRefresh = false) => {
          const state = get();
          if (page === 0 && forceRefresh && state.isCheckingUpdates) return;
          if ((page > 0 || !forceRefresh) && state.isLoadingMore) return;

          if (page === 0 && forceRefresh) set({ isCheckingUpdates: true, error: null });
          else set({ isLoadingMore: true, error: null });

          try {
            const data = await fetchExtensionRegistry(page, MARKETPLACE_PAGE_SIZE);
            const currentExts = get().allExtensions;
            const mergedExts = [...currentExts];
            const updates = { ...get().updatesAvailable };
            const persistedRecords = get().records;
            let addedCount = 0;

            for (const remoteExt of data) {
              const normalizedRemote = normalizeExtensionModel(remoteExt);
              const idx = mergedExts.findIndex((e) => e.id === normalizedRemote.id);

              if (idx >= 0) {
                const existingExt = mergedExts[idx];
                const record = persistedRecords[normalizedRemote.id];
                const merged = mergeInstalledWithRemote(existingExt, normalizedRemote, record);
                mergedExts[idx] = merged;

                if (forceRefresh && record && isNewerVersion(record.version, normalizedRemote.version)) {
                  updates[normalizedRemote.id] = normalizedRemote.version;
                  const displayName = !hasNlsPlaceholders(merged.name)
                    ? merged.name
                    : normalizedRemote.name;
                  const updateNotifId = `ext-update-${normalizedRemote.id}`;
                  useNotificationStore.getState().addNotification({
                    id: updateNotifId,
                    type: 'info',
                    title: t('Update Available'),
                    message: t('{0} has a new version.', displayName),
                    source: t('Marketplace'),
                    iconUrl: normalizedRemote.icon,
                    actions: [
                      {
                        label: t('Update'),
                        variant: 'type1',
                        onClick: () => {
                          useNotificationStore.getState().removeNotification(updateNotifId);
                          void get().updateExtension(normalizedRemote.id);
                        },
                      },
                    ],
                  });
                }
              } else {
                mergedExts.push(normalizedRemote);
                addedCount++;
              }
            }

            const builtInRecords: Record<string, ExtensionRecord> = {};
            for (const ext of mergedExts) {
              if (ext.isBuiltIn && !persistedRecords[ext.id]) {
                builtInRecords[ext.id] = {
                  state: 'installed-enabled',
                  installedAt: Date.now(),
                  version: ext.version,
                  installedFrom: normalizeExtensionStoreDir(ext.storeDir),
                };
              }
            }
            if (Object.keys(builtInRecords).length > 0) {
              set({ records: { ...builtInRecords, ...persistedRecords } });
            }

            set({
              allExtensions: mergedExts,
              storePage: page,
              hasMore: data.length >= MARKETPLACE_PAGE_SIZE && (page === 0 || addedCount > 0),
              updatesAvailable: updates,
              isCheckingUpdates: false,
              isLoadingMore: false,
              hasFetchedMarketplace: true,
            });

            void hydrateUnresolvedMarketplace(mergedExts);
          } catch (e: any) {
            set({
              error: e.message,
              isCheckingUpdates: false,
              isLoadingMore: false,
              hasFetchedMarketplace: true,
            });
          }
        },

        searchMarketplace: async (query: string) => {
          const trimmed = query.trim();
          if (!trimmed) {
            set({ isSearchingMarketplace: false });
            return;
          }
          set({ isSearchingMarketplace: true });
          try {
            const results = await searchExtensionRegistry(trimmed, 50);
            if (get().filter.query.trim().toLowerCase() !== trimmed.toLowerCase()) {
              return;
            }
            if (results.length > 0) {
              const currentExts = get().allExtensions;
              const mergedExts = [...currentExts];
              const persistedRecords = get().records;
              for (const remoteExt of results) {
                const normalizedRemote = normalizeExtensionModel(remoteExt);
                const idx = mergedExts.findIndex((e) => e.id === normalizedRemote.id);
                if (idx >= 0) {
                  mergedExts[idx] = mergeInstalledWithRemote(
                    mergedExts[idx],
                    normalizedRemote,
                    persistedRecords[normalizedRemote.id],
                  );
                } else {
                  mergedExts.push(normalizedRemote);
                }
              }
              set({ allExtensions: mergedExts, isSearchingMarketplace: false });
              void hydrateUnresolvedMarketplace(results);
            } else {
              set({ isSearchingMarketplace: false });
            }
          } catch {
            if (get().filter.query.trim().toLowerCase() === trimmed.toLowerCase()) {
              set({ isSearchingMarketplace: false });
            }
          }
        },

        loadExtensions: async () => {
          set({ isLoading: true, error: null });
          try {
            const data = await fetchExtensionRegistry(0, MARKETPLACE_PAGE_SIZE);
            const mergedExts = data.map((ext) => normalizeExtensionModel(ext));
            const persistedRecords = get().records;
            const builtInRecords: Record<string, ExtensionRecord> = {};
            const updates: Record<string, string> = {};

            for (const [id, record] of Object.entries(persistedRecords)) {
              const remoteIdx = mergedExts.findIndex((e) => e.id === id);
              const remoteExt = remoteIdx >= 0 ? mergedExts[remoteIdx] : undefined;
              const normalizedDir = normalizeExtensionStoreDir(record.installedFrom);

              let localManifest: ExtensionManifest | null = null;
              try {
                localManifest = (await loadManifestSafely(normalizedDir)) as ExtensionManifest;
              } catch (err) {
                if (!remoteExt) {
                  console.error(`[ExtensionStore] Failed to restore ${id}:`, err);
                }
              }

              if (!remoteExt) {
                if (localManifest) {
                  mergedExts.push(
                    normalizeExtensionModel({
                      ...localManifest,
                      id,
                      storeDir: normalizedDir,
                      downloads: 0,
                      rating: 0,
                      isBuiltIn: false,
                      isVerified: false,
                      zipSize: isLinkedDevRecord(record) ? 'Linked' : 'Local',
                    }),
                  );
                }
              } else {
                if (localManifest) {
                  const localExt = normalizeExtensionModel({
                    ...localManifest,
                    id,
                    storeDir: normalizedDir,
                  });
                  mergedExts[remoteIdx] = mergeInstalledWithRemote(localExt, remoteExt, record);
                }

                if (isNewerVersion(record.version, remoteExt.version)) {
                  updates[id] = remoteExt.version;
                  const displayName = mergedExts[remoteIdx].name || remoteExt.name;
                  const updateNotifId = `ext-update-${id}`;
                  useNotificationStore.getState().addNotification({
                    id: updateNotifId,
                    type: 'info',
                    title: t('Update Available'),
                    message: t('{0} has a new version (v{1}).', displayName, remoteExt.version),
                    source: t('Marketplace'),
                    iconUrl: remoteExt.icon,
                    actions: [
                      {
                        label: t('Update Now'),
                        variant: 'type1',
                        onClick: () => {
                          useNotificationStore.getState().removeNotification(updateNotifId);
                          void get().updateExtension(id);
                        },
                      },
                    ],
                  });
                }
              }
            }

            for (const ext of mergedExts) {
              if (ext.isBuiltIn && !persistedRecords[ext.id]) {
                builtInRecords[ext.id] = {
                  state: 'installed-enabled',
                  installedAt: Date.now(),
                  version: ext.version,
                  installedFrom: normalizeExtensionStoreDir(ext.storeDir),
                };
              }
            }

            const finalRecords = { ...builtInRecords, ...persistedRecords };
            set({
              allExtensions: mergedExts,
              storePage: 0,
              hasMore: data.length >= MARKETPLACE_PAGE_SIZE,
              isLoading: false,
              records: finalRecords,
              updatesAvailable: updates,
            });
            await syncConfigs(mergedExts, finalRecords);
            if (!isSafeModeActive()) {
              await ExtensionHost.initAllEnabledExtensions(finalRecords, mergedExts);
              await get().wakeUpForOpenTabs();
            }
            void hydrateUnresolvedMarketplace(mergedExts);
          } catch {
            set({ isLoading: false, error: t('Failed to load extensions.') });
          }
        },

        cancelInstall: (id) => {
          const controller = installAbortControllers.get(id);
          if (controller) {
            controller.abort();
            installAbortControllers.delete(id);
          }
          set((prev) => {
            if (!prev.installingMap[id]) return prev;
            const nextMap = { ...prev.installingMap };
            delete nextMap[id];
            return {
              installingMap: nextMap,
              isLoading: Object.keys(nextMap).length > 0 ? prev.isLoading : false,
            };
          });
        },

        ensureExtensionLoaded: async (idOrPublisherId: string): Promise<Extension | null> => {
          const trimmed = String(idOrPublisherId || '').trim();
          if (!trimmed) return null;

          // Accept both `id` and `publisher.id` formats (marketplace table stores them separately).
          const candidates = [trimmed];
          const firstDot = trimmed.indexOf('.');
          if (firstDot > 0 && firstDot < trimmed.length - 1) {
            candidates.push(trimmed.slice(firstDot + 1));
          }

          const existingList = get().allExtensions;
          for (const candidate of candidates) {
            const found = existingList.find((e) => e.id === candidate);
            if (found) return found;
          }

          // Fallback: query Supabase RPC `get_extension_detail` for each candidate
          const activeLocale = getLocale();
          for (const candidate of candidates) {
            try {
              const { data: rpcData } = await supabase.rpc('get_extension_detail', {
                p_ext_id: candidate,
              });
              if (rpcData && typeof rpcData === 'object' && (rpcData as any).id) {
                const mapped = mapSlimCatalogRow(rpcData, activeLocale);
                set((prev) => {
                  if (prev.allExtensions.some((e) => e.id === mapped.id)) return prev;
                  return { allExtensions: [...prev.allExtensions, mapped] };
                });
                return mapped;
              }
            } catch {
              /* try next candidate */
            }
          }

          return null;
        },

        installFromId: async (idOrPublisherId: string) => {
          const trimmed = String(idOrPublisherId || '').trim();
          if (!trimmed) return { ok: false, id: '', error: t('Extension ID is required.') };

          const resolved = await get().ensureExtensionLoaded(trimmed);
          if (!resolved) {
            return {
              ok: false,
              id: trimmed,
              error: t('Extension "{0}" not found in marketplace.', trimmed),
            };
          }

          const record = get().records[resolved.id];
          if (
            record &&
            (record.state === 'installed-enabled' ||
              record.state === 'installed-disabled' ||
              record.state === 'installed-dev')
          ) {
            return { ok: true, id: resolved.id };
          }

          await get().install(resolved.id);
          const nextRecord = get().records[resolved.id];
          if (
            nextRecord &&
            (nextRecord.state === 'installed-enabled' ||
              nextRecord.state === 'installed-disabled' ||
              nextRecord.state === 'installed-dev')
          ) {
            return { ok: true, id: resolved.id };
          }
          return {
            ok: false,
            id: resolved.id,
            error: get().error || t('Failed to install "{0}".', resolved.id),
          };
        },

        install: async (id) => {
          if (get().installingMap[id]) return;
          const controller = new AbortController();
          installAbortControllers.set(id, controller);

          const updateProgress = (progress: number, stage: string) => {
            if (controller.signal.aborted) return;
            set((prev) => ({
              installingMap: {
                ...prev.installingMap,
                [id]: { progress, stage, mode: 'install' },
              },
            }));
          };

          const clearInstalling = (errorMsg?: string) => {
            installAbortControllers.delete(id);
            set((prev) => {
              const nextMap = { ...prev.installingMap };
              delete nextMap[id];
              return {
                installingMap: nextMap,
                isLoading: Object.keys(nextMap).length > 0,
                ...(errorMsg !== undefined ? { error: errorMsg } : {}),
              };
            });
          };

          set((prev) => ({
            isLoading: true,
            error: null,
            installingMap: {
              ...prev.installingMap,
              [id]: { progress: 4, stage: t('Starting...'), mode: 'install' },
            },
          }));

          try {
            const ext = get().allExtensions.find((e) => e.id === id);
            if (!ext) throw new Error(t('Extension not found.'));

            const { storeDir, manifest: archiveManifest, manifestNls } =
              await installExtensionFromCloudWithManifest(ext, {
                signal: controller.signal,
                onProgress: updateProgress,
              });

            if (controller.signal.aborted) {
              clearInstalling();
              return;
            }

            const updatedExt = normalizeExtensionModel({
              ...ext,
              ...archiveManifest,
              id: ext.id,
              storeDir,
              name:
                archiveManifest.name &&
                archiveManifest.name !== formatExtensionIdFallback(ext.id)
                  ? archiveManifest.name
                  : !hasNlsPlaceholders(ext.name)
                    ? ext.name
                    : archiveManifest.name,
              description:
                archiveManifest.description && archiveManifest.description.trim()
                  ? archiveManifest.description
                  : !hasNlsPlaceholders(ext.description)
                    ? ext.description
                    : archiveManifest.description,
              manifestNls: manifestNls || ext.manifestNls,
              fileUrl: ext.fileUrl,
              downloads: ext.downloads,
              rating: ext.rating,
              isVerified: ext.isVerified,
              zipSize: ext.zipSize,
            });

            const nextExts = get().allExtensions.map((e) => (e.id === id ? updatedExt : e));
            const nextRecords: Record<string, ExtensionRecord> = {
              ...get().records,
              [id]: {
                state: 'installed-enabled',
                installedAt: Date.now(),
                version: updatedExt.version || ext.version,
                installedFrom: storeDir,
              },
            };

            clearExtensionNlsState(id);
            const nextUpdates = { ...get().updatesAvailable };
            delete nextUpdates[id];
            set({ allExtensions: nextExts, records: nextRecords, updatesAvailable: nextUpdates });
            await syncConfigs(nextExts, nextRecords);
            if (!isSafeModeActive()) {
              if (shouldActivateOnStartup(updatedExt.activates)) {
                await ExtensionHost.activateExtension(id, storeDir);
              } else {
                await get().wakeUpForOpenTabs();
              }
            }

            clearInstalling();

            (async () => {
              try {
                const { data: session } = await supabase.auth.getSession();
                if (!session.session) {
                  await supabase.auth.signInAnonymously();
                }
                await supabase.rpc('increment_extension_download', { ext_id: id });
              } catch (rpcErr) {
                console.warn('[ExtensionStore] Download count increment failed (non-fatal):', rpcErr);
              }
            })();
          } catch (err: any) {
            if (err?.name === 'AbortError' || controller.signal.aborted) {
              clearInstalling();
              return;
            }
            clearInstalling(err?.message || String(err));
          }
        },

        uninstall: async (id, options) => {
          if (get().uninstallingMap[id]) return;
          const ext = get().allExtensions.find((e) => e.id === id);
          const record = get().records[id];
          if (!ext || ext.isBuiltIn) return;

          if (!options?.skipConfirm) {
            const confirmLabel = t('Uninstall');
            const cancelLabel = t('Cancel');
            const displayName = !hasNlsPlaceholders(ext.name) && ext.name ? ext.name : ext.id;
            const choice = await useModalStore.getState().showModal({
              title: t('Uninstall Extension'),
              message: t('Are you sure you want to uninstall "{0}"?', displayName),
              iconName: 'trash',
              buttons: [confirmLabel, cancelLabel],
            });
            if (choice !== confirmLabel) return;
          }

          const startedAt = Date.now();
          const setDrain = (progress: number) => {
            set((prev) => ({
              uninstallingMap: {
                ...prev.uninstallingMap,
                [id]: { progress: Math.max(0, Math.min(100, progress)) },
              },
            }));
          };

          const clearUninstalling = () => {
            set((prev) => {
              if (!prev.uninstallingMap[id]) return prev;
              const nextMap = { ...prev.uninstallingMap };
              delete nextMap[id];
              return { uninstallingMap: nextMap };
            });
          };

          setDrain(100);
          const drainTimer = setInterval(() => {
            const cur = get().uninstallingMap[id]?.progress;
            if (cur === undefined || cur <= 15) return;
            setDrain(Math.max(15, cur - 14));
          }, 80);

          try {
            await new Promise((r) => setTimeout(r, 40));
            setDrain(82);

            await ExtensionHost.deactivateExtension(id);
            clearExtensionNlsState(id);
            setDrain(52);

            // Never delete the user's source directory when unlinking a local dev extension
            const storeDir = normalizeExtensionStoreDir(record?.installedFrom || ext.storeDir);
            if (storeDir && !isLinkedDevRecord(record) && !isBuiltinStoreDir(storeDir)) {
              try {
                const target = resolveExtensionStoragePath(storeDir);
                await fs.delete(target);
              } catch (err) {
                console.error(`[ExtensionStore] Delete failed for ${id}:`, err);
              }
            }

            setDrain(18);
            const elapsed = Date.now() - startedAt;
            const minDrainMs = 560;
            if (elapsed < minDrainMs) {
              await new Promise((r) => setTimeout(r, minDrainMs - elapsed));
            }
            setDrain(0);
            await new Promise((r) => setTimeout(r, 140));

            const nextRecords = { ...get().records };
            delete nextRecords[id];
            const nextExtensions = get().allExtensions.filter((e) => e.id !== id);
            const nextUninstalling = { ...get().uninstallingMap };
            delete nextUninstalling[id];

            set({
              records: nextRecords,
              allExtensions: nextExtensions,
              uninstallingMap: nextUninstalling,
            });
            await syncConfigs(nextExtensions, nextRecords);
          } catch (err) {
            console.error(`[ExtensionStore] Uninstall failed for ${id}:`, err);
            clearUninstalling();
          } finally {
            clearInterval(drainTimer);
          }
        },

        updateExtension: async (id) => {
          if (get().installingMap[id]) return;
          const controller = new AbortController();
          installAbortControllers.set(id, controller);

          const updateProgress = (progress: number, stage: string) => {
            if (controller.signal.aborted) return;
            set((prev) => ({
              installingMap: {
                ...prev.installingMap,
                [id]: { progress, stage, mode: 'update' },
              },
            }));
          };

          const clearInstalling = (errorMsg?: string) => {
            installAbortControllers.delete(id);
            set((prev) => {
              const nextMap = { ...prev.installingMap };
              delete nextMap[id];
              return {
                installingMap: nextMap,
                isLoading: Object.keys(nextMap).length > 0,
                ...(errorMsg !== undefined ? { error: errorMsg } : {}),
              };
            });
          };

          set((prev) => ({
            isLoading: true,
            error: null,
            installingMap: {
              ...prev.installingMap,
              [id]: { progress: 4, stage: t('Updating...'), mode: 'update' },
            },
          }));

          try {
            const ext = get().allExtensions.find((e) => e.id === id);
            const oldRecord = get().records[id];
            if (!ext || !oldRecord) throw new Error(t('Update data missing.'));

            const { storeDir: newStoreDir, manifest: archiveManifest, manifestNls } =
              await installExtensionFromCloudWithManifest(ext, {
                signal: controller.signal,
                onProgress: updateProgress,
              });

            if (controller.signal.aborted) {
              clearInstalling();
              return;
            }

            await ExtensionHost.deactivateExtension(id);
            clearExtensionNlsState(id);

            const normalizedOldDir = normalizeExtensionStoreDir(oldRecord.installedFrom);
            // Only delete old directory if it differs from the newly committed directory
            if (
              normalizedOldDir &&
              normalizedOldDir !== newStoreDir &&
              !isLinkedDevRecord(oldRecord) &&
              !isBuiltinStoreDir(normalizedOldDir)
            ) {
              try {
                await fs.delete(resolveExtensionStoragePath(normalizedOldDir));
              } catch {
                console.warn(`[ExtensionStore] Old directory cleanup failed for ${id}`);
              }
            }

            const updatedExt = normalizeExtensionModel({
              ...ext,
              ...archiveManifest,
              id: ext.id,
              storeDir: newStoreDir,
              manifestNls: manifestNls || ext.manifestNls,
              fileUrl: ext.fileUrl,
              downloads: ext.downloads,
              rating: ext.rating,
              isVerified: ext.isVerified,
              zipSize: ext.zipSize,
            });
            const nextExts = get().allExtensions.map((e) => (e.id === id ? updatedExt : e));
            clearExtensionNlsState(id);
            const nextRecords: Record<string, ExtensionRecord> = {
              ...get().records,
              [id]: {
                ...oldRecord,
                installedAt: Date.now(),
                version: updatedExt.version || ext.version,
                installedFrom: newStoreDir,
              },
            };
            const nextUpdates = { ...get().updatesAvailable };
            delete nextUpdates[id];

            set({
              allExtensions: nextExts,
              records: nextRecords,
              updatesAvailable: nextUpdates,
            });
            await syncConfigs(nextExts, nextRecords);

            if (!isSafeModeActive() && isEnabledRecord(nextRecords[id])) {
              if (shouldActivateOnStartup(updatedExt.activates)) {
                await ExtensionHost.activateExtension(id, newStoreDir);
              } else {
                await get().wakeUpForOpenTabs();
              }
            }

            clearInstalling();

            useNotificationStore.getState().addNotification({
              type: 'info',
              title: t('Update Successful'),
              message: t('{0} updated to v{1}.', updatedExt.name || ext.name, updatedExt.version || ext.version),
              source: t('System'),
            });
          } catch (err: any) {
            if (err?.name === 'AbortError' || controller.signal.aborted) {
              clearInstalling();
              return;
            }
            clearInstalling(err?.message || String(err));
          }
        },

        enable: async (id) => {
          const ext = get().allExtensions.find((e) => e.id === id);
          const existingRecord = get().records[id];
          if (!ext || !existingRecord) return;

          const nextState =
            existingRecord.installedFrom?.startsWith('/') ||
            existingRecord.installedFrom?.startsWith('file://')
              ? 'installed-dev'
              : 'installed-enabled';

          const normalizedDir = normalizeExtensionStoreDir(existingRecord.installedFrom || ext.storeDir);
          const nextRecords: Record<string, ExtensionRecord> = {
            ...get().records,
            [id]: { ...existingRecord, installedFrom: normalizedDir, state: nextState },
          };
          set({ records: nextRecords });
          await syncConfigs(get().allExtensions, nextRecords);
          if (!isSafeModeActive()) {
            if (shouldActivateOnStartup(ext.activates)) {
              await ExtensionHost.activateExtension(id, normalizedDir);
            } else {
              await get().wakeUpForOpenTabs();
            }
          }
        },

        disable: async (id) => {
          const ext = get().allExtensions.find((e) => e.id === id);
          const existingRecord = get().records[id];
          if (!ext || !existingRecord || ext.isBuiltIn) return;

          await ExtensionHost.deactivateExtension(id);
          const nextRecords: Record<string, ExtensionRecord> = {
            ...get().records,
            [id]: { ...existingRecord, state: 'installed-disabled' },
          };
          set({ records: nextRecords });
          await syncConfigs(get().allExtensions, nextRecords);
        },

        enableAll: async () => {
          const { allExtensions, records } = get();
          const nextRecords: Record<string, ExtensionRecord> = { ...records };
          const toEnable: Array<{ ext: Extension; storeDir: string }> = [];

          for (const ext of allExtensions) {
            const rec = records[ext.id];
            if (!rec || rec.state !== 'installed-disabled') continue;
            const nextState =
              rec.installedFrom?.startsWith('/') || rec.installedFrom?.startsWith('file://')
                ? 'installed-dev'
                : 'installed-enabled';
            nextRecords[ext.id] = { ...rec, state: nextState };
            toEnable.push({ ext, storeDir: rec.installedFrom || ext.storeDir });
          }

          if (toEnable.length === 0) {
            useNotificationStore.getState().addNotification({
              type: 'info',
              title: t('Extensions'),
              message: t('All installed extensions are already enabled.'),
              source: t('Extensions'),
            });
            return 0;
          }

          set({ records: nextRecords });
          await syncConfigs(allExtensions, nextRecords);

          if (!isSafeModeActive()) {
            await Promise.all(
              toEnable
                .filter(({ ext }) => shouldActivateOnStartup(ext.activates))
                .map(({ ext, storeDir }) =>
                  ExtensionHost.activateExtension(ext.id, normalizeExtensionStoreDir(storeDir)),
                ),
            );
            await get().wakeUpForOpenTabs();
          }

          useNotificationStore.getState().addNotification({
            type: 'success',
            title: t('Extensions Enabled'),
            message: t('Enabled {0} extension(s).', toEnable.length),
            source: t('Extensions'),
          });
          return toEnable.length;
        },

        disableAll: async () => {
          const { allExtensions, records } = get();
          const nextRecords: Record<string, ExtensionRecord> = { ...records };
          const disabledIds: string[] = [];

          for (const ext of allExtensions) {
            if (ext.isBuiltIn) continue;
            const rec = records[ext.id];
            if (!rec || !isEnabledRecord(rec)) continue;
            await ExtensionHost.deactivateExtension(ext.id);
            nextRecords[ext.id] = { ...rec, state: 'installed-disabled' };
            disabledIds.push(ext.id);
          }

          if (disabledIds.length === 0) {
            useNotificationStore.getState().addNotification({
              type: 'info',
              title: t('Extensions'),
              message: t('No user extensions to disable.'),
              source: t('Extensions'),
            });
            return 0;
          }

          set({ records: nextRecords });
          await syncConfigs(allExtensions, nextRecords);

          useNotificationStore.getState().addNotification({
            type: 'info',
            title: t('Extensions Disabled'),
            message: t('Disabled {0} extension(s).', disabledIds.length),
            source: t('Extensions'),
          });
          return disabledIds.length;
        },

        reloadLinkedExtensions: async () => {
          const { allExtensions, records } = get();
          const linkedEntries = Object.entries(records).filter(([, rec]) => isLinkedDevRecord(rec));

          if (linkedEntries.length === 0) {
            useThemeStore.getState().sync();
            useNotificationStore.getState().addNotification({
              type: 'info',
              title: t('Reload Linked Extensions'),
              message: t('No linked development extensions found.'),
              source: t('Extensions'),
            });
            return 0;
          }

          set({ isLoading: true, error: null });
          const updatedExts = [...allExtensions];
          const updatedRecords = { ...records };
          const reactivateQueue: Array<{ id: string; storeDir: string; activates?: string[] }> = [];
          const failures: string[] = [];
          let reloadedCount = 0;

          for (const [id, rec] of linkedEntries) {
            const folderPath = rec.installedFrom;
            try {
              await ExtensionHost.deactivateExtension(id);
              clearExtensionNlsState(id);

              const freshManifest = (await loadManifestSafely(folderPath)) as ExtensionManifest;
              const hydrated = normalizeExtensionModel({
                ...freshManifest,
                id,
                storeDir: folderPath,
                downloads: 0,
                rating: 0,
                isBuiltIn: false,
                isVerified: false,
                zipSize: 'Linked',
              });

              const idx = updatedExts.findIndex((e) => e.id === id);
              if (idx >= 0) updatedExts[idx] = hydrated;
              else updatedExts.push(hydrated);

              updatedRecords[id] = {
                ...rec,
                version: freshManifest.version || rec.version,
              };

              if (isEnabledRecord(updatedRecords[id])) {
                reactivateQueue.push({
                  id,
                  storeDir: folderPath,
                  activates: freshManifest.activates,
                });
              }
              reloadedCount++;
            } catch (err: any) {
              failures.push(`${id}: ${err?.message || err}`);
            }
          }

          set({
            allExtensions: updatedExts,
            records: updatedRecords,
            isLoading: false,
            error: failures.length > 0 ? failures.join(' | ') : null,
          });
          await syncConfigs(updatedExts, updatedRecords);
          useThemeStore.getState().sync();

          if (!isSafeModeActive()) {
            await Promise.all(
              reactivateQueue
                .filter((item) => shouldActivateOnStartup(item.activates))
                .map((item) => ExtensionHost.activateExtension(item.id, item.storeDir)),
            );
            await get().wakeUpForOpenTabs();
          }

          useNotificationStore.getState().addNotification({
            type: failures.length > 0 ? 'warning' : 'success',
            title: t('Reload Linked Extensions'),
            message:
              failures.length > 0
                ? t('Reloaded {0} extension(s), {1} failed.', reloadedCount, failures.length)
                : t('Reloaded {0} linked extension(s).', reloadedCount),
            source: t('Extensions'),
          });

          return reloadedCount;
        },

        installLocalExtension: async (filePath) => {
          set({ isLoading: true, error: null });
          try {
            const { manifest, storeDir } = await installExtensionFromLocal(filePath);
            const completeManifest = normalizeExtensionModel({ ...manifest, storeDir });

            const nextExts = [
              ...get().allExtensions.filter((e) => e.id !== completeManifest.id),
              completeManifest,
            ];
            const nextRecords: Record<string, ExtensionRecord> = {
              ...get().records,
              [completeManifest.id]: {
                state: 'installed-enabled',
                installedAt: Date.now(),
                version: completeManifest.version,
                installedFrom: storeDir,
              },
            };

            await ExtensionHost.deactivateExtension(completeManifest.id);
            clearExtensionNlsState(completeManifest.id);
            const nextUpdates = { ...get().updatesAvailable };
            delete nextUpdates[completeManifest.id];
            set({ allExtensions: nextExts, records: nextRecords, updatesAvailable: nextUpdates, isLoading: false });
            await syncConfigs(nextExts, nextRecords);
            if (!isSafeModeActive()) {
              if (shouldActivateOnStartup(completeManifest.activates)) {
                await ExtensionHost.activateExtension(completeManifest.id, storeDir);
              } else {
                await get().wakeUpForOpenTabs();
              }
            }
          } catch (error: any) {
            set({ isLoading: false, error: t('Installation failed: {0}', error.message) });
          }
        },

        linkLocalExtension: async (folderPath: string) => {
          try {
            set({ isLoading: true, error: null });

            const rawManifest = (await loadManifestSafely(folderPath)) as ExtensionManifest;
            if (!rawManifest || !rawManifest.id) {
              throw new Error(t('Invalid extension directory: manifest.json is missing or malformed.'));
            }

            const completeManifest = normalizeExtensionModel({
              ...rawManifest,
              storeDir: folderPath,
              downloads: 0,
              rating: 0,
              isBuiltIn: false,
              isVerified: false,
              zipSize: 'Linked',
            });

            const nextExts = [
              ...get().allExtensions.filter((e) => e.id !== completeManifest.id),
              completeManifest,
            ];

            const nextRecords: Record<string, ExtensionRecord> = {
              ...get().records,
              [completeManifest.id]: {
                state: 'installed-dev',
                installedAt: Date.now(),
                version: completeManifest.version,
                installedFrom: folderPath,
              },
            };

            await ExtensionHost.deactivateExtension(completeManifest.id);
            set({ allExtensions: nextExts, records: nextRecords, isLoading: false });
            await syncConfigs(nextExts, nextRecords);

            if (!isSafeModeActive()) {
              if (shouldActivateOnStartup(completeManifest.activates)) {
                await ExtensionHost.activateExtension(completeManifest.id, folderPath);
              } else {
                await get().wakeUpForOpenTabs();
              }
            }

            useNotificationStore.getState().addNotification({
              type: 'success',
              title: t('Linked Local Extension'),
              message: t('{0} linked for live development.', completeManifest.name),
              source: t('Extensions'),
            });
          } catch (error: any) {
            const msg = t('Linking failed: {0}', error.message);
            set({ isLoading: false, error: msg });
            useNotificationStore.getState().addNotification({
              type: 'error',
              title: t('Extension Link Failed'),
              message: msg,
              source: t('Extensions'),
            });
          }
        },

        setFilter: (partial) => set((prev) => ({ filter: { ...prev.filter, ...partial } })),

        wakeUpByEvent: async (activationEvent) => {
          if (isSafeModeActive()) return;
          const { allExtensions, records } = get();
          const matching = allExtensions.filter((ext) => {
            const rec = records[ext.id];
            if (!isEnabledRecord(rec)) return false;
            return matchesActivationEvent(ext.activates, activationEvent, ext.contributes);
          });

          if (matching.length === 0) return;

          await Promise.all(
            matching.map((ext) => {
              const rec = records[ext.id];
              return ExtensionHost.activateExtension(
                ext.id,
                normalizeExtensionStoreDir(rec.installedFrom || ext.storeDir),
              );
            }),
          );
        },

        wakeUpForLanguage: async (langId) => {
          const clean = langId?.trim();
          if (!clean || clean === 'plaintext') return;
          await get().wakeUpByEvent(`onLanguage:${clean}`);
        },

        wakeUpForOpenTabs: async () => {
          if (isSafeModeActive()) return;
          const { tabs } = useTabStore.getState();
          const langs = new Set<string>();
          for (const tab of tabs) {
            const detected = detectLanguageIdFromFilePath(tab.filePath || tab.title);
            if (detected) langs.add(detected);
          }
          if (langs.size === 0) return;
          await Promise.all(Array.from(langs).map((lang) => get().wakeUpForLanguage(lang)));
        },

        refreshLocalizedManifests: async () => {
          const snapshotExts = get().allExtensions;
          if (snapshotExts.length === 0) return;

          const recordsSnapshot = get().records;
          const resolvedExts = await reResolveExtensionsForLocale<Extension>(
            snapshotExts,
            async (dir, ext) => {
              const rec = recordsSnapshot[ext.id];
              if (rec || ext.isBuiltIn) {
                const localDir = normalizeExtensionStoreDir(rec?.installedFrom || dir);
                try {
                  return (await loadManifestSafely(localDir)) as Record<string, unknown>;
                } catch {
                  // Fall through to remote/cached resolution if local mock FS fails
                }
              }
              const syncResolved = resolveMarketplaceExtensionSync(ext);
              if (
                !hasNlsPlaceholders(syncResolved.name) &&
                !hasNlsPlaceholders(syncResolved.description)
              ) {
                return syncResolved as unknown as Record<string, unknown>;
              }
              return (await hydrateRemoteExtensionNls(ext)) as unknown as Record<
                string,
                unknown
              > | null;
            },
          );

          const resolvedById = new Map(resolvedExts.map((ext) => [ext.id, ext]));
          const latestState = get();
          const mergedExts = latestState.allExtensions.map((ext) => {
            const loc = resolvedById.get(ext.id);
            if (!loc) return ext;
            return normalizeExtensionModel({
              ...ext,
              name: loc.name,
              description: loc.description,
              category: loc.category,
              contributes: loc.contributes,
            });
          });
          set({ allExtensions: mergedExts });
          await syncConfigs(mergedExts, latestState.records, { silentL10n: true });
        },
      };
    },

    {
      name: 'mscode-extensions-v2',
      partialize: (s) => ({ records: s.records }),
    },
  ),
);

useExtensionStore.subscribe((state, prevState) => {
  if (state.records !== prevState.records || state.allExtensions !== prevState.allExtensions) {
    msEvents.emit('onDidChangeExtensions');
  }
});

// Automatically wake deferred language-scoped extensions (e.g. coderunner_mscode,
// python-mscode, html-mscode) whenever any code tab is opened or becomes active.
const wakeForTab = (tab?: Tab) => {
  if (!tab) return;
  const langId = detectLanguageIdFromFilePath(tab.filePath || tab.title);
  if (!langId) return;
  void useExtensionStore.getState().wakeUpForLanguage(langId);
};

msEvents.on('onDidOpenTab', wakeForTab);
msEvents.on('onDidChangeActiveTab', wakeForTab);

onDidChangeLocale(() => {
  void useExtensionStore.getState().refreshLocalizedManifests();
});
